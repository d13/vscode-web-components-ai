#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import type { ComponentDescription, ComponentSection } from '@wc-ai/core';
import { componentSections } from '@wc-ai/core';
import type { AgentId } from './init.js';
import { agentIds, cursorAgentStep, grokBuildSetup, init, nextSteps } from './init.js';
import { createServer } from './mcp.js';
import type { OpenProject } from './project.js';
import { notAProject, openProject, registry, resolveRoot } from './project.js';

const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
  version: string;
};

const usage = `Usage: wcai <command> [options]

Commands:
  list                 List the web component libraries the project can use
  search <words...>    Find components matching a need, best matches first
  get <tag-name>       Show a component's API
  setup <tag-name>     Show how to import a component, checked against the installed package
  usage <tag-name>     Show examples of a component and where the project uses it
  mcp                  Serve the same over MCP on stdio
  init [agents...]     Set up agents to use the MCP server: ${agentIds.join(', ')}
                       (default: the agents the project already uses, or claude;
                       cursor is now called Grok Build)

Options:
  --root <path>        Project folder (default: $CLAUDE_PROJECT_DIR, then the working directory,
                       unless that's your home folder or the top of a disk)
  --json               Print JSON instead of text
  --offline            Don't fetch manifests of uninstalled dependencies (also WCAI_OFFLINE=1)
  --exclude <library>  Leave out a library, by package name or by its manifest's path or URI.
                       Repeat for more; adds to wcai.manifests.exclude in .vscode/settings.json
  --limit <n>          Most search results to show (default: 10)
  --sections <list>    Comma-separated sections for get: ${componentSections.join(', ')}
  -h, --help           Show this help
  -v, --version        Show the version

Dependencies that aren't installed are looked up on cdn.jsdelivr.net, which sees their names.
`;

async function main(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      root: { type: 'string' },
      json: { type: 'boolean', default: false },
      offline: { type: 'boolean', default: false },
      exclude: { type: 'string', multiple: true },
      limit: { type: 'string' },
      sections: { type: 'string' },
      help: { type: 'boolean', short: 'h', default: false },
      version: { type: 'boolean', short: 'v', default: false },
    },
  });

  if (values.version) {
    console.log(version);
    return 0;
  }

  const [command, ...args] = positionals;
  if (values.help || command == null) {
    console.log(usage);
    return values.help ? 0 : 1;
  }

  const root = resolveRoot(values.root);
  const problem = values.root ? undefined : await notAProject(root);
  // The MCP server starts anyway, so that its tools can tell the agent.
  if (problem != null && command !== 'mcp') return fail(problem);

  if (values.offline) registry.enabled = false;
  const print = (data: unknown, text: () => string) =>
    console.log(values.json ? JSON.stringify(data, null, 2) : text());

  switch (command) {
    case 'list': {
      const { project, displayPath } = await openProject(root, values.exclude);
      const libraries = (await project.libraries()).map(l => ({ ...l, manifest: displayPath(l.manifest) }));
      const uninstalledFolders = project.discovery.uninstalledFolders.map(displayPath);
      print({ libraries, uninstalledFolders }, () => {
        const lines = libraries.map(
          l => `${l.name}  ${l.componentCount} component${l.componentCount === 1 ? '' : 's'}  ${l.manifest}`,
        );
        if (lines.length === 0) lines.push('No Custom Elements Manifests found.');
        for (const folder of uninstalledFolders) lines.push(`Not all dependencies are installed in ${folder}`);
        return lines.join('\n');
      });
      return 0;
    }

    case 'search': {
      const limit = values.limit != null ? Number.parseInt(values.limit, 10) : 10;
      if (!Number.isInteger(limit) || limit < 1) return fail(`--limit must be a positive whole number`);

      const { project, withMissingNote } = await openProject(root, values.exclude);
      const found = await project.findComponents(args.join(' '), limit);
      print(found, () => {
        if (found.total === 0) {
          const next = withMissingNote('Try other words, or run wcai search on its own to list components.');
          return `No matching components. ${next}`;
        }
        const lines = found.components.map(
          c => `<${c.tagName}>  ${c.library}${c.description ? `\n  ${c.description}` : ''}`,
        );
        if (found.total > found.components.length) {
          lines.push(`${found.total - found.components.length} more; use --limit to see them.`);
        }
        return lines.join('\n');
      });
      return 0;
    }

    case 'get': {
      const [tagName] = args;
      if (!tagName) return fail('get needs a tag name, such as wcai get wa-dialog');

      const requested = values.sections?.split(',').map(section => section.trim());
      const unknown = requested?.filter(section => !(componentSections as readonly string[]).includes(section));
      if (unknown?.length) return fail(`Unknown sections: ${unknown.join(', ')}`);
      const sections = requested as ComponentSection[] | undefined;

      const { project, withMissingNote } = await openProject(root, values.exclude);
      const component = await project.getComponent(tagName, sections);
      if (component == null) return failNotFound(tagName, withMissingNote);

      print(component, () => formatComponent(component));
      return 0;
    }

    case 'setup': {
      const [tagName] = args;
      if (!tagName) return fail('setup needs a tag name, such as wcai setup wa-dialog');

      const { project, withMissingNote } = await openProject(root, values.exclude);
      const setup = await project.getSetup(tagName);
      if (setup == null) return failNotFound(tagName, withMissingNote);

      print(setup, () =>
        [
          `<${setup.tagName}> from ${setup.library}${setup.version ? ` ${setup.version}` : ''}`,
          ...(setup.import ? ['', setup.import] : []),
          ...(setup.module && !setup.import ? ['', `Module: ${setup.module}`] : []),
          ...setup.warnings.map(w => `\nNote: ${w}`),
        ].join('\n'),
      );
      return 0;
    }

    case 'usage': {
      const [tagName] = args;
      if (!tagName) return fail('usage needs a tag name, such as wcai usage wa-dialog');

      const { project, withMissingNote } = await openProject(root, values.exclude);
      const usage = await project.getUsage(tagName);
      if (usage == null) return failNotFound(tagName, withMissingNote);

      print(usage, () => {
        const lines = [`<${usage.tagName}> from ${usage.library}`];
        if (usage.documentation) lines.push(`Docs: ${usage.documentation}`);
        if (usage.uses?.length) lines.push(`Uses: ${usage.uses.map(t => `<${t}>`).join(', ')}`);
        for (const example of usage.examples) lines.push('', example);
        if (usage.reference) lines.push('', `Reference: ${usage.reference}`);
        if (usage.note) lines.push('', `Note: ${usage.note}`);
        const { total, usages } = usage.projectUsages;
        lines.push(
          '',
          total === 0 ? 'Not used in this project yet.' : `Used ${total} time${total === 1 ? '' : 's'} here:`,
        );
        for (const u of usages) lines.push(`  ${u.file}:${u.line}  ${u.text}`);
        return lines.join('\n');
      });
      return 0;
    }

    case 'init': {
      const unknown = args.filter(a => !(agentIds as string[]).includes(a));
      if (unknown.length) return fail(`Unknown agents: ${unknown.join(', ')}. Choose from ${agentIds.join(', ')}.`);

      const changes = await init(root, args as AgentId[]);
      const cursorAgent = grokBuildSetup(changes) && (await cursorAgentStep(root));
      print(changes, () => {
        const lines = changes.map(c => {
          const mark = c.outcome === 'skipped' ? '!' : c.outcome === 'added' || c.outcome === 'updated' ? '+' : '·';
          return `${mark} ${c.file}  ${c.note}${c.entry ? `:\n\n${c.entry.replace(/^/gm, '    ')}\n` : ''}`;
        });
        const steps = nextSteps(changes);
        if (cursorAgent) steps.push(cursorAgent);
        if (steps.length > 0) lines.push('', ...steps);
        return lines.join('\n');
      });
      return changes.some(c => c.outcome === 'skipped') ? 1 : 0;
    }

    case 'mcp':
      serveStdio(() => createServer(root, version, values.exclude, problem));
      return await new Promise<number>(() => {});

    default:
      return fail(`Unknown command: ${command}\n\n${usage}`);
  }
}

function formatComponent(component: ComponentDescription): string {
  const lines = [`<${component.tagName}>  ${component.name} from ${component.library}`];
  if (component.description) lines.push('', component.description);
  for (const section of componentSections) {
    const entries = component[section];
    if (!entries?.length) continue;

    lines.push('', `${section}:`);
    for (const e of entries) {
      const type = e.type ? `: ${e.type}` : '';
      const fallback = e.default ? ` = ${e.default}` : '';
      lines.push(`  ${e.name}${type}${fallback}${e.description ? `  ${e.description}` : ''}`);
    }
  }
  if (component.note) lines.push('', `Note: ${component.note}`);
  return lines.join('\n');
}

function failNotFound(tagName: string, withMissingNote: OpenProject['withMissingNote']): number {
  return fail(`No component with the tag name ${tagName}. ${withMissingNote('Try wcai search.')}`);
}

function fail(message: string): number {
  console.error(`wcai: ${message}`);
  return 1;
}

main(process.argv.slice(2)).then(
  code => {
    process.exitCode = code;
  },
  (error: unknown) => {
    console.error(`wcai: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  },
);
