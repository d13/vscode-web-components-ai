import { excludedPackages, findExcluded } from './exclude.js';
import type { CancellationSignal, Host, Logger } from './host.js';
import { resolveInPackage } from './host.js';
import { registryPackageJson, registryUrl } from './registry.js';
import { exists, findInstallFolders } from './repository.js';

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
  /** Folders with no `node_modules` whose `package.json` declares dependencies that aren't all installed above, optional ones aside. */
  uninstalledFolders: string[];
  /**
   * For each project folder, where its dependencies can be installed: the folder itself and those
   * above it, nearest first, up to the top of its repository.
   */
  installFolders: Map<string, string[]>;
  /** Whether dependencies weren't looked up because a `package-lock.json` doesn't show they're public. */
  hasUnconfirmed: boolean;
}

export interface DiscoverOptions {
  logger?: Logger;
  signal?: CancellationSignal;
  /**
   * Fetch the manifests of dependencies that aren't installed from the registry CDN, at the
   * version in `package-lock.json` or the declared range. Packages that `exclude` names, or that
   * a `package-lock.json` doesn't show are from npm's public registry, aren't asked for, so their
   * names stay private. Needs a host that reads `https:` URIs, such as one wrapped with
   * `withRegistry`.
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
  optionalDependencies?: Record<string, string>;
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
  const installFolders = new Map<string, string[]>();
  let hasUnconfirmed = false;

  // A workspace links its own packages into node_modules too, and those are found by comparing them.
  const roots = folders.map(f => (f.endsWith('/') ? f : `${f}/`));
  const packages = new Map<string, ProjectPackage[]>();
  const locals = new Map<string, DependencySource[]>();
  const ownNames = new Set<string>();
  const notOnRegistry = new Set<string>();
  for (const folder of roots) {
    const inFolder: ProjectPackage[] = [];
    packages.set(folder, inFolder);
    for (const packageJson of await host.findFiles(folder, 'package.json')) {
      if (signal?.aborted) return undefined;

      const projectPackage = await readProjectPackage(host, packageJson, logger);
      if (projectPackage == null) continue;
      inFolder.push(projectPackage);

      const { packageData, manifest } = projectPackage;
      const { name, version } = packageData;
      if (name == null) continue;
      ownNames.add(name);
      if (isNotOnRegistry(projectPackage)) notOnRegistry.add(name);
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
    const inRepository = await findInstallFolders(host, folder);
    installFolders.set(folder, inRepository);
    const top = inRepository[inRepository.length - 1];
    const lockfiles = options?.registry ? await readLockfiles(host, inRepository, logger) : undefined;
    const notLookedUp = excludedPackages(options?.exclude ?? [], top);
    let siblings: Promise<Set<string>> | undefined;
    for (const { packageJson, packageData, manifest } of packages.get(folder) ?? []) {
      if (signal?.aborted) return undefined;

      if (manifest != null) {
        add({ uri: manifest, folder, packageJson, packageName: packageData.name, isLocal: true });
      }

      const declared = { ...packageData.devDependencies, ...packageData.dependencies };
      const found = await mapWithConcurrency(Object.keys(declared), packageReadConcurrency, async name => {
        if (signal?.aborted) return undefined;
        const installed = await findDependencyManifest(host, packageJson, name, top, logger);
        if (installed !== null || lockfiles == null) return installed ?? undefined;

        if (notOnRegistry.has(name) || notLookedUp.has(name)) return undefined;

        const lockfile = lockfiles.find(l => packageJson.startsWith(l.folder));
        if (lockfile != null && !lockfile.isPublic(name)) {
          if (!ownNames.has(name)) hasUnconfirmed = true;
          return undefined;
        }
        if (lockfile == null && top !== folder) {
          siblings ??= findNamesNotOnRegistry(host, top, logger);
          if ((await siblings).has(name)) return undefined;
        }
        return findRegistryManifest(host, name, lockfile?.versionFor(name, packageJson) ?? declared[name], logger);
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

    if (await declaresUninstalledDependencies(host, inRepository, logger)) {
      uninstalledFolders.push(folder);
    }
  }

  if (signal?.aborted) return undefined;

  const excluded = [...findExcluded({ sources, links }, options?.exclude ?? [])];
  for (const uri of excluded) sources.delete(uri);
  const manifests = [...sources.keys()];
  return { manifests, sources, links, excluded, uninstalledFolders, installFolders, hasUnconfirmed };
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

async function readProjectPackage(
  host: Host,
  packageJson: string,
  logger: Logger | undefined,
): Promise<ProjectPackage | undefined> {
  const packageData = await readPackage(host, packageJson, logger);
  if (packageData == null) return undefined;
  return { packageJson, packageData, manifest: await findPackageManifest(host, packageJson, packageData, logger) };
}

/** Whether a dependency on the project's own package is never looked up, so its name stays private. Its manifest may not be built yet. */
function isNotOnRegistry({ packageData, manifest }: ProjectPackage): boolean {
  return manifest != null || packageData.customElements != null || packageData.private === true;
}

/** The repository's own packages that are never looked up, for a folder that's only one of them. */
async function findNamesNotOnRegistry(host: Host, top: string, logger: Logger | undefined): Promise<Set<string>> {
  const files = await host.findFiles(top, 'package.json');
  const packages = await mapWithConcurrency(files, packageReadConcurrency, uri =>
    readProjectPackage(host, uri, logger),
  );
  return new Set(packages.flatMap(p => (p != null && isNotOnRegistry(p) ? (p.packageData.name ?? []) : [])));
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
 * parent folder's, so hoisted installs are found. The search stops at `top`.
 * Returns `undefined` when the dependency is installed without a manifest, and `null` when it
 * isn't installed.
 */
export async function findDependencyManifest(
  host: Host,
  fromPackageJson: string,
  name: string,
  top: string,
  logger?: Logger,
): Promise<FoundDependency | undefined | null> {
  let dir = new URL('./', fromPackageJson).href;
  while (dir.startsWith(top)) {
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

interface Lockfile {
  /** The folder it's in, whose packages it locks. */
  folder: string;
  /** The exact version a package in the project gets, or `undefined` when the file doesn't lock that package's dependencies. */
  versionFor(name: string, packageJson: string): string | undefined;
  /** Whether it has the package from npm's public registry, and from nowhere else. */
  isPublic(name: string): boolean;
}

interface LockedPackage {
  version?: string;
  resolved?: string;
  /** What version 1 lockfiles nest inside each package. */
  dependencies?: Record<string, LockedPackage>;
}

/**
 * Every `package-lock.json` in the first folder and right in those above it, deepest first, so the
 * first above a package is its own. npm reads an `npm-shrinkwrap.json` beside one instead.
 */
async function readLockfiles(
  host: Host,
  installFolders: readonly string[],
  logger: Logger | undefined,
): Promise<Lockfile[]> {
  // A search can leave out files, as VS Code's does for `files.exclude`, so the folder's own is always read.
  const uris = new Set([
    ...installFolders.flatMap(folder =>
      ['npm-shrinkwrap.json', 'package-lock.json'].map(file => new URL(file, folder).href),
    ),
    ...(await host.findFiles(installFolders[0], 'package-lock.json')),
  ]);
  const lockfiles = await Promise.all([...uris].map(uri => readLockfile(host, uri, logger)));
  return lockfiles.filter(l => l != null).sort((a, b) => b.folder.length - a.folder.length);
}

/** Returns `undefined` when there's no such file. One that can't be read shows no package is public. */
async function readLockfile(host: Host, uri: string, logger: Logger | undefined): Promise<Lockfile | undefined> {
  const folder = new URL('./', uri).href;
  /** The project's packages that it locks, and the versions installed, by path from its folder. */
  const packages = new Set(['']);
  const versions = new Map<string, string>();
  const fromNpm = new Set<string>();
  const fromElsewhere = new Set<string>();

  const add = (name: string, { version, resolved }: LockedPackage, path: string) => {
    if (typeof version === 'string') versions.set(path, version);
    // Version 1 lockfiles give a git or file dependency's address as its version.
    const from = resolved ?? (version?.includes(':') ? version : undefined);
    // An alias has another package's address.
    if (from != null) (from.startsWith(`https://registry.npmjs.org/${name}/-/`) ? fromNpm : fromElsewhere).add(name);
  };
  const addNested = (dependencies: Record<string, LockedPackage> | undefined, parent: string) => {
    for (const [name, entry] of Object.entries(dependencies ?? {})) {
      const path = `${parent}node_modules/${name}`;
      add(name, entry, path);
      const linked = /^file:(.+)/.exec(entry.version ?? '')?.[1];
      if (linked != null) packages.add(linked);
      addNested(entry.dependencies, `${linked ?? path}/`);
    }
  };

  try {
    const text = await host.readText(uri);
    if (text == null) return undefined;

    const lock = JSON.parse(text) as LockedPackage & { packages?: Record<string, LockedPackage> };
    for (const [path, entry] of Object.entries(lock.packages ?? {})) {
      const name = path.split('node_modules/').pop();
      if (name && name !== path) add(name, entry, path);
      else packages.add(path);
    }
    if (lock.packages == null) addNested(lock.dependencies, '');
  } catch (error) {
    fromNpm.clear();
    const message = error instanceof Error ? error.message : String(error);
    logger?.warn(`Unable to read ${uri}, so its packages aren't looked up on jsDelivr: ${message}`);
  }
  return {
    folder,
    versionFor(name, packageJson) {
      let path = decodeURIComponent(new URL('./', packageJson).href.slice(folder.length));
      if (!packages.has(path.slice(0, -1))) return undefined;

      while (path !== '' && !versions.has(`${path}node_modules/${name}`)) path = path.replace(/[^/]*\/$/, '');
      return versions.get(`${path}node_modules/${name}`);
    },
    isPublic: name => fromNpm.has(name) && !fromElsewhere.has(name),
  };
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
  [folder, ...above]: readonly string[],
  logger: Logger | undefined,
): Promise<boolean> {
  const packageData = await readPackage(host, new URL('package.json', folder).href, logger);
  if (packageData == null) return false;

  const { dependencies, devDependencies, optionalDependencies } = packageData;
  // An install can leave out optional ones, such as those for another platform.
  const names = Object.keys({ ...devDependencies, ...dependencies }).filter(
    name => !Object.hasOwn(optionalDependencies ?? {}, name),
  );
  if (names.length === 0 || (await host.stat(new URL('node_modules/', folder).href)) != null) return false;

  const areInstalled = await mapWithConcurrency(names, packageReadConcurrency, async name => {
    for (const parent of above) {
      if (await exists(host, new URL(`node_modules/${name}/package.json`, parent).href)) return true;
    }
    return false;
  });
  return areInstalled.includes(false);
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
