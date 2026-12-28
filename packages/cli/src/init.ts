import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { parseJsonc } from './jsonc.js';
import type { ConfigFormat, LegacyConfig, OldAddress } from './legacy.js';
import { findLegacyEntries, legacyProjectConfigs, removeEntries } from './legacy.js';

/**
 * How agents start the server. Configs are committed, so this must work on any machine: no
 * absolute paths, and no `--root`, since agents start servers from the project folder.
 * TODO: publish `@wc-ai/cli` before release; this command fails until it is on npm.
 */
export const serverCommand = { command: 'npx', args: ['-y', '@wc-ai/cli', 'mcp'] } as const;

const serverName = 'wcai';
const blockStart = '<!-- wcai:start -->';
const blockEnd = '<!-- wcai:end -->';
const agentsBlock = `${blockStart}
## Web components

This project's web components are described by Custom Elements Manifests. Before writing or changing markup that uses them, call the \`wcai\` MCP tools: \`find_components\` to find the right tag, then \`get_component\` for its attributes, properties, events, slots and CSS API, \`get_setup\` for the import that loads it, and \`get_usage\` for examples. Use only what they return; don't guess tag, attribute, slot or event names or import paths.
${blockEnd}`;

interface AgentConfig {
  name: string;
  file: string;
  format: ConfigFormat;
  /** Paths whose presence shows the project already uses this agent. */
  signs: string[];
}

/** Each agent's project-level MCP config. `.mcp.json` also reaches Copilot CLI, Grok and Qwen. */
export const agents = {
  claude: { name: 'Claude Code', file: '.mcp.json', format: 'json', signs: ['.mcp.json', '.claude', 'CLAUDE.md'] },
  cursor: { name: 'Cursor', file: '.cursor/mcp.json', format: 'json', signs: ['.cursor'] },
  codex: { name: 'Codex', file: '.codex/config.toml', format: 'toml', signs: ['.codex'] },
  gemini: { name: 'Gemini CLI', file: '.gemini/settings.json', format: 'json', signs: ['.gemini', 'GEMINI.md'] },
  kiro: { name: 'Kiro', file: '.kiro/settings/mcp.json', format: 'json', signs: ['.kiro'] },
} as const satisfies Record<string, AgentConfig>;

export type AgentId = keyof typeof agents;
export const agentIds = Object.keys(agents) as AgentId[];

export type Outcome = 'added' | 'updated' | 'unchanged' | 'kept' | 'skipped';
export interface Change {
  file: string;
  outcome: Outcome;
  note: string;
}

/**
 * Adds the wcai server to each agent's config and the instructions block to AGENTS.md, without
 * overwriting anything already there except 1.2.1's servers, which it removes. `old` adds to where
 * the project's settings say that server listened. With no agents given, configures the ones the
 * project already shows signs of using, or Claude Code's `.mcp.json` when there are none.
 */
export async function init(root: string, requested?: readonly AgentId[], old?: OldAddress): Promise<Change[]> {
  const targets = requested?.length ? requested : await detectAgents(root);
  const inProject = await oldAddress(root);
  const address: OldAddress = {
    ports: [...inProject.ports, ...(old?.ports ?? [])],
    hosts: [...(inProject.hosts ?? []), ...(old?.hosts ?? [])],
  };
  const changes: Change[] = [];

  for (const id of targets) {
    const agent: AgentConfig = agents[id];
    const file = join(root, agent.file);
    const removed = await removeLegacy(file, agent, address);
    const change = agent.format === 'json' ? await addToJson(file, agent) : await addToToml(file, agent);
    if (removed.length > 0) {
      change.note += `; removed ${removed.join(' and ')}, which pointed at the server 1.2.1 ran`;
      if (change.outcome === 'kept') change.outcome = 'updated';
    }
    changes.push(change);
  }

  changes.push(await writeAgentsBlock(join(root, 'AGENTS.md')));
  const claude = await linkFromClaudeMd(join(root, 'CLAUDE.md'));
  if (claude) changes.push(claude);

  return changes.map(c => ({ ...c, file: c.file.slice(root.length + 1) }));
}

/** Every project file that can hold servers 1.2.1's guide had people add. */
export function projectConfigs(root: string): (LegacyConfig & { id?: AgentId })[] {
  return [
    ...agentIds.map(id => ({
      id,
      agent: agents[id].name,
      file: join(root, agents[id].file),
      format: agents[id].format,
    })),
    ...legacyProjectConfigs(root),
  ];
}

export interface AgentStatus {
  id: AgentId;
  name: string;
  /** The config file, relative to the project folder. */
  file: string;
  /** The config has a wcai server. */
  configured: boolean;
  /** Old 1.2.1 servers still in the config. */
  legacy: string[];
  /** The config exists but isn't plain JSON, so it was searched as text. */
  unparsed: boolean;
}

/** Whether each agent's project config has the wcai server, and any old 1.2.1 servers left in it. */
export async function agentStatus(root: string, old: OldAddress = { ports: [] }): Promise<AgentStatus[]> {
  return Promise.all(
    agentIds.map(async id => {
      const agent: AgentConfig = agents[id];
      const status: AgentStatus = {
        id,
        name: agent.name,
        file: agent.file,
        configured: false,
        legacy: [],
        unparsed: false,
      };
      const text = await readText(join(root, agent.file));
      if (text == null) return status;

      status.legacy = findLegacyEntries(text, agent.format, old).map(e => e.name);
      if (agent.format === 'toml') {
        status.configured = hasTomlServer(text);
        return status;
      }

      try {
        const servers = (JSON.parse(text) as { mcpServers?: Record<string, unknown> } | null)?.mcpServers ?? {};
        status.configured = servers[serverName] != null;
      } catch {
        status.unparsed = true;
        status.configured = text.includes(`"${serverName}"`);
      }
      return status;
    }),
  );
}

/** The agents the project already shows signs of using, or Claude Code when there are none. */
export async function detectAgents(root: string): Promise<AgentId[]> {
  const found: AgentId[] = [];
  for (const id of agentIds) {
    for (const sign of agents[id].signs) {
      if (await exists(join(root, sign))) {
        found.push(id);
        break;
      }
    }
  }
  return found.length > 0 ? found : ['claude'];
}

function hasTomlServer(text: string): boolean {
  return new RegExp(`^\\s*\\[mcp_servers\\.${serverName}\\]`, 'm').test(text);
}

/** Where 1.2.1's server listened, when the project's VS Code settings say. 1.2.1 saved the port it was given there. */
async function oldAddress(root: string): Promise<OldAddress> {
  try {
    const text = await readText(join(root, '.vscode', 'settings.json'));
    const settings = (text != null ? parseJsonc(text) : undefined) as Record<string, unknown> | undefined;
    const port = settings?.['wcai.mcp.port'];
    const host = settings?.['wcai.mcp.host'];
    return { ports: typeof port === 'number' && port > 0 ? [port] : [], hosts: typeof host === 'string' ? [host] : [] };
  } catch {
    return { ports: [] };
  }
}

async function removeLegacy(file: string, agent: AgentConfig, old: OldAddress): Promise<string[]> {
  const text = await readText(file);
  if (text == null) return [];

  const names = findLegacyEntries(text, agent.format, old)
    .filter(e => e.manual == null)
    .map(e => e.name);
  const updated = names.length > 0 ? removeEntries(text, agent.format, names) : undefined;
  if (updated == null) return [];

  await write(file, updated);
  return names;
}

async function addToJson(file: string, agent: AgentConfig): Promise<Change> {
  const text = await readText(file);
  let config: Record<string, unknown> = {};
  if (text != null) {
    try {
      const parsed: unknown = JSON.parse(text);
      if (parsed == null || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object');
      config = parsed as Record<string, unknown>;
    } catch {
      return { file, outcome: 'skipped', note: `${agent.name}: not plain JSON, left alone; add ${serverName} by hand` };
    }
  }

  const servers = (config.mcpServers ?? {}) as Record<string, unknown>;
  if (servers[serverName] != null) {
    return { file, outcome: 'kept', note: `${agent.name}: already has a ${serverName} server, left as it is` };
  }

  config.mcpServers = { ...servers, [serverName]: { ...serverCommand, args: [...serverCommand.args] } };
  await write(file, `${JSON.stringify(config, null, 2)}\n`);
  return { file, outcome: 'added', note: `${agent.name}: added the ${serverName} server` };
}

async function addToToml(file: string, agent: AgentConfig): Promise<Change> {
  const text = (await readText(file)) ?? '';
  if (hasTomlServer(text)) {
    return { file, outcome: 'kept', note: `${agent.name}: already has a ${serverName} server, left as it is` };
  }

  const section = `[mcp_servers.${serverName}]\ncommand = ${JSON.stringify(serverCommand.command)}\nargs = [${serverCommand.args.map(a => JSON.stringify(a)).join(', ')}]\n`;
  const separator = text.length === 0 ? '' : text.endsWith('\n') ? '\n' : '\n\n';
  await write(file, `${text}${separator}${section}`);
  return { file, outcome: 'added', note: `${agent.name}: added the ${serverName} server` };
}

async function writeAgentsBlock(file: string): Promise<Change> {
  const text = await readText(file);
  if (text == null) {
    await write(file, `# AGENTS.md\n\n${agentsBlock}\n`);
    return { file, outcome: 'added', note: 'created with instructions for using the wcai tools' };
  }

  const start = text.indexOf(blockStart);
  const end = text.indexOf(blockEnd);
  if (start !== -1 && end > start) {
    const current = text.slice(start, end + blockEnd.length);
    if (current === agentsBlock) return { file, outcome: 'unchanged', note: 'wcai instructions are up to date' };

    await write(file, text.slice(0, start) + agentsBlock + text.slice(end + blockEnd.length));
    return { file, outcome: 'updated', note: 'updated the wcai instructions' };
  }

  const separator = text.endsWith('\n') ? '\n' : '\n\n';
  await write(file, `${text}${separator}${agentsBlock}\n`);
  return { file, outcome: 'added', note: 'added instructions for using the wcai tools' };
}

/** Claude Code reads AGENTS.md only when there is no CLAUDE.md, so point CLAUDE.md at it. */
async function linkFromClaudeMd(file: string): Promise<Change | undefined> {
  const text = await readText(file);
  if (text == null) return undefined;
  if (/^@AGENTS\.md\s*$/m.test(text)) return { file, outcome: 'unchanged', note: 'already imports AGENTS.md' };

  const separator = text.endsWith('\n') ? '\n' : '\n\n';
  await write(file, `${text}${separator}@AGENTS.md\n`);
  return { file, outcome: 'added', note: 'now imports AGENTS.md, which Claude Code skips when CLAUDE.md exists' };
}

async function readText(file: string): Promise<string | undefined> {
  try {
    return await readFile(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}

async function write(file: string, text: string): Promise<void> {
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, text);
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}
