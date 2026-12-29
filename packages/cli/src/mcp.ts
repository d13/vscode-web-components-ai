import type { CallToolResult } from '@modelcontextprotocol/server';
import { McpServer } from '@modelcontextprotocol/server';
import { componentSections } from '@wc-ai/core';
import { z } from 'zod';
import type { OpenProject } from './project.js';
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
  note: z.string().optional(),
  ...Object.fromEntries(componentSections.map(section => [section, z.array(apiEntry).optional()])),
});

const stylesheetNote = "This doesn't check whether the library also needs a stylesheet or theme; its docs say.";

const readOnly = { readOnlyHint: true, openWorldHint: false };

/**
 * An MCP server answering from the project at `root`, without the manifests in `exclude`, read fresh on every call.
 * With a `problem`, every call fails with it instead.
 */
export function createServer(
  root: string,
  version: string,
  exclude: readonly string[] = [],
  problem?: string,
): McpServer {
  const open = async (): Promise<OpenProject> => {
    if (problem != null) throw new Error(problem);
    return openProject(root, exclude);
  };
  const server = new McpServer({ name: 'wcai', version }, { capabilities: { tools: {} } });

  server.registerTool(
    'list_libraries',
    {
      title: 'List web component libraries',
      description:
        'Lists the web component libraries this project can use: its own Custom Elements Manifests and those of its dependencies, with how many components each has.',
      inputSchema: z.object({}),
      outputSchema: z.object({ libraries: z.array(library), uninstalledFolders: z.array(z.string()) }),
      annotations: readOnly,
    },
    async () => {
      const { project, displayPath } = await open();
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
        "Finds web components available in this project that match a need, such as 'dialog' or 'progress bar', best matches first. Use the tag names it returns with get_component and get_setup before writing markup.",
      inputSchema: z.object({
        query: z
          .string()
          .describe(
            'Words describing the component, such as "modal dialog". Empty lists every component, up to the limit.',
          ),
        limit: z.number().int().min(1).max(50).default(10).describe('Most results to return.'),
      }),
      outputSchema: z.object({
        total: z.number(),
        components: z.array(componentSummary),
        hint: z.string().optional().describe('What to try when nothing matches.'),
      }),
      annotations: readOnly,
    },
    async ({ query, limit }) => {
      const { project, withMissingNote } = await open();
      const found = await project.findComponents(query, limit);
      if (found.total > 0) return result(found);

      const advice = query.trim() ? 'Try other words for it, or an empty query to list every component.' : '';
      return result({ ...found, hint: withMissingNote(advice).trim() || undefined });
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
      const { project, withMissingNote } = await open();
      const component = await project.getComponent(tagName, sections);
      if (component == null) return notFound(tagName, withMissingNote);
      return result(component);
    },
  );

  server.registerTool(
    'get_setup',
    {
      title: 'Get how to load a web component',
      description:
        "Gets the import that loads and registers a web component, checked against the installed package and its exports, plus the installed version. Call it before adding a component the page doesn't load yet; follow any warnings rather than guessing a path. The import uses the package's name, so it needs a bundler or an import map. It doesn't say whether the library also needs a stylesheet or theme: check its docs, or the guides `get_usage` lists, and load one only if the library needs it and the page doesn't load it yet.",
      inputSchema: z.object({
        tagName: z.string().describe('The custom element tag name, such as "wa-dialog".'),
      }),
      outputSchema: z.object({
        tagName: z.string(),
        library: z.string(),
        version: z.string().optional(),
        import: z.string().optional(),
        module: z.string().optional(),
        warnings: z.array(z.string()),
        note: z.string().optional(),
      }),
      annotations: readOnly,
    },
    async ({ tagName }): Promise<CallToolResult> => {
      const { project, withMissingNote } = await open();
      const setup = await project.getSetup(tagName);
      if (setup == null) return notFound(tagName, withMissingNote);
      return result(setup.import ? { ...setup, note: stylesheetNote } : setup);
    },
  );

  const usage = z.object({ file: z.string(), line: z.number(), text: z.string() });
  const usages = z.object({ total: z.number(), usages: z.array(usage) });

  server.registerTool(
    'get_usage',
    {
      title: 'Get how a web component is used',
      description:
        "Gets examples of a web component from its library's own reference, the other components it uses, its documentation link and guides, and up to five places this project already uses it. Call it before writing markup with a component for the first time.",
      inputSchema: z.object({
        tagName: z.string().describe('The custom element tag name, such as "wa-dialog".'),
      }),
      outputSchema: z.object({
        tagName: z.string(),
        library: z.string(),
        documentation: z.string().optional(),
        uses: z.array(z.string()).optional(),
        examples: z.array(z.string()),
        reference: z.string().optional(),
        guides: z.array(z.string()),
        note: z.string().optional(),
        projectUsages: usages,
      }),
      annotations: readOnly,
    },
    async ({ tagName }): Promise<CallToolResult> => {
      const { project, withMissingNote } = await open();
      const found = await project.getUsage(tagName);
      if (found == null) return notFound(tagName, withMissingNote);
      return result(found);
    },
  );

  server.registerTool(
    'find_usages',
    {
      title: 'Find where the project uses a web component',
      description:
        "Finds where this project's own files use a web component, by file and line, skipping dependencies and build output. Use it to follow the project's existing patterns or to see what a change affects.",
      inputSchema: z.object({
        tagName: z.string().describe('The custom element tag name, such as "wa-dialog".'),
        limit: z.number().int().min(1).max(100).default(20).describe('Most usages to return.'),
      }),
      outputSchema: usages,
      annotations: readOnly,
    },
    async ({ tagName, limit }): Promise<CallToolResult> => {
      const { project, withMissingNote } = await open();
      if (await project.isExcluded(tagName)) return notFound(tagName, withMissingNote);
      return result(await project.findUsages(tagName, limit));
    },
  );

  return server;
}

function notFound(tagName: string, withMissingNote: OpenProject['withMissingNote']): CallToolResult {
  const next = withMissingNote('Use find_components to search.');
  return { isError: true, content: [{ type: 'text', text: `No component with the tag name ${tagName}. ${next}` }] };
}

function result(output: object): CallToolResult {
  return { content: [{ type: 'text', text: JSON.stringify(output) }], structuredContent: { ...output } };
}
