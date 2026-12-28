import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseJsonc } from './jsonc.js';

/** The names 1.2.1's Copy Config gave its HTTP and SSE servers, which no longer exist. */
export const legacyServerNames: readonly string[] = ['mcp-wcai-http', 'mcp-wcai-sse'];

/** Where 1.2.1's server listened, from its `wcai.mcp.port` and `wcai.mcp.host` settings. The OS picked the port by default. */
export interface OldAddress {
  ports: readonly number[];
  hosts?: readonly string[];
}

export type ConfigFormat = 'json' | 'toml';

export interface LegacyConfig {
  agent: string;
  file: string;
  format: ConfigFormat;
  /** Set for files another program owns and rewrites, which aren't edited. */
  manual?: string;
}

export interface LegacyEntry {
  name: string;
  url?: string;
  /** Why the entry has to be removed by hand. */
  manual?: string;
}

/** The keys agents list their MCP servers under: most of them, VS Code's `mcp.json`, and Amp. */
const serverKeys = ['mcpServers', 'servers', 'amp.mcpServers'];
const notPlainJson = "it has comments or isn't plain JSON";
const notPlainToml = 'its TOML is too complex to edit safely';

type JsonObject = Record<string, unknown>;

/** Whether a server entry is 1.2.1's: by its name, or by an address the old server is known to have used. */
export function isLegacyServer(name: string, server: unknown, old: OldAddress): boolean {
  return legacyServerNames.includes(name) || addressesOf(server).some(address => isOldAddress(address, old));
}

/** The servers in an agent's config that 1.2.1's guide had people add. */
export function findLegacyEntries(text: string, format: ConfigFormat, old: OldAddress): LegacyEntry[] {
  if (format === 'toml') return findInToml(text, old);

  let config: unknown;
  let manual: string | undefined;
  try {
    config = JSON.parse(text);
  } catch {
    manual = notPlainJson;
    try {
      config = parseJsonc(text);
    } catch {
      return legacyServerNames.filter(name => text.includes(`"${name}"`)).map(name => ({ name, manual }));
    }
  }

  return serverMapsOf(config).flatMap(servers => findInServers(servers, old).map(e => (manual ? { ...e, manual } : e)));
}

/** The old servers in one group of servers, keyed by name. */
export function findInServers(servers: JsonObject, old: OldAddress): LegacyEntry[] {
  return Object.entries(servers)
    .filter(([name, server]) => isLegacyServer(name, server, old))
    .map(([name, server]) => {
      const url = addressesOf(server)[0];
      return url != null ? { name, url } : { name };
    });
}

/** The config without the named servers, or undefined when it can't be edited or has none of them. */
export function removeEntries(text: string, format: ConfigFormat, names: readonly string[]): string | undefined {
  if (format === 'toml') return removeFromToml(text, names);

  let config: unknown;
  try {
    config = JSON.parse(text);
  } catch {
    return undefined;
  }

  let removed = false;
  for (const servers of serverMapsOf(config)) {
    for (const name of names) {
      if (!Object.hasOwn(servers, name)) continue;
      delete servers[name];
      removed = true;
    }
  }
  if (!removed) return undefined;

  const indent = /^([ \t]+)"/m.exec(text)?.[1] ?? (text.trim().includes('\n') ? 2 : undefined);
  const json = JSON.stringify(config, null, indent);
  return `${text.includes('\r\n') ? json.replaceAll('\n', '\r\n') : json}${/\s*$/.exec(text)?.[0] ?? ''}`;
}

/** Removes the named servers from a config file. False when it can't be edited or no longer has them. */
export async function removeFromFile(config: LegacyConfig, names: readonly string[]): Promise<boolean> {
  if (config.manual != null) return false;

  const text = await readFile(config.file, 'utf8');
  const updated = removeEntries(text, config.format, names);
  if (updated == null) return false;

  await writeFile(config.file, updated);
  return true;
}

/** The project files 1.2.1's guide named, beyond the ones `wcai init` writes. */
export function legacyProjectConfigs(root: string): LegacyConfig[] {
  return [
    { agent: 'VS Code', file: join(root, '.vscode', 'mcp.json'), format: 'json' },
    { agent: 'Trae', file: join(root, '.trae', 'mcp.json'), format: 'json' },
    { agent: 'Void', file: join(root, '.void-editor', 'mcp.json'), format: 'json' },
  ];
}

/** Each agent's config in the home folder, where the guide's setup could have been pasted. */
export function legacyHomeConfigs(home: string, platform: NodeJS.Platform = process.platform): LegacyConfig[] {
  const appData =
    platform === 'darwin'
      ? join(home, 'Library', 'Application Support')
      : platform === 'win32'
        ? join(home, 'AppData', 'Roaming')
        : join(home, '.config');
  const json = (agent: string, ...path: string[]): LegacyConfig => ({ agent, file: join(...path), format: 'json' });

  return [
    {
      ...json('Claude Code', home, '.claude.json'),
      manual: 'Claude Code keeps its own state there; use `claude mcp remove`',
    },
    json('Claude Desktop', appData, 'Claude', 'claude_desktop_config.json'),
    json('Cursor', home, '.cursor', 'mcp.json'),
    { agent: 'Codex', file: join(home, '.codex', 'config.toml'), format: 'toml' },
    json('Gemini CLI', home, '.gemini', 'settings.json'),
    json('Kiro', home, '.kiro', 'settings', 'mcp.json'),
    json('Windsurf', home, '.codeium', 'windsurf', 'mcp_config.json'),
    json('Trae', appData, 'Trae', 'User', 'mcp.json'),
    json('Void', home, '.void-editor', 'mcp.json'),
    json('Amp', home, '.config', 'amp', 'settings.json'),
  ];
}

/** Reads a config and finds its old servers. A missing or unreadable file has none. */
export async function findInFile(config: LegacyConfig, old: OldAddress): Promise<LegacyEntry[]> {
  let text: string;
  try {
    text = await readFile(config.file, 'utf8');
  } catch {
    return [];
  }

  const entries = findLegacyEntries(text, config.format, old);
  return config.manual != null ? entries.map(e => ({ ...e, manual: config.manual })) : entries;
}

function addressesOf(server: unknown): string[] {
  if (!isObject(server)) return [];

  // Windsurf uses serverUrl and Gemini CLI httpUrl; stdio bridges such as mcp-remote take the URL as an argument.
  const args = Array.isArray(server.args) ? (server.args as unknown[]) : [];
  return [server.url, server.serverUrl, server.httpUrl, ...args].filter(
    (value): value is string => typeof value === 'string' && /^https?:\/\//i.test(value),
  );
}

function isOldAddress(address: string, old: OldAddress): boolean {
  if (!URL.canParse(address)) return false;

  const { hostname, port, pathname } = new URL(address);
  const hosts = ['127.0.0.1', 'localhost', '[::1]', '0.0.0.0', ...(old.hosts ?? [])];
  return /^\/(mcp|sse)\/?$/.test(pathname) && hosts.includes(hostname) && old.ports.includes(Number(port || 80));
}

/** Every group of servers in a config, including the per-project ones in Claude Code's `~/.claude.json`. */
function serverMapsOf(config: unknown): JsonObject[] {
  if (!isObject(config)) return [];

  const projects = isObject(config.projects) ? Object.values(config.projects).filter(isObject) : [];
  return [config, ...projects].flatMap(group => serverKeys.map(key => group[key]).filter(isObject));
}

function isObject(value: unknown): value is JsonObject {
  return value != null && typeof value === 'object' && !Array.isArray(value);
}

interface TomlSection {
  name: string;
  /** The first line, and the line after the last setting. */
  start: number;
  end: number;
  url?: string;
  /** Every setting is on a line of its own, so the section ends where it seems to. */
  simple: boolean;
}

const tomlHeader = /^\s*\[\[?[^\]]*\]\]?\s*(?:#.*)?$/;
const tomlServer = /^\s*\[\s*mcp_servers\s*\.\s*(?:"([^"]+)"|'([^']+)'|([\w-]+))\s*(?:\.[^\]]*)?\]/;

function tomlSections(lines: string[]): TomlSection[] {
  const sections: TomlSection[] = [];
  let current: TomlSection | undefined;
  lines.forEach((line, index) => {
    if (tomlHeader.test(line)) {
      const match = tomlServer.exec(line);
      const name = match?.[1] ?? match?.[2] ?? match?.[3];
      current = name != null ? { name, start: index, end: index + 1, simple: true } : undefined;
      if (current != null) sections.push(current);
      return;
    }
    if (current == null || /^\s*(?:#.*)?$/.test(line)) return;

    current.end = index + 1;
    const value = /^\s*[\w."'-]+\s*=\s*(.*?)\s*$/.exec(line)?.[1];
    const closed =
      value != null &&
      (/^(?:"(?:\\.|[^"\\])*"|'[^']*'|\[.*\]|\{.*\})\s*(?:#.*)?$/.test(value) || /^[\w+-]/.test(value));
    if (!closed) current.simple = false;
    current.url ??= /^\s*url\s*=\s*["']([^"']+)["']/.exec(line)?.[1];
  });
  return sections;
}

function findInToml(text: string, old: OldAddress): LegacyEntry[] {
  const lines = text.split(/\r?\n/);
  const sections = tomlSections(lines);
  // A multi-line string can hold text that looks like a section.
  const plain = !/"""|'''/.test(text);

  const entries = new Map<string, LegacyEntry>();
  for (const { name, url } of sections) {
    if (entries.has(name) || !isLegacyServer(name, { url }, old)) continue;

    const removable = plain && sections.every(s => s.name !== name || s.simple);
    entries.set(name, {
      name,
      ...(url != null ? { url } : {}),
      ...(removable ? {} : { manual: notPlainToml }),
    });
  }

  const settings = lines.filter(line => !/^\s*#/.test(line)).join('\n');
  for (const name of legacyServerNames) {
    // Written as a dotted key or an inline table rather than a section of its own.
    if (!entries.has(name) && settings.includes(name)) entries.set(name, { name, manual: notPlainToml });
  }
  return [...entries.values()];
}

function removeFromToml(text: string, names: readonly string[]): string | undefined {
  if (/"""|'''/.test(text)) return undefined;

  const lines = text.split('\n');
  const sections = tomlSections(lines.map(line => line.replace(/\r$/, ''))).filter(s => names.includes(s.name));
  if (sections.length === 0 || sections.some(s => !s.simple)) return undefined;

  for (const { start, end } of sections.reverse()) {
    let count = end - start;
    if ((start === 0 || lines[start - 1].trim() === '') && lines[end]?.trim() === '' && end < lines.length - 1) count++;
    lines.splice(start, count);
  }
  return lines.join('\n').replace(/\n(?:\r?\n)+$/, '\n');
}
