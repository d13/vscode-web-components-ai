import type { Event, McpServerDefinition, McpServerDefinitionProvider, WorkspaceFolder } from 'vscode';
import { Disposable, EventEmitter, lm, McpStdioServerDefinition, workspace } from 'vscode';
import { serverName } from '@wc-ai/cli/init';
import { getExcludes } from '../cem/excludes';
import type { Container } from '../container';
import { configuration } from '../system/configuration';

export class McpDefinitionProvider implements McpServerDefinitionProvider, Disposable {
  private readonly _disposable: Disposable;
  private readonly _onDidChangeMcpServerDefinitions = new EventEmitter<void>();
  get onDidChangeMcpServerDefinitions(): Event<void> {
    return this._onDidChangeMcpServerDefinitions.event;
  }

  constructor(private readonly container: Container) {
    this._disposable = Disposable.from(
      workspace.onDidChangeWorkspaceFolders(() => this._onDidChangeMcpServerDefinitions.fire()),
      configuration.onDidChangeAny(e => {
        if (configuration.changed(e, ['manifests.exclude', 'mcp.offline']))
          this._onDidChangeMcpServerDefinitions.fire();
      }),
      lm.registerMcpServerDefinitionProvider('wcai.McpDefinitionProvider', this),
    );
  }

  /**
   * One stdio server per local workspace folder, running the bundled `wcai` CLI on the editor's
   * own Node.js. Each server reads its folder fresh on every tool call, without the excluded
   * manifests.
   *
   * VS Code runs one of the servers that share a name, and prefers the one in `.mcp.json`, so a
   * project set up for other agents doesn't get every tool twice.
   */
  provideMcpServerDefinitions(): McpServerDefinition[] {
    const folders = (workspace.workspaceFolders ?? []).filter(f => f.uri.scheme === 'file');
    const script = this.container.context.asAbsolutePath('dist/wcai.mjs');

    return folders.map(
      folder =>
        new McpStdioServerDefinition(
          folders.length > 1 ? `${serverName} (${distinctName(folder, folders)})` : serverName,
          process.execPath,
          [
            script,
            'mcp',
            '--root',
            folder.uri.fsPath,
            ...(configuration.get('mcp.offline', folder.uri) ? ['--offline'] : []),
            ...getExcludes(folder).map(entry => `--exclude=${entry}`),
          ],
          { ELECTRON_RUN_AS_NODE: '1' },
          this.container.version,
        ),
    );
  }

  dispose(): void {
    this._disposable.dispose();
    this._onDidChangeMcpServerDefinitions.dispose();
  }
}

/** The folder's name, after its parent's when another has the same one: VS Code runs only one server of each name, ignoring case. */
function distinctName(folder: WorkspaceFolder, folders: readonly WorkspaceFolder[]): string {
  const name = folder.name.toLowerCase();
  if (!folders.some(f => f !== folder && f.name.toLowerCase() === name)) return folder.name;
  return `${folder.uri.path.split('/').at(-2)}/${folder.name}`;
}
