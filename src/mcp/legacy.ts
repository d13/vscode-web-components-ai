import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import type { WorkspaceFolder } from 'vscode';
import { ConfigurationTarget, env, ExtensionMode, Uri, workspace } from 'vscode';
import type { AgentId } from '@wc-ai/cli/init';
import { agentIds, agents, projectConfigs } from '@wc-ai/cli/init';
import type { LegacyConfig, LegacyEntry, OldAddress } from '@wc-ai/cli/legacy';
import { findInFile, findInServers, legacyHomeConfigs, removeFromFile } from '@wc-ai/cli/legacy';
import type { GlobalStorage } from '../constants';
import type { Container } from '../container';
import { Logger } from '../system/logger';

/** Something 1.2.1's setup left behind: a server in an agent's config file or in VS Code's settings, or an old setting. */
export interface OldItem extends LegacyEntry {
  /** Where it is, for grouping: the project folder, the home folder or VS Code. */
  group: string;
  agent: string;
  agentId?: AgentId;
  folder?: WorkspaceFolder;
  source: { type: 'file'; config: LegacyConfig } | { type: 'setting'; setting: SettingLevel; path: readonly string[] };
}

interface SettingLevel {
  section: string;
  target: ConfigurationTarget;
  folder?: WorkspaceFolder;
  value: unknown;
}

export interface CleanUpResult {
  removed: OldItem[];
  failed: OldItem[];
  /** The folder holding the originals. */
  backup: string;
}

const oldSettings = ['wcai.mcp.port', 'wcai.mcp.host', 'wcai.mcp.storeHostAndPortOnStart'];

/**
 * The settings 1.2.1's guide had people add servers to, and where the servers are in each. VS Code's
 * own `mcp` setting is left out: it's `mcp.json`, and updating it rewrites that file without its comments.
 */
const serverSettings: { agent: string; section: string; path: string[] }[] = [
  { agent: 'Amp', section: 'amp.mcpServers', path: [] },
  { agent: 'Augment', section: 'augment.advanced', path: ['mcpServers'] },
];

export function hasOldServerSettings(): boolean {
  return ['wcai.mcp.port', 'wcai.mcp.host'].some(section => levelsOf(section).length > 0);
}

/** Where 1.2.1's server listened. It saved the port the OS gave it to settings, unless told not to. */
export function oldServerAddress({ storage }: Container): OldAddress {
  return { ...addressInSettings(), remembered: storage.get('oldServer') };
}

function addressInSettings(): GlobalStorage['oldServer'] {
  return {
    ports: levelsOf('wcai.mcp.port')
      .map(l => l.value)
      .filter((v): v is number => typeof v === 'number' && v > 0),
    hosts: levelsOf('wcai.mcp.host')
      .map(l => l.value)
      .filter((v): v is string => typeof v === 'string'),
  };
}

/** Keeps the address in the old settings, for projects still to clean up when they're gone. */
export async function rememberOldServer({ storage }: Container): Promise<void> {
  // Without 1.2.1's own flag, the settings came from a repository or another machine.
  if (storage.get('firstMcpStartRan') !== true) return;

  const { ports, hosts } = storage.get('oldServer') ?? { ports: [], hosts: [] };
  const current = addressInSettings();
  const address = {
    ports: [...new Set([...ports, ...current.ports])],
    hosts: [...new Set([...hosts, ...current.hosts])],
  };
  if (address.ports.length > ports.length || address.hosts.length > hosts.length) {
    await storage.store('oldServer', address);
  }
}

/** The home folder's name in the UI. In a remote window it belongs to the remote machine. */
export function homeLabel(): string {
  return env.remoteName != null ? `Home folder on the remote machine (${env.remoteName})` : 'Home folder';
}

interface Location {
  group: string;
  folder?: WorkspaceFolder;
  config: LegacyConfig & { id?: AgentId };
}

function projectLocations(): Location[] {
  return (workspace.workspaceFolders ?? [])
    .filter(f => f.uri.scheme === 'file')
    .flatMap(folder => projectConfigs(folder.uri.fsPath).map(config => ({ group: folder.name, folder, config })));
}

/** The configs outside any project: in the home folder and the editor's user folder. */
function userLocations({ context }: Container): Location[] {
  // Tests point this at a scratch folder, so they never touch real configs.
  const home =
    (context.extensionMode !== ExtensionMode.Production ? process.env.WCAI_TEST_HOME : undefined) ?? homedir();
  const locations: Location[] = legacyHomeConfigs(home).map(config => ({ group: homeLabel(), config }));

  // Global storage is in the editor's user folder, beside its mcp.json and other extensions' storage.
  const globalStorage = dirname(context.globalStorageUri.fsPath);
  const user = (agent: string, ...path: string[]): Location => ({
    group: `${env.appName} user data`,
    config: { agent, file: join(...path), format: 'json' },
  });
  locations.push(
    user('VS Code', dirname(globalStorage), 'mcp.json'),
    user('Cline', globalStorage, 'saoudrizwan.claude-dev', 'settings', 'cline_mcp_settings.json'),
  );
  return locations;
}

/** The path as VS Code gives it. It writes Windows drives in lower case, and Node doesn't. */
function comparablePath(file: string): string {
  return Uri.file(file).fsPath;
}

async function findInLocations(container: Container, locations: Location[], file?: string): Promise<OldItem[]> {
  const old = oldServerAddress(container);
  const unique = new Map<string, Location>();
  for (const location of locations) {
    const path = comparablePath(location.config.file);
    if (!unique.has(path) && (file == null || path === comparablePath(file))) unique.set(path, location);
  }

  const inFiles = await Promise.all(
    [...unique.values()].map(async ({ group, folder, config }) =>
      (await findInFile(config, old)).map(
        (entry): OldItem => ({
          ...entry,
          group,
          folder,
          agent: config.agent,
          agentId: config.id ?? agentIds.find(id => agents[id].name === config.agent),
          source: { type: 'file', config },
        }),
      ),
    ),
  );
  return inFiles.flat();
}

/** The old servers in configs outside any project, which every project's agents use. */
export function findOldUserItems(container: Container): Promise<OldItem[]> {
  // A home folder open as a project has its configs listed there.
  const open = new Set(projectLocations().map(l => comparablePath(l.config.file)));
  return findInLocations(
    container,
    userLocations(container).filter(l => !open.has(comparablePath(l.config.file))),
  );
}

/** Everything 1.2.1's setup left in the open folders, the home folder and settings, or only in `file`. */
export async function findOldItems(container: Container, file?: string): Promise<OldItem[]> {
  const inFiles = await findInLocations(container, [...projectLocations(), ...userLocations(container)], file);
  if (file != null) return inFiles;

  const old = oldServerAddress(container);
  const inSettings = serverSettings.flatMap(({ agent, section, path }) =>
    levelsOf(section).flatMap(setting =>
      findInServers(asObject(path.reduce<unknown>((value, key) => asObject(value)[key], setting.value)), old).map(
        (entry): OldItem => ({
          ...entry,
          group: settingsLabel(setting),
          folder: setting.folder,
          agent,
          source: { type: 'setting', setting, path: [...path, entry.name] },
        }),
      ),
    ),
  );
  const settings = oldSettings.flatMap(section =>
    levelsOf(section).map(
      (setting): OldItem => ({
        name: section,
        group: settingsLabel(setting),
        agent: 'Old setting',
        source: { type: 'setting', setting, path: [] },
      }),
    ),
  );
  return [...inFiles, ...inSettings, ...settings];
}

/** Whether anything still points at the old server, in the open folders, the home folder or settings. */
export async function hasOldServers(container: Container): Promise<boolean> {
  const items = await findOldItems(container);
  return items.some(i => i.source.type === 'file' || i.source.path.length > 0);
}

/** Removes the items, after saving the originals of the files and settings they're in. */
export async function removeOldItems(container: Container, items: readonly OldItem[]): Promise<CleanUpResult> {
  const backup = join(
    container.context.globalStorageUri.fsPath,
    'backups',
    `clean-up-${new Date().toISOString().replace(/[:.]/g, '-')}`,
  );
  const result: CleanUpResult = { removed: [], failed: [], backup };
  const old = oldServerAddress(container);
  // The originals can hold other servers' tokens.
  await mkdir(backup, { recursive: true, mode: 0o700 });
  // The settings that say so may be among the items.
  await rememberOldServer(container);

  const byFile = new Map<LegacyConfig, OldItem[]>();
  const bySetting = new Map<string, OldItem[]>();
  for (const item of items) {
    if (item.source.type === 'file') {
      byFile.set(item.source.config, [...(byFile.get(item.source.config) ?? []), item]);
    } else {
      const { section, target, folder } = item.source.setting;
      const key = `${section}|${target}|${folder?.uri.toString() ?? ''}`;
      bySetting.set(key, [...(bySetting.get(key) ?? []), item]);
    }
  }

  const originals = [...bySetting.values()].map(([{ source, group }]) =>
    source.type === 'setting' ? { in: group, setting: source.setting.section, value: source.setting.value } : undefined,
  );
  if (originals.length > 0) {
    await writeFile(join(backup, 'settings.json'), `${JSON.stringify(originals, null, 2)}\n`, { mode: 0o600 });
  }

  const attempt = async (group: OldItem[], what: string, remove: () => Promise<boolean>) => {
    let removed = false;
    try {
      removed = await remove();
    } catch (error) {
      Logger.error(error, `Unable to clean up ${what}`);
    }
    result[removed ? 'removed' : 'failed'].push(...group);
  };

  for (const [config, group] of byFile) {
    await attempt(group, config.file, async () => {
      const copy = join(backup, config.file.replace(/^([a-z]):/i, '$1'));
      await mkdir(dirname(copy), { recursive: true, mode: 0o700 });
      await copyFile(config.file, copy);
      return removeFromFile(config, group, old);
    });
  }

  for (const group of bySetting.values()) {
    const [{ source }] = group;
    if (source.type !== 'setting') continue;

    const { section, target, folder, value } = source.setting;
    await attempt(group, section, async () => {
      const updated = group.reduce<unknown>(
        (current, item) => (item.source.type === 'setting' ? without(current, item.source.path) : current),
        value,
      );
      await workspace.getConfiguration(undefined, folder?.uri).update(section, updated, target);
      return true;
    });
  }

  return result;
}

/** The value without what's at `path`, or undefined when that leaves nothing. */
function without(value: unknown, path: readonly string[]): unknown {
  if (path.length === 0) return undefined;

  const [key, ...rest] = path;
  const { [key]: child, ...others } = asObject(value);
  const updated = without(child, rest);
  const result = updated === undefined ? others : { ...others, [key]: updated };
  return Object.keys(result).length > 0 ? result : undefined;
}

/** A setting's own value at each level it's set, including settings no installed extension declares. */
function levelsOf(section: string): SettingLevel[] {
  const inspect = workspace.getConfiguration().inspect(section);
  const levels: SettingLevel[] = [
    { section, target: ConfigurationTarget.Global, value: inspect?.globalValue },
    { section, target: ConfigurationTarget.Workspace, value: inspect?.workspaceValue },
  ];
  if (workspace.workspaceFile != null) {
    for (const folder of workspace.workspaceFolders ?? []) {
      const value = workspace.getConfiguration(undefined, folder.uri).inspect(section)?.workspaceFolderValue;
      levels.push({ section, target: ConfigurationTarget.WorkspaceFolder, folder, value });
    }
  }
  return levels.filter(l => l.value !== undefined);
}

function settingsLabel({ target, folder }: SettingLevel): string {
  if (target === ConfigurationTarget.Global) return 'User settings';
  return folder != null ? `${folder.name} settings` : 'Workspace settings';
}

function asObject(value: unknown): Record<string, unknown> {
  return value != null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}
