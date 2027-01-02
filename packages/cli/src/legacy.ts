import { isUtf8 } from 'node:buffer';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isLossless, parseJsonc } from './jsonc.js';

/** The names 1.2.1's Copy Config gave its HTTP and SSE servers, which no longer exist. */
export const legacyServerNames: readonly string[] = ['mcp-wcai-http', 'mcp-wcai-sse'];

/** The name 1.2.1's guide gave its server in Claude Code. Other servers use it too, so it takes the old address to tell. */
const guideServerName = 'sse-server';

/** Where 1.2.1's server listened, from its `wcai.mcp.port` and `wcai.mcp.host` settings. The OS picked the port by default. */
export interface OldAddress {
  ports: readonly number[];
  hosts?: readonly string[];
  /** An address its settings no longer hold. Only the guide's name is matched by it, because the port may have a new use. */
  remembered?: OldAddress;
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
  /** The keys that lead to it in the config, when the config could be read. */
  path?: readonly string[];
  url?: string;
  /** Why the entry has to be removed by hand. */
  manual?: string;
}

/** The keys agents list their MCP servers under: most of them, VS Code's `mcp.json`, and Amp. */
const serverKeys = ['mcpServers', 'servers', 'amp.mcpServers'];
const notPlainJson = "it has comments or isn't plain JSON";
const notLossless = 'it has repeated keys or numbers that editing would change';
const notUtf8 = "it isn't saved as UTF-8";
const notPlainToml = 'its TOML is too complex to edit safely';

type JsonObject = Record<string, unknown>;

/** Whether a server entry is 1.2.1's: by its name, by the address in the old settings, or by the guide's name and a remembered address. */
export function isLegacyServer(name: string, server: unknown, old: OldAddress): boolean {
  if (legacyServerNames.includes(name)) return true;

  const known = name === guideServerName && old.remembered != null ? [old, old.remembered] : [old];
  return addressesOf(server).some(address => known.some(o => isOldAddress(address, o)));
}

/** The servers in an agent's config that 1.2.1's guide had people add. */
export function findLegacyEntries(text: string, format: ConfigFormat, old: OldAddress): LegacyEntry[] {
  if (format === 'toml') return findInToml(text, old);

  let config: unknown;
  let manual: string | undefined;
  try {
    config = JSON.parse(text);
    if (!isLossless(text)) manual = notLossless;
  } catch {
    manual = notPlainJson;
    try {
      config = parseJsonc(text);
    } catch {
      return legacyServerNames.filter(name => text.includes(`"${name}"`)).map(name => ({ name, manual }));
    }
  }

  return serverMapsOf(config).flatMap(({ path, servers }) =>
    findInServers(servers, old, path).map(e => (manual ? { ...e, manual } : e)),
  );
}

/** The old servers in one group of servers, keyed by name, which is at `path` in its config. */
export function findInServers(servers: JsonObject, old: OldAddress, path: readonly string[] = []): LegacyEntry[] {
  return Object.entries(servers)
    .filter(([name, server]) => isLegacyServer(name, server, old))
    .map(([name, server]) => {
      const url = addressesOf(server)[0];
      return { name, path: [...path, name], ...(url != null ? { url } : {}) };
    });
}

/**
 * The config without `entries`, or undefined when it can't be edited or has none of them. One that
 * was replaced since it was found, or that only shares its name with an old server, is left alone.
 */
export function removeEntries(
  text: string,
  format: ConfigFormat,
  entries: readonly LegacyEntry[],
  old: OldAddress,
): string | undefined {
  const asked = new Set(entries.map(e => JSON.stringify(e.path)));
  const current = findLegacyEntries(text, format, old).filter(
    e => e.manual == null && e.path != null && asked.has(JSON.stringify(e.path)),
  );
  if (current.length === 0) return undefined;
  if (format === 'toml') return removeFromToml(text, new Set(current.map(e => e.name)));

  const config = JSON.parse(text) as unknown;
  const paths = new Set(current.map(e => JSON.stringify(e.path)));
  for (const { path, servers } of serverMapsOf(config)) {
    for (const name of Object.keys(servers)) {
      if (paths.has(JSON.stringify([...path, name]))) delete servers[name];
    }
  }

  const indent = indentOf(text) ?? (text.trim().includes('\n') ? 2 : undefined);
  const json = JSON.stringify(config, null, indent);
  return `${usesCrlf(text) ? json.replaceAll('\n', '\r\n') : json}${/\s*$/.exec(text)?.[0] ?? ''}`;
}

/** What the config indents its first level with, if anything. */
export function indentOf(text: string): string | undefined {
  return /^([ \t]+)"/m.exec(text)?.[1];
}

/** Whether every line ends in CRLF, so a file that mixes line endings isn't changed to use one. */
export function usesCrlf(text: string): boolean {
  return text.includes('\r\n') && !/(?<!\r)\n/.test(text);
}

/** The file's text, or undefined when it isn't UTF-8, which writing it back would corrupt. */
export function decodeText(data: Buffer): string | undefined {
  // UTF-16 without a byte order mark can pass for UTF-8 that has null characters.
  return isUtf8(data) && !data.includes(0) ? data.toString('utf8') : undefined;
}

/** The text of a file that isn't UTF-8, good enough to search but not to write back. */
export function guessText(data: Buffer): string {
  const firstNull = data.indexOf(0);
  if (firstNull === -1) return data.toString('latin1');
  if (firstNull % 2 === 1) return data.toString('utf16le');
  // Node can't decode big-endian UTF-16, whose ASCII characters start with a null.
  return Buffer.from(data.subarray(0, data.length - (data.length % 2)))
    .swap16()
    .toString('utf16le');
}

/** Removes the entries from a config file. False when it can't be edited or no longer has them. */
export async function removeFromFile(
  config: LegacyConfig,
  entries: readonly LegacyEntry[],
  old: OldAddress,
): Promise<boolean> {
  if (config.manual != null) return false;

  const text = decodeText(await readFile(config.file));
  if (text == null) return false;

  const updated = removeEntries(text, config.format, entries, old);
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
    json('Grok Build (formerly Cursor)', home, '.cursor', 'mcp.json'),
    { agent: 'Codex', file: join(home, '.codex', 'config.toml'), format: 'toml' },
    json('Gemini CLI', home, '.gemini', 'settings.json'),
    json('Kiro', home, '.kiro', 'settings', 'mcp.json'),
    json('Devin Desktop (formerly Windsurf)', home, '.codeium', 'windsurf', 'mcp_config.json'),
    json(
      'Devin Desktop (formerly Windsurf)',
      platform === 'win32' ? appData : join(home, '.config'),
      'devin',
      'mcp_config.json',
    ),
    json('Trae', appData, 'Trae', 'User', 'mcp.json'),
    json('Void', home, '.void-editor', 'mcp.json'),
    json('Amp', home, '.config', 'amp', 'settings.json'),
  ];
}

/** Reads a config and finds its old servers. A missing or unreadable file has none. */
export async function findInFile(config: LegacyConfig, old: OldAddress): Promise<LegacyEntry[]> {
  let data: Buffer;
  try {
    data = await readFile(config.file);
  } catch {
    return [];
  }

  const text = decodeText(data);
  const manual = config.manual ?? (text == null ? notUtf8 : undefined);
  const entries = findLegacyEntries(text ?? guessText(data), config.format, old);
  return manual != null ? entries.map(e => ({ ...e, manual })) : entries;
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

/** Every group of servers in a config and its keys, including the per-project ones in Claude Code's `~/.claude.json`. */
function serverMapsOf(config: unknown): { path: string[]; servers: JsonObject }[] {
  if (!isObject(config)) return [];

  const projects = isObject(config.projects) ? Object.entries(config.projects) : [];
  const groups = [
    { path: [] as string[], value: config as unknown },
    ...projects.map(([key, value]) => ({ path: ['projects', key], value })),
  ];
  return groups.flatMap(({ path, value }) =>
    serverKeys.flatMap(key => {
      const servers = isObject(value) ? value[key] : undefined;
      return isObject(servers) ? [{ path: [...path, key], servers }] : [];
    }),
  );
}

export function isObject(value: unknown): value is JsonObject {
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
const tomlKey = `(?:"([^"]+)"|'([^']+)'|([\\w-]+))`;
const tomlServers = `["']?mcp_servers["']?`;
const tomlServer = new RegExp(`^\\s*\\[\\s*${tomlServers}\\s*\\.\\s*${tomlKey}\\s*(?:\\.[^\\]]*)?\\]`);
const tomlServersTable = new RegExp(`^\\s*\\[\\s*${tomlServers}\\s*\\]`);
const tomlServerSetting = new RegExp(`^\\s*${tomlKey}\\s*[.=]`);
const tomlRootServer = new RegExp(`^\\s*${tomlServers}\\s*\\.\\s*${tomlKey}\\s*[.=]`);
const tomlInlineServers = new RegExp(`^\\s*${tomlServers}\\s*=`);
const tomlTokens = /"((?:\\.|[^"\\])*)"|'([^']*)'|([\w-]+)|#.*|[{}[\],]/g;

/** The servers a Codex config has, or undefined when they're all in one inline table, which can't be added to. */
export function tomlServerNames(text: string): string[] | undefined {
  const names: string[] = [];
  const add = (match: RegExpExecArray | null) => {
    const name = match?.[1] ?? match?.[2] ?? match?.[3];
    if (name != null) names.push(name);
  };

  let table: 'root' | 'servers' | 'other' = 'root';
  for (const line of text.split(/\r?\n/)) {
    if (tomlHeader.test(line)) {
      table = tomlServersTable.test(line) ? 'servers' : 'other';
      add(tomlServer.exec(line));
    } else if (table === 'servers') {
      add(tomlServerSetting.exec(line));
    } else if (table === 'root') {
      if (tomlInlineServers.test(line)) return undefined;
      add(tomlRootServer.exec(line));
    }
  }
  return names;
}

/** The names in `mcp_servers = { … }`, a Codex config's servers in one inline table. */
export function tomlInlineServerNames(text: string): string[] {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex(line => tomlInlineServers.test(line));
  if (start === -1) return [];

  const value = lines.slice(start).join('\n').replace(tomlInlineServers, '');
  const names: string[] = [];
  let depth = 0;
  let isName = false;
  for (const [token, double, single, bare] of value.matchAll(tomlTokens)) {
    if (token.startsWith('#')) continue;
    if (token === '{' || token === '[') depth++;
    else if (token === '}' || token === ']') depth--;
    else if (isName && depth === 1) names.push(double ?? single ?? bare);
    if (depth === 0) break;
    isName = token === '{' || token === ',';
  }
  return names;
}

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
      path: ['mcp_servers', name],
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

function removeFromToml(text: string, names: ReadonlySet<string>): string {
  const lines = text.split('\n');
  const sections = tomlSections(lines.map(line => line.replace(/\r$/, ''))).filter(s => names.has(s.name));
  for (const { start, end } of sections.reverse()) {
    let count = end - start;
    if ((start === 0 || lines[start - 1].trim() === '') && lines[end]?.trim() === '' && end < lines.length - 1) count++;
    lines.splice(start, count);
  }
  return lines.join('\n').replace(/\n(?:\r?\n)+$/, '\n');
}
