import { findExcluded } from './exclude.js';
import type { CancellationSignal, Host, Logger } from './host.js';
import { resolveInPackage } from './host.js';
import { registryPackageJson, registryUrl } from './registry.js';

const packageReadConcurrency = 24;
const fallbackManifestPaths = ['custom-elements.json', 'dist/custom-elements.json'];

export interface ManifestSource {
  uri: string;
  /** The project folder the manifest was found from. */
  folder: string;
  packageJson?: string;
  packageName?: string;
  /** True for the project's own manifests, false for dependencies'. */
  isLocal: boolean;
}

export interface Discovery {
  /** Manifest URIs, without duplicates, in discovery order. */
  manifests: string[];
  /** Every place each manifest was found from, keyed by manifest URI. */
  sources: Map<string, ManifestSource[]>;
  /** The other paths a dependency's manifest is linked at, as pnpm does, keyed by manifest URI. */
  links: Map<string, string[]>;
  /** Manifests that were found but left out by `DiscoverOptions.exclude`. */
  excluded: string[];
  /** Folders whose `package.json` declares dependencies but that have no `node_modules`. */
  uninstalledFolders: string[];
}

export interface DiscoverOptions {
  logger?: Logger;
  signal?: CancellationSignal;
  /**
   * Fetch the manifests of dependencies that aren't installed from the registry CDN, at the
   * version in `package-lock.json` or the declared range. Needs a host that reads `https:` URIs,
   * such as one wrapped with `withRegistry`.
   */
  registry?: boolean;
  /** Manifests to leave out, each by URI, path relative to the project folder, or package name. */
  exclude?: readonly string[];
}

interface PackageFile {
  name?: string;
  version?: string;
  private?: unknown;
  customElements?: unknown;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
}

/**
 * Finds the Custom Elements Manifests in each project folder and in its packages' dependencies.
 * Returns `undefined` when `signal` is aborted before discovery finishes.
 */
export async function discoverManifests(
  host: Host,
  folders: readonly string[],
  options?: DiscoverOptions,
): Promise<Discovery | undefined> {
  const { logger, signal } = options ?? {};
  const sources = new Map<string, ManifestSource[]>();
  const add = (source: ManifestSource) => addSource(sources, source);
  // pnpm links each package's node_modules/<dep> to one store folder, so the same installed
  // package turns up at several paths. Its name, version and manifest path identify it.
  const canonical = new Map<string, DependencySource>();
  const links = new Map<string, string[]>();
  const uninstalledFolders: string[] = [];

  // A workspace links its own packages into node_modules too, and those are found by comparing them.
  const roots = folders.map(f => (f.endsWith('/') ? f : `${f}/`));
  const packages = new Map<string, ProjectPackage[]>();
  const locals = new Map<string, DependencySource[]>();
  const notOnRegistry = new Set<string>();
  for (const folder of roots) {
    const inFolder: ProjectPackage[] = [];
    packages.set(folder, inFolder);
    for (const packageJson of await host.findFiles(folder, 'package.json')) {
      if (signal?.aborted) return undefined;

      const packageData = await readPackage(host, packageJson, logger);
      if (packageData == null) continue;

      const manifest = await findPackageManifest(host, packageJson, packageData, logger);
      inFolder.push({ packageJson, packageData, manifest });

      const { name, version } = packageData;
      if (name == null) continue;
      if (manifest != null || packageData.private === true) notOnRegistry.add(name);
      if (manifest == null) continue;

      const identity = identify(name, version, packageJson, manifest);
      locals.set(identity, [...(locals.get(identity) ?? []), { uri: manifest, packageJson, packageName: name }]);
    }
  }

  /** The project's own package that a dependency is a link to, rather than a published copy of. */
  const findLinked = async (identity: string, uri: string) => {
    for (const local of locals.get(identity) ?? []) {
      if (local.uri === uri || (await haveSameText(host, local.uri, uri))) return local;
    }
    return undefined;
  };

  for (const folder of roots) {
    const locked = options?.registry ? await lockedVersions(host, folder) : undefined;
    for (const { packageJson, packageData, manifest } of packages.get(folder) ?? []) {
      if (signal?.aborted) return undefined;

      if (manifest != null) {
        add({ uri: manifest, folder, packageJson, packageName: packageData.name, isLocal: true });
      }

      const declared = { ...packageData.devDependencies, ...packageData.dependencies };
      const found = await mapWithConcurrency(Object.keys(declared), packageReadConcurrency, async name => {
        if (signal?.aborted) return undefined;
        const installed = await findDependencyManifest(host, packageJson, name, folder, logger);
        if (installed !== null || locked == null || notOnRegistry.has(name)) return installed ?? undefined;
        return findRegistryManifest(host, name, locked.get(name) ?? declared[name], logger);
      });
      for (const dependency of found) {
        if (dependency == null) continue;

        const { identity, hasVersion, ...source } = dependency;
        const first = (await findLinked(identity, source.uri)) ?? (hasVersion ? canonical.get(identity) : undefined);
        if (first == null && hasVersion) canonical.set(identity, source);
        if (first != null && first.uri !== source.uri) {
          links.set(first.uri, [...new Set([...(links.get(first.uri) ?? []), source.uri])]);
        }
        add({ ...(first ?? source), folder, isLocal: false });
      }
    }
    if (signal?.aborted) return undefined;

    for (const uri of await host.findFiles(folder, 'custom-elements.json')) {
      if (!sources.get(uri)?.some(s => s.folder === folder)) add({ uri, folder, isLocal: true });
    }

    if (await declaresUninstalledDependencies(host, folder, logger)) {
      uninstalledFolders.push(folder);
    }
  }

  if (signal?.aborted) return undefined;

  const excluded = [...findExcluded({ sources, links }, options?.exclude ?? [])];
  for (const uri of excluded) sources.delete(uri);
  return { manifests: [...sources.keys()], sources, links, excluded, uninstalledFolders };
}

function addSource(sources: Map<string, ManifestSource[]>, source: ManifestSource): void {
  const existing = sources.get(source.uri);
  if (existing == null) {
    sources.set(source.uri, [source]);
    return;
  }

  const duplicate = existing.some(
    s =>
      s.folder === source.folder &&
      s.isLocal === source.isLocal &&
      s.packageJson === source.packageJson &&
      s.packageName === source.packageName,
  );
  if (!duplicate) existing.push(source);
}

interface ProjectPackage {
  packageJson: string;
  packageData: PackageFile;
  manifest: string | undefined;
}

interface DependencySource {
  uri: string;
  packageJson: string;
  packageName: string;
}

interface FoundDependency extends DependencySource {
  /** The package's name, version and manifest path, which identify one install wherever it's linked. */
  identity: string;
  /** Without a version, the identity can't tell two installs apart. */
  hasVersion: boolean;
}

/**
 * Resolves a dependency the way Node does, from the package's own `node_modules` up through each
 * parent folder's, so hoisted installs are found. The search stops at the project folder.
 * Returns `undefined` when the dependency is installed without a manifest, and `null` when it
 * isn't installed.
 */
async function findDependencyManifest(
  host: Host,
  fromPackageJson: string,
  name: string,
  folder: string,
  logger: Logger | undefined,
): Promise<FoundDependency | undefined | null> {
  let dir = new URL('./', fromPackageJson).href;
  while (dir.startsWith(folder)) {
    const packageJson = new URL(`node_modules/${name}/package.json`, dir).href;
    const packageData = await readPackage(host, packageJson, logger);
    if (packageData != null) {
      const uri = await findPackageManifest(host, packageJson, packageData, logger);
      if (uri == null) return undefined;

      const packageName = packageData.name ?? name;
      return describeDependency(packageName, packageData, packageJson, uri);
    }

    const parent = new URL('../', dir).href;
    if (parent === dir) break;
    dir = parent;
  }

  if (logger?.debug) logger.debug(`Dependency ${name} is not installed for ${fromPackageJson}`);
  return null;
}

/** The manifest of a dependency that isn't installed, from the registry CDN at the exact version found. */
async function findRegistryManifest(
  host: Host,
  name: string,
  version: string,
  logger: Logger | undefined,
): Promise<FoundDependency | undefined> {
  const url = registryPackageJson(name, version);
  if (url == null) return undefined;

  const packageData = await readPackage(host, url, logger);
  if (typeof packageData?.customElements !== 'string' || typeof packageData.version !== 'string') return undefined;

  const pinned = `${registryUrl}${name}@${packageData.version}/package.json`;
  const uri = resolveInPackage(pinned, packageData.customElements);
  if (uri == null || (await host.stat(uri)) == null) return undefined;
  const packageName = packageData.name ?? name;
  return describeDependency(packageName, packageData, pinned, uri);
}

function describeDependency(
  packageName: string,
  { version }: PackageFile,
  packageJson: string,
  uri: string,
): FoundDependency {
  const identity = identify(packageName, version, packageJson, uri);
  return { uri, packageJson, packageName, identity, hasVersion: typeof version === 'string' };
}

async function haveSameText(host: Host, a: string, b: string): Promise<boolean> {
  try {
    const [first, second] = await Promise.all([host.readText(a), host.readText(b)]);
    return first != null && first === second;
  } catch {
    return false;
  }
}

function identify(name: string, version: unknown, packageJson: string, manifest: string): string {
  return `${name}@${typeof version === 'string' ? version : ''}/${manifest.slice(new URL('./', packageJson).href.length)}`;
}

/** Exact versions from the folder's `package-lock.json`, keyed by package name. */
async function lockedVersions(host: Host, folder: string): Promise<Map<string, string>> {
  const versions = new Map<string, string>();
  try {
    const text = await host.readText(new URL('package-lock.json', folder).href);
    const lock = text != null ? (JSON.parse(text) as { packages?: Record<string, { version?: string }> }) : undefined;
    for (const [path, entry] of Object.entries(lock?.packages ?? {})) {
      const name = path.startsWith('node_modules/') ? path.slice('node_modules/'.length) : undefined;
      if (name != null && !name.includes('/node_modules/') && typeof entry.version === 'string') {
        versions.set(name, entry.version);
      }
    }
  } catch {
    // An unreadable lockfile falls back to the declared ranges.
  }
  return versions;
}

/**
 * The manifest a package points to with its `customElements` field. When the field is missing
 * or names a file that doesn't exist, looks in the places manifests are usually published.
 */
async function findPackageManifest(
  host: Host,
  packageJson: string,
  packageData: PackageFile,
  logger: Logger | undefined,
): Promise<string | undefined> {
  const candidates = typeof packageData.customElements === 'string' ? [packageData.customElements] : [];
  candidates.push(...fallbackManifestPaths);

  for (const candidate of new Set(candidates)) {
    const uri = resolveInPackage(packageJson, candidate);
    if (uri == null) {
      logger?.warn(`Ignoring customElements in ${packageJson}: ${candidate} isn't a path in the package`);
      continue;
    }
    try {
      if ((await host.stat(uri)) != null) return uri;
    } catch (error) {
      logger?.warn(`Unable to read ${uri}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return undefined;
}

async function declaresUninstalledDependencies(
  host: Host,
  folder: string,
  logger: Logger | undefined,
): Promise<boolean> {
  const packageData = await readPackage(host, new URL('package.json', folder).href, logger);
  if (packageData == null) return false;

  const declaresDependencies =
    Object.keys(packageData.dependencies ?? {}).length > 0 || Object.keys(packageData.devDependencies ?? {}).length > 0;
  return declaresDependencies && (await host.stat(new URL('node_modules/', folder).href)) == null;
}

async function readPackage(host: Host, uri: string, logger: Logger | undefined): Promise<PackageFile | undefined> {
  try {
    const text = await host.readText(uri);
    return text != null ? (JSON.parse(text) as PackageFile) : undefined;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger?.warn(`Unable to load package at ${uri}: ${message}`);
    return undefined;
  }
}

/**
 * Maps over `items` with at most `limit` calls to `fn` in flight at once, returning results in
 * the original order. Keeps file system fan-out bounded when a package declares many dependencies.
 */
async function mapWithConcurrency<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  if (items.length === 0) return [];

  const results: R[] = new Array<R>(items.length);
  let next = 0;

  const workerCount = Math.min(limit, items.length);
  const workers = Array.from({ length: workerCount }, async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await fn(items[index]);
    }
  });

  await Promise.all(workers);
  return results;
}
