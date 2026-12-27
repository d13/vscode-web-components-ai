import type { CallToolResult } from '@modelcontextprotocol/server';
import { McpServer } from '@modelcontextprotocol/server';
import { componentSections } from '@wcai/core';
import { z } from 'zod';
import { openProject } from './project.js';

const apiEntry = z.object({
  name: z.string(),
  type: z.string().optional(),
  description: z.string().optional(),
  default: z.string().optional(),
});

const componentSummary = z.object({
  tagName: z.string(),
  name: z.string(),
  description: z.string().optional(),
  library: z.string(),
});

const library = z.object({
  name: z.string(),
  manifest: z.string(),
  isLocal: z.boolean(),
  componentCount: z.number(),
});

const componentDescription = componentSummary.extend({
  modulePath: z.string().optional(),
  ...Object.fromEntries(componentSections.map(section => [section, z.array(apiEntry).optional()])),
});

const readOnly = { readOnlyHint: true, openWorldHint: false };

/** An MCP server answering from the project at `root`, read fresh on every call. */
export function createServer(root: string, version: string): McpServer {
  const server = new McpServer({ name: 'wcai', version }, { capabilities: { tools: {} } });

  server.registerTool(
    'list_libraries',
    {
      title: 'List web component libraries',
      description:
        'Lists the web component libraries this project can use: its own Custom Elements Manifests and those of its installed dependencies, with how many components each has.',
      inputSchema: z.object({}),
      outputSchema: z.object({ libraries: z.array(library), uninstalledFolders: z.array(z.string()) }),
      annotations: readOnly,
    },
    async () => {
      const { project, displayPath } = await openProject(root);
      const libraries = (await project.libraries()).map(l => ({ ...l, manifest: displayPath(l.manifest) }));
      return result({
        libraries,
        uninstalledFolders: project.discovery.uninstalledFolders.map(displayPath),
      });
    },
  );

  server.registerTool(
    'find_components',
    {
      title: 'Find web components',
      description:
        "Finds web components available in this project that match a need, such as 'dialog' or 'date picker', best matches first. Use the tag names it returns with get_component before writing markup.",
      inputSchema: z.object({
        query: z.string().describe('Words describing the component, such as "modal dialog". Empty lists everything.'),
        limit: z.number().int().min(1).max(50).default(10).describe('Most results to return.'),
      }),
      outputSchema: z.object({ total: z.number(), components: z.array(componentSummary) }),
      annotations: readOnly,
    },
    async ({ query, limit }) => {
      const { project } = await openProject(root);
      return result(await project.findComponents(query, limit));
    },
  );

  server.registerTool(
    'get_component',
    {
      title: 'Get a web component',
      description:
        "Gets a web component's API from its Custom Elements Manifest: attributes, properties, methods, events, slots, CSS custom properties, parts and states. Ask only for the sections you need.",
      inputSchema: z.object({
        tagName: z.string().describe('The custom element tag name, such as "wa-dialog".'),
        sections: z
          .array(z.enum(componentSections))
          .optional()
          .describe('Sections to include. Leave out for all of them.'),
      }),
      outputSchema: componentDescription,
      annotations: readOnly,
    },
    async ({ tagName, sections }): Promise<CallToolResult> => {
      const { project } = await openProject(root);
      const component = await project.getComponent(tagName, sections);
      if (component == null) {
        return {
          isError: true,
          content: [
            { type: 'text', text: `No component with the tag name ${tagName}. Use find_components to search.` },
          ],
        };
      }
      return result(component);
    },
  );

  return server;
}

function result(output: object): CallToolResult {
  return { content: [{ type: 'text', text: JSON.stringify(output) }], structuredContent: { ...output } };
}
