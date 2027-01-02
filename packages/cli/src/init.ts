import { access, mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { isLossless, parseJsonc } from './jsonc.js';
import type { ConfigFormat, LegacyConfig, OldAddress } from './legacy.js';
import {
  decodeText,
  findLegacyEntries,
  guessText,
  indentOf,
  isObject,
  legacyProjectConfigs,
  removeEntries,
  tomlInlineServerNames,
  tomlServerNames,
  usesCrlf,
} from './legacy.js';

/**
 * How agents start the server. Configs are committed, so this must work on any machine: no
 * absolute paths, and no `--root`, since agents start servers from the project folder.
 */
export const serverCommand = { command: 'npx', args: ['-y', '@wc-ai/cli', 'mcp'] } as const;

export const serverName = 'wcai';
const serverJson = { [serverName]: serverCommand };
const commandToml = `command = ${JSON.stringify(serverCommand.command)}`;
const argsToml = `args = [${serverCommand.args.map(a => JSON.stringify(a)).join(', ')}]`;
const instructionsFile = 'AGENTS.md';
const blockStart = '<!-- wcai:start -->';
const blockEnd = '<!-- wcai:end -->';
const blockHeading = '## Web components';
const agentsBlock = `${blockStart}
${blockHeading}

This project's web components are described by Custom Elements Manifests. Before writing or changing markup that uses them, call the \`wcai\` MCP tools: \`find_components\` to find the right tag, then \`get_component\` for its attributes, properties, events, slots and CSS API, \`get_setup\` for the import that loads it, and \`get_usage\` for examples. Use only what they return; don't guess tag, attribute, slot or event names or import paths. They don't say whether a library also needs a stylesheet or theme, so check its docs, and load one only if the library needs it and the page doesn't load it yet.
${blockEnd}`;

interface AgentConfig {
  name: string;
  file: string;
  format: ConfigFormat;
  /** Paths whose presence shows the project already uses this agent. */
  signs: string[];
}

/** Each agent's project-level MCP config. `.mcp.json` also reaches Copilot CLI, Grok Build's terminal UI and Qwen. */
export const agents = {
  claude: { name: 'Claude Code', file: '.mcp.json', format: 'json', signs: ['.mcp.json', '.claude', 'CLAUDE.md'] },
  cursor: { name: 'Grok Build (formerly Cursor)', file: '.cursor/mcp.json', format: 'json', signs: ['.cursor'] },
  codex: { name: 'Codex', file: '.codex/config.toml', format: 'toml', signs: ['.codex'] },
  gemini: { name: 'Gemini CLI', file: '.gemini/settings.json', format: 'json', signs: ['.gemini', 'GEMINI.md'] },
  kiro: { name: 'Kiro', file: '.kiro/settings/mcp.json', format: 'json', signs: ['.kiro'] },
} as const satisfies Record<string, AgentConfig>;

export type AgentId = keyof typeof agents;
export const agentIds = Object.keys(agents) as AgentId[];

export type Outcome = 'added' | 'updated' | 'unchanged' | 'kept' | 'skipped';
export interface Change {
  file: string;
  /** The agent whose config it is. */
  agent?: AgentId;
  outcome: Outcome;
  note: string;
  /** The old 1.2.1 servers taken out of the file. */
  removed?: string[];
  /** It was skipped because it isn't saved as UTF-8. */
  notUtf8?: boolean;
  /** Why it couldn't be read or written, when that's why it was skipped. */
  failed?: string;
  /** The file is new. */
  created?: true;
  /** It was skipped because it isn't valid JSON, so the agent can't read it either. */
  invalid?: true;
  /** The wcai server was added to an agent's config. */
  addedServer?: true;
  /** For a config left alone, what to add to it by hand. */
  entry?: string;
}

class NotUtf8Error extends Error {
  constructor(readonly data: Buffer) {
    super("The file isn't saved as UTF-8");
  }
}

/**
 * Adds the wcai server to each agent's config and the instructions block to AGENTS.md, without
 * overwriting anything already there except the servers 1.2.1 named, which it removes. With no agents
 * given, configures the ones the project already shows signs of using, or Claude Code's
 * `.mcp.json` when there are none. The instructions are left out when no agent has the server.
 */
export async function init(root: string, requested?: readonly AgentId[]): Promise<Change[]> {
  const targets = requested?.length ? requested : await detectAgents(root);
  const changes: Change[] = [];

  for (const id of targets) {
    const agent: AgentConfig = agents[id];
    const file = join(root, agent.file);
    const change = await skipOnError(file, async () => {
      const removed = await removeLegacy(file, agent);
      const change = agent.format === 'json' ? await addToJson(file, agent) : await addToToml(file, agent);
      if (removed.length > 0) {
        change.removed = removed;
        change.note += `; removed ${removed.join(' and ')}, which pointed at the server 1.2.1 ran`;
        if (change.outcome === 'kept') change.outcome = 'updated';
      }
      return change;
    });
    changes.push({ ...change, agent: id });
  }

  if (changes.some(c => c.outcome !== 'skipped')) {
    const agentsFile = join(root, instructionsFile);
    const claudeFile = join(root, 'CLAUDE.md');
    changes.push(await skipOnError(agentsFile, () => writeAgentsBlock(agentsFile)));
    const claude = await skipOnError(claudeFile, () => linkFromClaudeMd(claudeFile, agentsFile));
    if (claude) changes.push(claude);
  }

  return changes.map(c => ({ ...c, file: relative(root, c.file) }));
}

/** What people have to do before their agents use the server. */
export function nextSteps(changes: readonly Change[]): string[] {
  const steps: string[] = [];
  const grokBuild = grokBuildSetup(changes);
  if (grokBuild != null) {
    steps.push(
      grokBuild.addedServer
        ? `In Grok Build, open Customize > MCPs and turn on ${serverName}.`
        : `Once you've added ${serverName} to ${agents.cursor.file}, turn it on in Grok Build under Customize > MCPs.`,
    );
  }

  const asking = changes.flatMap(c =>
    c.addedServer && c.agent != null && c.agent !== 'cursor' ? [agents[c.agent].name] : [],
  );
  if (asking.length > 0) {
    const names = new Intl.ListFormat('en-GB').format(asking);
    steps.push(`${names} will ask you to approve the ${serverName} server, or to trust this folder, before it loads.`);
  }

  if (changes.length > 0 && changes.every(c => c.agent != null && c.outcome === 'skipped')) {
    steps.push(
      `No agent was set up, so ${instructionsFile} wasn't changed. Set up again afterwards to add the instructions for using ${serverName}.`,
    );
  }
  return steps;
}

/** Grok Build's change, when its server was added or is left to add by hand. Grok Build starts servers switched off. */
export function grokBuildSetup(changes: readonly Change[]): Change | undefined {
  return changes.find(c => c.agent === 'cursor' && (c.addedServer || c.entry != null));
}

/** What to do when `cursor-agent` won't find the config, because the folder isn't the root of its git repository. */
export async function cursorAgentStep(root: string): Promise<string | undefined> {
  try {
    const folder = await realpath(root);
    const gitRoot = await findGitRoot(folder);
    if (gitRoot == null || gitRoot === folder) return undefined;

    // Some people keep their home folder in git. A server set up there would look through the wrong project.
    const inHome = gitRoot === (await realpath(homedir()));
    return `cursor-agent reads ${agents.cursor.file} only at the root of a git repository. To use ${serverName} there, ${
      inHome ? 'make this folder its own repository with git init' : `set it up in ${gitRoot} too`
    }.`;
  } catch {
    // It's only advice, and the config is already written.
    return undefined;
  }
}

async function findGitRoot(folder: string): Promise<string | undefined> {
  // A worktree's or submodule's .git is a file.
  if (await exists(join(folder, '.git'))) return folder;
  const parent = dirname(folder);
  return parent === folder ? undefined : findGitRoot(parent);
}

async function skipOnError<T>(file: string, change: () => Promise<T>): Promise<T | Change> {
  try {
    return await change();
  } catch (error) {
    if (error instanceof NotUtf8Error) {
      return { file, outcome: 'skipped', note: "isn't saved as UTF-8, left alone", notUtf8: true };
    }
    // Other files may already be written, so say what happened to each instead of stopping.
    if (!(error instanceof Error) || !('code' in error)) throw error;
    return { file, outcome: 'skipped', note: `couldn't be changed: ${error.message}`, failed: error.message };
  }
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
  /** Why the config couldn't be read. */
  error?: string;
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
      let text: string | undefined;
      let isUtf8 = true;
      try {
        text = await readText(join(root, agent.file));
      } catch (error) {
        if (!(error instanceof NotUtf8Error)) {
          return { ...status, error: error instanceof Error ? error.message : String(error) };
        }
        text = guessText(error.data);
        isUtf8 = false;
      }
      if (text == null) return status;

      status.legacy = findLegacyEntries(text, agent.format, old).map(e => e.name);
      if (agent.format === 'toml') {
        const names = tomlServerNames(text);
        status.unparsed = names == null || !isUtf8;
        status.configured = (names ?? tomlInlineServerNames(text)).includes(serverName);
        return status;
      }

      const { config, plain, error } = parseConfig(text);
      status.unparsed = !plain || !isUtf8;
      status.configured = hasServer(config);
      if (!isObject(config)) status.error = error ?? "it isn't a JSON object";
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

/** Removes the servers 1.2.1's Copy Config named. Others at its address need a person to say, so they're left to the clean-up. */
async function removeLegacy(file: string, agent: AgentConfig): Promise<string[]> {
  const text = await readText(file);
  if (text == null) return [];

  const byName: OldAddress = { ports: [] };
  const entries = findLegacyEntries(text, agent.format, byName).filter(e => e.manual == null);
  const updated = removeEntries(text, agent.format, entries, byName);
  if (updated == null) return [];

  await write(file, updated);
  return entries.map(e => e.name);
}

async function addToJson(file: string, agent: AgentConfig): Promise<Change> {
  const text = await readText(file);
  const { config, plain } = text != null ? parseConfig(text) : { config: {}, plain: true };
  if (hasServer(config)) {
    return { file, outcome: 'kept', note: `${agent.name}: already has a ${serverName} server, left as it is` };
  }
  if (!isObject(config)) {
    return { ...skipJson(file, agent, "isn't valid JSON for a config", config), invalid: true };
  }
  if (!plain) {
    const hasMark = text?.startsWith('\uFEFF') && parseConfig(text.slice(1)).plain;
    const reason = hasMark ? 'starts with a byte order mark' : 'has comments or trailing commas';
    return skipJson(file, agent, `${reason}, which editing would lose`, config);
  }

  if (text != null && !isLossless(text)) {
    return skipJson(file, agent, 'has repeated keys or numbers that editing would change', config);
  }

  const servers = config.mcpServers ?? {};
  if (!isObject(servers)) return skipJson(file, agent, `has "mcpServers" that isn't an object`, config);

  config.mcpServers = { ...servers, [serverName]: { ...serverCommand, args: [...serverCommand.args] } };
  await write(file, `${JSON.stringify(config, null, indentOf(text ?? '') ?? 2)}\n`, text);
  return added(file, agent, text == null);
}

function added(file: string, agent: AgentConfig, created: boolean): Change {
  const change: Change = {
    file,
    outcome: 'added',
    note: `${agent.name}: added the ${serverName} server`,
    addedServer: true,
  };
  if (created) change.created = true;
  return change;
}

/** Leaves a config alone, with what to add by hand and where. */
function skipJson(file: string, agent: AgentConfig, reason: string, config: unknown): Change {
  const left = `${agent.name}: ${reason}, so ${serverName} wasn't added`;
  const servers = isObject(config) ? (config.mcpServers ?? null) : {};
  if (servers == null) {
    const note = `${left}; it has no "mcpServers" yet, so add this by hand`;
    return { file, outcome: 'skipped', note, entry: members({ mcpServers: serverJson }) };
  }
  if (!isObject(servers)) {
    const note = `${left}; replace the value of "mcpServers" with this by hand`;
    return { file, outcome: 'skipped', note, entry: JSON.stringify(serverJson, null, 2) };
  }
  return { file, outcome: 'skipped', note: `${left}; add this to "mcpServers" by hand`, entry: members(serverJson) };
}

/** An object's members as JSON, without its braces, to paste into another object. */
function members(value: object): string {
  return JSON.stringify(value, null, 2).replace(/^ {2}/gm, '').slice(2, -2);
}

/** The config, which is undefined when it can't be read, and whether it's plain JSON that can be written back. */
function parseConfig(text: string): { config: unknown; plain: boolean; error?: string } {
  try {
    return { config: JSON.parse(text), plain: true };
  } catch {
    try {
      return { config: parseJsonc(text), plain: false };
    } catch (error) {
      return { config: undefined, plain: false, error: error instanceof Error ? error.message : String(error) };
    }
  }
}

function hasServer(config: unknown): boolean {
  return isObject(config) && isObject(config.mcpServers) && config.mcpServers[serverName] != null;
}

async function addToToml(file: string, agent: AgentConfig): Promise<Change> {
  const original = await readText(file);
  const text = original ?? '';
  const names = tomlServerNames(text);
  if ((names ?? tomlInlineServerNames(text)).includes(serverName)) {
    return { file, outcome: 'kept', note: `${agent.name}: already has a ${serverName} server, left as it is` };
  }
  if (names == null) {
    const note = `${agent.name}: its servers are in one inline table, so ${serverName} wasn't added; add this to the table by hand`;
    return { file, outcome: 'skipped', note, entry: `${serverName} = { ${commandToml}, ${argsToml} }` };
  }

  const section = `[mcp_servers.${serverName}]\n${commandToml}\n${argsToml}\n`;
  const separator = text.length === 0 ? '' : text.endsWith('\n') ? '\n' : '\n\n';
  await write(file, `${text}${separator}${section}`, text);
  return added(file, agent, original == null);
}

async function writeAgentsBlock(file: string): Promise<Change> {
  const text = await readText(file);
  if (text == null) {
    await write(file, `# AGENTS.md\n\n${agentsBlock}\n`);
    return { file, outcome: 'added', note: 'created with instructions for using the wcai tools', created: true };
  }

  // A fence it can't follow, such as one in a list, can hide the block, and it would add another.
  const block = findBlock(text, true) ?? findBlock(text, false);
  if (block != null) {
    const { start, end } = block;
    const current = text.slice(start, end);
    if (current.replaceAll('\r\n', '\n') === agentsBlock)
      return { file, outcome: 'unchanged', note: 'wcai instructions are up to date' };

    await write(file, text.slice(0, start) + agentsBlock + text.slice(end), text);
    return { file, outcome: 'updated', note: 'updated the wcai instructions' };
  }

  const separator = text.endsWith('\n') ? '\n' : '\n\n';
  await write(file, `${text}${separator}${agentsBlock}\n`, text);
  return { file, outcome: 'added', note: 'added instructions for using the wcai tools' };
}

/**
 * Where the block is: between markers alone on their lines, outside code fences. A marker can lose its
 * pair, so it takes the closest two: anything else between them is the user's. Without `fences`, it
 * takes a block inside one too, but only when it starts with our heading.
 */
function findBlock(text: string, fences: boolean): { start: number; end: number } | undefined {
  let fence: string | undefined;
  let start: number | undefined;
  let offset = 0;
  for (const line of text.split('\n')) {
    const content = line.trim();
    const mark = fences ? /^(`{3,}(?!.*`)|~{3,})/.exec(content)?.[1] : undefined;
    if (fence != null) {
      if (mark === content && mark.startsWith(fence)) fence = undefined;
    } else if (mark != null) {
      fence = mark;
    } else if (content === blockStart) {
      start = offset + line.indexOf(blockStart);
    } else if (content === blockEnd && start != null) {
      const end = offset + line.indexOf(blockEnd) + blockEnd.length;
      const body = text.slice(start + blockStart.length).trimStart();
      if (fences || body.startsWith(blockHeading)) return { start, end };
      start = undefined;
    }
    offset += line.length + 1;
  }
  return undefined;
}

/** Claude Code reads AGENTS.md only when there is no CLAUDE.md, so point CLAUDE.md at it. */
async function linkFromClaudeMd(file: string, agentsFile: string): Promise<Change | undefined> {
  const text = await readText(file);
  if (text == null) return undefined;
  if ((await realpath(file)) === (await realpath(agentsFile))) {
    return { file, outcome: 'unchanged', note: 'is the same file as AGENTS.md' };
  }
  if (/(^|\s)@(\.\/)?AGENTS\.md(?=\s|$)/.test(text))
    return { file, outcome: 'unchanged', note: 'already imports AGENTS.md' };

  const separator = text.endsWith('\n') ? '\n' : '\n\n';
  await write(file, `${text}${separator}@AGENTS.md\n`, text);
  return { file, outcome: 'added', note: 'now imports AGENTS.md, which Claude Code skips when CLAUDE.md exists' };
}

async function readText(file: string): Promise<string | undefined> {
  let data: Buffer;
  try {
    data = await readFile(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }

  const text = decodeText(data);
  if (text == null) throw new NotUtf8Error(data);
  return text;
}

/** Writes the file, with CRLF line endings when `original`, what it held before, uses only those. */
async function write(file: string, text: string, original?: string): Promise<void> {
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, original != null && usesCrlf(original) ? text.replace(/\r?\n/g, '\r\n') : text);
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}
