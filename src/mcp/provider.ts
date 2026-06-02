import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { ResourceTemplate } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { Disposable, Event } from 'vscode';
import { EventEmitter, window } from 'vscode';
import { z } from 'zod';
import { getComponentDetails } from '../cem/reader';
import type { Container } from '../container';
import { executeCommand, executeCoreCommand } from '../system/command';
import { configuration } from '../system/configuration';
import { Logger } from '../system/logger';
import type { HttpTransportInfo } from './utils/transport';
import { createHttpTransport } from './utils/transport';

function isAddressInUseError(error: unknown): error is NodeJS.ErrnoException {
  return typeof error === 'object' && error !== null && (error as NodeJS.ErrnoException).code === 'EADDRINUSE';
}

export const MANIFEST_SCHEME = 'manifest' as const;

export class McpProvider implements Disposable {
  private _disposables: Disposable[] = [];
  private httpTransport: HttpTransportInfo | undefined;
  private _isStarting = false;
  private _onDidChangeHttpServerState = new EventEmitter<void>();
  get onDidChangeHttpServerState(): Event<void> {
    return this._onDidChangeHttpServerState.event;
  }

  private _cachedComponentsPayload: string | undefined;

  constructor(private readonly _container: Container) {
    this._disposables.push(
      this._onDidChangeHttpServerState,
      this._container.cem.onDidChange(() => {
        this._cachedComponentsPayload = undefined;
      }),
      configuration.onDidChange(async e => {
        if (e.affectsConfiguration('mcp.port') || e.affectsConfiguration('mcp.host')) {
          if (this.httpTransport) {
            if (
              this.httpTransport.port === configuration.get('mcp.port') &&
              this.httpTransport.hostName === configuration.get('mcp.host')
            ) {
              return;
            }

            await this.stop();
          }

          void this.start(true);
        }
      }),
    );

    const firstMcpStart = this._container.storage.get('firstMcpStartRan') ?? false;
    void this.start(firstMcpStart).then(() => {
      if (!firstMcpStart) {
        void this._container.storage.store('firstMcpStartRan', true);
      }
    });
  }

  getServerInfo(): HttpTransportInfo | undefined {
    if (!this.httpTransport) return undefined;

    return {
      ...this.httpTransport,
    };
  }

  async start(silent = false): Promise<boolean> {
    if (this.httpTransport?.httpServer || this._isStarting) {
      return true;
    }

    this._isStarting = true;
    Logger.log('Starting MCP server');

    try {
      const port = configuration.get('mcp.port') ?? undefined;
      const host = configuration.get('mcp.host') ?? undefined;
      const httpTransport = await createHttpTransport(
        port,
        host,
        (mcpServer: McpServer) => {
          this.enrichMcpServer(mcpServer);
        },
        { mcp: { name: this._container.id, version: this._container.version } },
      );

      this.httpTransport = httpTransport;

      if (configuration.get('mcp.storeHostAndPortOnStart')) {
        if (httpTransport.port !== port) {
          configuration.updateEffective('mcp.port', httpTransport.port);
        }
        if (httpTransport.hostName !== host) {
          configuration.updateEffective('mcp.host', httpTransport.hostName);
        }
      }

      if (!silent) {
        void executeCommand('wcai.mcp.showInformation');
      }

      this._onDidChangeHttpServerState.fire();

      return true;
    } catch (error) {
      if (isAddressInUseError(error)) {
        const host = configuration.get('mcp.host') ?? '127.0.0.1';
        const port = configuration.get('mcp.port') ?? 0;
        Logger.warn(`MCP server cannot bind to ${host}:${port} — address already in use`);
        void this.promptAddressInUse(host, port);
        return false;
      }
      Logger.error(error, 'Failed to start MCP server');
    } finally {
      this._isStarting = false;
    }

    return false;
  }

  private async promptAddressInUse(host: string, port: number): Promise<void> {
    const autoAssign = { title: 'Auto-Assign Port' };
    const openSettings = { title: 'Open Settings' };
    const cancel = { title: 'Cancel', isCloseAffordance: true };
    const choice = await window.showWarningMessage(
      `MCP server cannot start: ${host}:${port} is already in use.`,
      autoAssign,
      openSettings,
      cancel,
    );

    if (choice === autoAssign) {
      // Clear any stored port so the OS picks a free one, then restart immediately.
      // updateEffective is a no-op when the port is already at its default (0), so
      // an explicit start() call is required rather than relying on onDidChange.
      await configuration.updateEffective('mcp.port', 0);
      void this.start(true);
      return;
    }

    if (choice === openSettings) {
      void executeCoreCommand('workbench.action.openSettings', 'wcai.mcp.port');
    }
  }

  async stop(): Promise<void> {
    const transport = this.httpTransport;
    if (!transport?.httpServer) {
      return;
    }

    try {
      // shutdown() closes every active session's transport + paired McpServer
      // before closing the HTTP listener, which prevents sockets/servers from
      // lingering after stop() resolves.
      await transport.shutdown();
    } catch (error) {
      Logger.error('Error while stopping MCP server', error);
    } finally {
      this.httpTransport = undefined;
      this._onDidChangeHttpServerState.fire();
    }
  }

  private enrichMcpServer(server: McpServer): void {
    // Add server resources, tools, and prompts ...
    server.registerResource(
      'manifest',
      `${MANIFEST_SCHEME}://components`,
      {
        title: 'All Web Components',
        description: 'All discovered web components as a single JSON document.',
        mimeType: 'application/json',
      },
      async uri => {
        if (this._cachedComponentsPayload == null) {
          const components = (await this._container.cem.getAllComponents()).map(component =>
            getComponentDetails(component),
          );
          this._cachedComponentsPayload = JSON.stringify(components);
        }

        return {
          contents: [
            {
              uri: uri.href,
              text: this._cachedComponentsPayload,
            },
          ],
        };
      },
    );

    server.registerResource(
      'manifest-components',
      new ResourceTemplate(`${MANIFEST_SCHEME}://components/{tag}`, { list: undefined }),
      {
        title: 'Web Component by Tag',
        description: 'A single web component looked up by its custom element tag name.',
        mimeType: 'application/json',
      },
      async (uri, variables) => {
        let component = await this._container.cem.getComponentByTagName(variables.tag as string);
        if (component) {
          component = getComponentDetails(component);
        }
        return {
          contents: [
            {
              uri: uri.href,
              text: JSON.stringify(component),
            },
          ],
        };
      },
    );

    // Add tools for web component development
    server.registerTool(
      'search-web-components',
      {
        title: 'Search Available Web Components',
        description:
          'Search for web components by name, tag name, or description. Returns matching components with their full public API including attributes, properties, methods, and events.',
        inputSchema: {
          query: z.string().describe('Search term to find components by name, tag, or description'),
          matching: z
            .enum(['strict', 'all', 'any'])
            .optional()
            .default('any')
            .describe(
              'Matching strategy for search. Options are "strict" (exact match), "all" (all terms must match), or "any" (any term can match). Default is "any".',
            ),
        },
        annotations: { readOnlyHint: true },
      },
      async ({ query, matching }) => {
        try {
          const matchingComponents = (await this._container.cem.searchComponents(query, matching)).map(component =>
            getComponentDetails(component),
          );

          return {
            content: [
              {
                type: 'text',
                text: `Found ${matchingComponents.length} components matching "${query}":\n\n${JSON.stringify(
                  matchingComponents,
                  null,
                  2,
                )}`,
              },
            ],
          };
        } catch (error) {
          return {
            content: [
              {
                type: 'text',
                text: `Error searching components: ${error instanceof Error ? error.message : String(error)}`,
              },
            ],
            isError: true,
          };
        }
      },
    );

    server.registerTool(
      'get-web-component-details-by-tag-name',
      {
        title: 'Get Web Component Details by Tag Name',
        description:
          'Get detailed information about a specific web component by its tag name. Returns the full public API of the component including attributes, properties, methods, and events.',
        inputSchema: {
          tagName: z.string().describe('The tag name of the component to get details for'),
        },
        annotations: { readOnlyHint: true },
      },
      async ({ tagName }) => {
        try {
          let component = await this._container.cem.getComponentByTagName(tagName);

          if (!component) {
            return {
              content: [
                {
                  type: 'text',
                  text: `Component with tag name "${tagName}" not found.`,
                },
              ],
              isError: true,
            };
          }

          component = getComponentDetails(component);
          return {
            content: [
              {
                type: 'text',
                text: `Component Details for "${tagName}":\n\n${JSON.stringify(component, null, 2)}`,
              },
            ],
          };
        } catch (error) {
          return {
            content: [
              {
                type: 'text',
                text: `Error getting component details: ${error instanceof Error ? error.message : String(error)}`,
              },
            ],
            isError: true,
          };
        }
      },
    );

    server.registerTool(
      'get-web-component-details-by-class-name',
      {
        title: 'Get Web Component Details by Class Name',
        description:
          'Get detailed information about a specific web component by its class name. Returns the full public API of the component including attributes, properties, methods, and events.',
        inputSchema: {
          className: z.string().describe('The class name of the component to get details for'),
        },
        annotations: { readOnlyHint: true },
      },
      async ({ className }) => {
        try {
          let component = await this._container.cem.getComponentByClassName(className);

          if (!component) {
            return {
              content: [
                {
                  type: 'text',
                  text: `Component with class name "${className}" not found.`,
                },
              ],
              isError: true,
            };
          }

          component = getComponentDetails(component);
          return {
            content: [
              {
                type: 'text',
                text: `Component Details for "${className}":\n\n${JSON.stringify(component, null, 2)}`,
              },
            ],
          };
        } catch (error) {
          return {
            content: [
              {
                type: 'text',
                text: `Error getting component details: ${error instanceof Error ? error.message : String(error)}`,
              },
            ],
            isError: true,
          };
        }
      },
    );

    server.registerTool(
      'list-all-web-components',
      {
        title: 'List All Web Components',
        description:
          'List all available web components in the workspace. Can return just basic information or the full public API including attributes, properties, methods, and events.',
        inputSchema: {
          includeDetails: z
            .boolean()
            .optional()
            .describe(
              'Whether to include the full public API for each component or just the tag name, class name, and description (default: true)',
            ),
        },
        annotations: { readOnlyHint: true },
      },
      async ({ includeDetails = true }) => {
        try {
          const components = await this._container.cem.getAllComponents();

          const componentList = components.map(component =>
            getComponentDetails(component, includeDetails ? 'public' : 'basic'),
          );

          return {
            content: [
              {
                type: 'text',
                text: `Found ${components.length} components:\n\n${JSON.stringify(componentList, null, 2)}`,
              },
            ],
          };
        } catch (error) {
          return {
            content: [
              {
                type: 'text',
                text: `Error listing components: ${error instanceof Error ? error.message : String(error)}`,
              },
            ],
            isError: true,
          };
        }
      },
    );
  }

  dispose() {
    void this.stop();
    this._disposables.forEach(d => d.dispose());
  }
}
