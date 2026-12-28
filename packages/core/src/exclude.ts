import type { Discovery } from './discovery.js';

/**
 * The discovered manifests that `exclude` leaves out. Each entry is a manifest's URI, its path
 * relative to the project folder, or its package's name. URIs are compared decoded, because VS
 * Code and Node encode the same path differently.
 */
export function findExcluded(discovery: Pick<Discovery, 'sources' | 'links'>, exclude: readonly string[]): Set<string> {
  const excluded = new Set<string>();
  if (exclude.length === 0) return excluded;

  const uris = new Set(exclude.filter(isUri).map(comparable));
  const namesAndPaths = new Set(exclude.filter(e => !isUri(e)).map(normalizePath));

  for (const [uri, sources] of discovery.sources) {
    const locations = [uri, ...(discovery.links.get(uri) ?? [])].map(comparable);
    const matches =
      locations.some(location => uris.has(location)) ||
      sources.some(({ folder, packageName }) => {
        if (packageName != null && namesAndPaths.has(packageName)) return true;

        const root = comparable(folder);
        if (locations.some(l => l.startsWith(root) && namesAndPaths.has(l.slice(root.length)))) return true;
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

/**
 * Makes excludes shared through a project's settings work on every machine: a dependency's URI
 * from outside `folders` becomes its package name. Only for settings that belong to the project.
 * In user settings, such a URI excludes the library from some other project.
 */
export function portableExcludes(exclude: readonly string[], folders: readonly string[]): string[] {
  const roots = folders.map(f => comparable(f.endsWith('/') ? f : `${f}/`));
  return exclude.map(entry => {
    if (!isUri(entry)) return entry;

    const uri = comparable(entry);
    return roots.some(root => uri.startsWith(root)) ? entry : (installedPackage(uri) ?? entry);
  });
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
