import type { Discovery } from './discovery.js';
import { pathFrom } from './repository.js';

type Excludable = Pick<Discovery, 'sources' | 'links'>;

/**
 * The discovered manifests that `exclude` leaves out. Each entry is a manifest's URI, its path
 * relative to the project folder, or its package's name. URIs are compared decoded, because VS
 * Code and Node encode the same path differently. With `inFolder`, only what was found from that
 * folder is matched, by its paths there, as if the folder had been searched on its own.
 */
export function findExcluded(discovery: Excludable, exclude: readonly string[], inFolder?: string): Set<string> {
  const excluded = new Set<string>();
  if (exclude.length === 0) return excluded;

  const uris = new Set(exclude.filter(isUri).map(comparable));
  const namesAndPaths = new Set(exclude.filter(e => !isUri(e)).map(normalizePath));

  for (const [uri, allSources] of discovery.sources) {
    const sources = inFolder != null ? allSources.filter(s => isFolder(s.folder, inFolder)) : allSources;
    if (sources.length === 0) continue;

    const locations = locationsOf(discovery, uri, inFolder).map(comparable);
    const matches =
      locations.some(location => uris.has(location)) ||
      sources.some(({ folder, packageName }) => {
        if (packageName != null && namesAndPaths.has(packageName)) return true;

        const root = comparable(folder);
        if (locations.some(l => namesAndPaths.has(pathFrom(root, l)))) return true;
        if (packageName == null || !uri.startsWith('https:')) return false;

        // The library was excluded where it was installed, and is now read from the registry instead.
        return (
          [...uris].some(u => u.startsWith(root) && installedPackage(u) === packageName) ||
          [...namesAndPaths].some(p => installedPackage(p) === packageName)
        );
      });
    if (matches) excluded.add(uri);
  }
  return excluded;
}

/** The packages that `exclude` names for a folder: by name, or by where they'd be installed in it. */
export function excludedPackages(exclude: readonly string[], folder: string): Set<string> {
  const root = comparable(withSlash(folder));
  return new Set(
    exclude.map(entry => {
      if (!isUri(entry)) return installedPackage(normalizePath(entry)) ?? entry;

      const uri = comparable(entry);
      return (uri.startsWith(root) ? installedPackage(uri) : undefined) ?? entry;
    }),
  );
}

/**
 * What to write to a folder's settings to exclude a manifest: for everyone on the project, its
 * package name, or its path in the folder when it has no package; for one user, its URI there.
 * Undefined when the manifest wasn't found from the folder.
 */
export function excludeEntries(
  discovery: Excludable,
  manifest: string,
  folder: string,
): { project: string; user: string } | undefined {
  const sources = discovery.sources.get(manifest)?.filter(s => isFolder(s.folder, folder)) ?? [];
  if (sources.length === 0) return undefined;

  const [user] = locationsOf(discovery, manifest, folder);
  const root = comparable(withSlash(folder));
  const path = comparable(user);
  const project =
    sources.find(s => s.packageName != null)?.packageName ?? (path.startsWith(root) ? path.slice(root.length) : user);
  return { project, user };
}

/**
 * Makes excludes shared through a project's settings work on every machine: a dependency's URI
 * from outside `folders` becomes its package name. Only for settings that belong to the project.
 * In user settings, such a URI excludes the library from some other project.
 */
export function portableExcludes(exclude: readonly string[], folders: readonly string[]): string[] {
  const roots = folders.map(f => comparable(withSlash(f)));
  return exclude.map(entry => {
    if (!isUri(entry)) return entry;

    const uri = comparable(entry);
    return roots.some(root => uri.startsWith(root)) ? entry : (installedPackage(uri) ?? entry);
  });
}

/** Every path a manifest is linked at, or only those in `folder`, for a package several folders install. */
function locationsOf(discovery: Excludable, uri: string, folder?: string): string[] {
  const all = [uri, ...(discovery.links.get(uri) ?? [])];
  if (folder == null) return all;

  const root = comparable(withSlash(folder));
  const inside = all.filter(location => comparable(location).startsWith(root));
  return inside.length > 0 ? inside : [uri];
}

function isFolder(a: string, b: string): boolean {
  return comparable(withSlash(a)) === comparable(withSlash(b));
}

function withSlash(folder: string): string {
  return folder.endsWith('/') ? folder : `${folder}/`;
}

function isUri(entry: string): boolean {
  return /^[a-z][a-z\d+.-]*:\/\//i.test(entry);
}

/** The URI decoded, with a Windows drive letter in lower case, as VS Code writes it. */
function comparable(uri: string): string {
  let decoded = uri;
  try {
    decoded = decodeURIComponent(uri);
  } catch {
    // A stray % means the entry wasn't encoded.
  }
  return decoded.replace(/^file:\/\/\/[A-Z]:/, drive => drive.toLowerCase());
}

function normalizePath(path: string): string {
  return path.replaceAll('\\', '/').replace(/^\.\//, '');
}

/** The package a path inside `node_modules` belongs to. */
function installedPackage(path: string): string | undefined {
  return /.*(?:^|\/)node_modules\/((?:@[^/]+\/)?[^/]+)\//.exec(path)?.[1];
}
