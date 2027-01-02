import type { WorkspaceFolder } from 'vscode';
import { ConfigurationTarget, workspace } from 'vscode';
import type { Discovery } from '@wc-ai/core';
import { excludeEntries, findExcluded, portableExcludes } from '@wc-ai/core';

const section = 'manifests.exclude';

/** Excluded for everyone on the project, through its settings, or only for this user. */
export type ExcludeScope = 'project' | 'user';

/**
 * Every exclude that applies to `folder`. Unlike most settings, the levels add up: the project's
 * entries, made portable because its settings are shared between machines, plus the user's, which
 * apply only to the paths they name.
 */
export function getExcludes(folder: WorkspaceFolder): string[] {
  const { user, project } = levels(folder);
  return [...new Set([...user, ...project])];
}

/**
 * The excluded manifests, and for whom. Each folder has its own settings and MCP server, so a
 * library found from several folders counts as excluded only when all of them exclude it.
 */
export function findExcludedLibraries(discovery: Discovery): Map<string, ExcludeScope> {
  const folders = (workspace.workspaceFolders ?? []).map(folder => ({
    found: (manifest: string) => excludeEntries(discovery, manifest, folder.uri.toString()) != null,
    excluded: findExcludedIn(discovery, folder),
  }));

  const excluded = new Map<string, ExcludeScope>();
  for (const manifest of discovery.manifests) {
    const found = folders.filter(f => f.found(manifest));
    if (found.length === 0 || !found.every(f => f.excluded.has(manifest))) continue;
    excluded.set(manifest, found.every(f => f.excluded.get(manifest) === 'project') ? 'project' : 'user');
  }
  return excluded;
}

/** The manifests one folder excludes, and for whom. */
export function findExcludedIn(discovery: Discovery, folder: WorkspaceFolder): Map<string, ExcludeScope> {
  const uri = folder.uri.toString();
  const project = findExcluded(discovery, levels(folder).project, uri);
  return new Map(
    [...findExcluded(discovery, getExcludes(folder), uri)].map(m => [m, project.has(m) ? 'project' : 'user']),
  );
}

/** Excludes a library in the settings of every folder it was found from, or in the user's settings. */
export async function excludeLibrary(discovery: Discovery, manifest: string, scope: ExcludeScope): Promise<void> {
  const found = (workspace.workspaceFolders ?? []).flatMap(folder => {
    const entries = excludeEntries(discovery, manifest, folder.uri.toString());
    return entries != null ? [{ folder, entries }] : [];
  });

  if (scope === 'user') {
    const current = settings().inspect<string[]>(section)?.globalValue ?? [];
    const updated = [...new Set([...current, ...found.map(f => f.entries.user)])];
    if (updated.length > current.length) await settings().update(section, updated, ConfigurationTarget.Global);
    return;
  }

  for (const { folder, entries } of found) {
    const { target, value } = folderSettings(folder);
    if (!value.includes(entries.project)) {
      await settings(folder).update(section, [...value, entries.project], target);
    }
  }
}

/** Removes every entry that excludes the library, from the user's, the workspace's and each folder's settings. */
export async function includeLibrary(discovery: Discovery, manifest: string): Promise<void> {
  const folders = workspace.workspaceFolders ?? [];
  const remove = async (
    entries: string[] | undefined,
    target: ConfigurationTarget,
    appliesTo: readonly WorkspaceFolder[],
    folder?: WorkspaceFolder,
  ) => {
    if (entries == null) return;

    const kept = entries.filter(
      entry =>
        !appliesTo.some(({ uri }) => {
          const exclude = target === ConfigurationTarget.Global ? [entry] : portableExcludes([entry], [uri.toString()]);
          return findExcluded(discovery, exclude, uri.toString()).has(manifest);
        }),
    );
    if (kept.length === entries.length) return;
    await settings(folder).update(section, kept.length > 0 ? kept : undefined, target);
  };

  const inspect = settings().inspect<string[]>(section);
  await remove(inspect?.globalValue, ConfigurationTarget.Global, folders);
  await remove(inspect?.workspaceValue, ConfigurationTarget.Workspace, folders);
  if (workspace.workspaceFile != null) {
    for (const folder of folders) {
      const { target, value } = folderSettings(folder);
      await remove(value, target, [folder], folder);
    }
  }
}

function settings(folder?: WorkspaceFolder) {
  return workspace.getConfiguration('wcai', folder?.uri);
}

/** The user's entries as written, and the project's made portable. */
function levels(folder: WorkspaceFolder): { user: string[]; project: string[] } {
  const inspect = settings(folder).inspect<string[]>(section);
  const project = [...new Set([...(inspect?.workspaceValue ?? []), ...(inspect?.workspaceFolderValue ?? [])])];
  return {
    user: inspect?.globalValue ?? [],
    project: portableExcludes(project, [folder.uri.toString()]),
  };
}

/**
 * Where a folder's `.vscode/settings.json` is reached: as the workspace's settings when one folder
 * is open, and as the folder's in a multi-root workspace.
 */
function folderSettings(folder: WorkspaceFolder): { target: ConfigurationTarget; value: string[] } {
  const inspect = settings(folder).inspect<string[]>(section);
  return workspace.workspaceFile != null
    ? { target: ConfigurationTarget.WorkspaceFolder, value: inspect?.workspaceFolderValue ?? [] }
    : { target: ConfigurationTarget.Workspace, value: inspect?.workspaceValue ?? [] };
}
