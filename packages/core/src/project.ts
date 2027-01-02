import type { Component } from '@wc-toolkit/cem-utilities';
import { getComponentPublicMethods, getComponentPublicProperties } from '@wc-toolkit/cem-utilities';
import type { DiscoverOptions, Discovery } from './discovery.js';
import { discoverManifests, findDependencyManifest } from './discovery.js';
import type { Host, Logger } from './host.js';
import { resolveInPackage } from './host.js';
import type { ClassReference, Parent } from './inheritance.js';
import { parseReference, withInherited } from './inheritance.js';
import { ManifestReader } from './reader.js';
import { registryUrl } from './registry.js';
import { pathFrom } from './repository.js';
import { builtFirst, exportedSubpath, modulePathCandidates } from './setup.js';
import { scoreOtherNames } from './synonyms.js';
import type { Usage } from './usage.js';
import { findLibraryGuidance, findUsages } from './usage.js';

const summaryDescriptionLength = 200;

export interface Library {
  /** The package name, or the manifest's path in the project when no package points to it. */
  name: string;
  manifest: string;
  isLocal: boolean;
  componentCount: number;
}

export interface ComponentSummary {
  tagName: string;
  name: string;
  description?: string;
  library: string;
}

export const componentSections = [
  'attributes',
  'properties',
  'methods',
  'events',
  'slots',
  'cssProperties',
  'cssParts',
  'cssStates',
] as const;
export type ComponentSection = (typeof componentSections)[number];

export interface ApiEntry {
  name: string;
  type?: string;
  description?: string;
  default?: string;
}

export interface ComponentSetup {
  tagName: string;
  library: string;
  /** The installed version of the library. */
  version?: string;
  /** The statement that loads and registers the element, when it can be worked out. */
  import?: string;
  /** The file that defines the element: in its package, or in the project for its own components. */
  module?: string;
  /** What stands in the way of a reliable import, for the agent to act on. */
  warnings: string[];
}

export interface ComponentUsage {
  tagName: string;
  library: string;
  /** The component's documentation page, when the manifest links one. */
  documentation?: string;
  /** Other components it renders or expects, from the manifest's `dependencies`. */
  uses?: string[];
  /** HTML examples from the library's own reference for the component. */
  examples: string[];
  /** That reference and the library's other guides for agents, as paths in the project. */
  reference?: string;
  guides: string[];
  /** Why examples and guides are missing, when the library was read from the registry. */
  note?: string;
  /** Where the project already uses the component. */
  projectUsages: { total: number; usages: Usage[] };
}

export type ComponentDescription = ComponentSummary & {
  modulePath?: string;
  /** Why the lists may leave something out. */
  note?: string;
} & Partial<Record<ComponentSection, ApiEntry[]>>;

interface PackageData {
  name?: string;
  version?: unknown;
  exports?: unknown;
  dependencies?: object;
  devDependencies?: object;
  peerDependencies?: object;
  optionalDependencies?: object;
}

/** Where a class was found, for finding the parents it names. */
interface ClassLocation {
  reader: ManifestReader;
  packageName?: string;
  /** Its package's `package.json`, or the manifest when no package points to it. */
  packageJson: string;
  /** The project folder it was found from. */
  folder: string;
  isLocal: boolean;
}

/** The components a project can use: its own manifests and its dependencies'. */
export class Project {
  /** Readers for packages that only a component's parents are in, by manifest URI. */
  private readonly _parentReaders = new Map<string, ManifestReader>();

  private constructor(
    private readonly _host: Host,
    private readonly _folders: string[],
    readonly discovery: Discovery,
    private readonly _readers: ManifestReader[],
    private readonly _libraryNames: Map<string, string>,
    private readonly _excludedReaders: ManifestReader[],
  ) {}

  /** Returns `undefined` when `options.signal` is aborted first. */
  static async open(host: Host, folders: readonly string[], options?: DiscoverOptions): Promise<Project | undefined> {
    const discovery = await discoverManifests(host, folders, options);
    if (discovery == null) return undefined;

    return Project.fromDiscovery(host, folders, discovery, options?.logger);
  }

  /** A project over manifests already discovered, for hosts that run discovery themselves. */
  static fromDiscovery(host: Host, folders: readonly string[], discovery: Discovery, logger?: Logger): Project {
    const readers = discovery.manifests.map(uri => new ManifestReader(host, uri, logger));
    const names = new Map(discovery.manifests.map(uri => [uri, libraryName(discovery, uri)]));
    const normalized = folders.map(f => (f.endsWith('/') ? f : `${f}/`));
    const excludedReaders = discovery.excluded.map(uri => new ManifestReader(host, uri, logger));
    return new Project(host, normalized, discovery, readers, names, excludedReaders);
  }

  /** Whether the component with this tag name comes only from excluded manifests. */
  async isExcluded(tagName: string): Promise<boolean> {
    const has = async (readers: ManifestReader[]) => {
      for (const reader of readers) {
        if ((await reader.getComponentByTagName(tagName)) != null) return true;
      }
      return false;
    };
    return (await has(this._excludedReaders)) && !(await has(this._readers));
  }

  async libraries(): Promise<Library[]> {
    return Promise.all(
      this._readers.map(async reader => ({
        name: this.libraryOf(reader),
        manifest: reader.uri,
        isLocal: this.discovery.sources.get(reader.uri)?.some(s => s.isLocal) ?? false,
        componentCount: (await reader.getAllComponents()).length,
      })),
    );
  }

  /** Why a library's manifest can't be read, when that's why it has no components. */
  async manifestError(manifest: string): Promise<string | undefined> {
    return this._readers.find(r => r.uri === manifest)?.getError();
  }

  /**
   * Components matching any word of `query`, or another common name for it, in their tag name,
   * class name or description. Those matching every word, at least one of them in the tag name,
   * come first, then the best matches. An empty query lists every component.
   */
  async findComponents(query: string, limit = 10): Promise<{ total: number; components: ComponentSummary[] }> {
    const found = await this.search(query);
    return { total: found.length, components: found.slice(0, limit).map(({ manifest: _, ...summary }) => summary) };
  }

  /** Every component `findComponents` matches, in its order, with the manifest it's from. */
  async search(query: string): Promise<(ComponentSummary & { manifest: string })[]> {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    const scored: { score: number; matchesAll: boolean; summary: ComponentSummary & { manifest: string } }[] = [];

    for (const reader of this._readers) {
      for (const component of await reader.getAllComponents()) {
        if (!component.tagName) continue;

        const scores = scoreWords(component, words);
        const tag = component.tagName.toLowerCase();
        const matchesAll = scores.every(s => s > 0) && words.some(word => tag.includes(word));
        const score = scores.reduce((total, s) => total + s, 0);
        if (words.length === 0 || score > 0) {
          const summary = { ...summarize(component, this.libraryOf(reader)), manifest: reader.uri };
          scored.push({ score, matchesAll, summary });
        }
      }
    }

    scored.sort(
      (a, b) =>
        Number(b.matchesAll) - Number(a.matchesAll) ||
        b.score - a.score ||
        a.summary.tagName.localeCompare(b.summary.tagName),
    );
    return scored.map(s => s.summary);
  }

  /** The components in one library's manifest, by tag name. */
  async componentsOf(manifest: string): Promise<ComponentSummary[]> {
    const reader = this._readers.find(r => r.uri === manifest);
    if (reader == null) return [];

    return (await reader.getAllComponents())
      .filter(component => component.tagName)
      .map(component => summarize(component, this.libraryOf(reader)))
      .sort((a, b) => a.tagName.localeCompare(b.tagName));
  }

  /** The component's documentation page, when its manifest links one. With `manifest`, looks only there. */
  async documentation(tagName: string, manifest?: string): Promise<string | undefined> {
    for (const reader of this.readersFor(manifest)) {
      const component = await reader.getComponentByTagName(tagName);
      if (component != null) return typeof component.documentation === 'string' ? component.documentation : undefined;
    }
    return undefined;
  }

  /**
   * The component with this tag name and what it inherits, with only the requested sections (all by
   * default). With `manifest`, looks only there.
   */
  async getComponent(
    tagName: string,
    sections: readonly ComponentSection[] = componentSections,
    manifest?: string,
  ): Promise<ComponentDescription | undefined> {
    for (const reader of this.readersFor(manifest)) {
      const declared = await reader.getComponentByTagName(tagName);
      if (declared == null) continue;

      const { component, note } = await this.inherit(declared, reader);
      const description: ComponentDescription = {
        tagName,
        name: component.name,
        description: component.description || component.summary || undefined,
        library: this.libraryOf(reader),
        modulePath: component.modulePath,
      };
      if (note != null) description.note = note;
      for (const section of sections) {
        const entries = describeSection(component, section);
        if (entries.length > 0) description[section] = entries;
      }
      return description;
    }
    return undefined;
  }

  /** How to load the component with this tag name, checked against the installed package. With `manifest`, looks only there. */
  async getSetup(tagName: string, manifest?: string): Promise<ComponentSetup | undefined> {
    for (const reader of this.readersFor(manifest)) {
      const component = await reader.getComponentByTagName(tagName);
      if (component == null) continue;

      const setup: ComponentSetup = { tagName, library: this.libraryOf(reader), warnings: [] };
      const declared = component.definitionPath ?? component.modulePath;
      if (!declared) {
        setup.warnings.push("The library's manifest gives no module path for this component.");
        return setup;
      }

      const sources = this.discovery.sources.get(reader.uri) ?? [];
      const dependency = sources.find(s => !s.isLocal && s.packageJson != null);
      const dependencyJson = dependency?.packageJson;
      const local = sources.find(s => s.isLocal);
      const packageJson = dependencyJson ?? local?.packageJson;
      const base = packageJson != null ? new URL('./', packageJson).href : new URL('./', reader.uri).href;

      if (dependencyJson == null) {
        const file = await this.findModule(base, modulePathCandidates(declared));
        if (file != null && local != null)
          setup.module = decodeURIComponent(new URL(file, base).href.slice(local.folder.length));
        else setup.warnings.push(`The module ${declared} named in the manifest doesn't exist.`);
        setup.warnings.push(
          "This is one of the project's own components: import it the way the project imports its other modules.",
        );
        return setup;
      }

      const packageData = await this.readPackage(dependencyJson);
      const name = packageData?.name ?? dependency?.packageName ?? setup.library;
      if (typeof packageData?.version === 'string') setup.version = packageData.version;
      if (dependencyJson.startsWith(registryUrl)) {
        setup.warnings.push(
          `${name} wasn't found in this project's \`node_modules\`. If it isn't installed, install it first, or this import won't resolve.`,
        );
      }

      const exportsField = packageData?.exports;
      const candidates = builtFirst(modulePathCandidates(declared));
      const isExported = (path: string) => exportedSubpath(exportsField, path) != null;
      const file =
        (await this.findModule(base, candidates.filter(isExported))) ?? (await this.findModule(base, candidates));
      if (file == null) {
        setup.warnings.push(
          `The manifest names ${declared}, which isn't in the installed ${name}, so the import can't be worked out. Check the library's documentation.`,
        );
        return setup;
      }

      setup.module = file;
      const subpath = exportedSubpath(exportsField, file);
      if (subpath == null) {
        setup.warnings.push(`${name} doesn't export ${file}. Check the library's documentation for the import path.`);
        return setup;
      }

      setup.import = `import '${subpath === '.' ? name : `${name}/${subpath.slice(2)}`}';`;
      return setup;
    }
    return undefined;
  }

  /** Where the project's own files use `tagName`, outside dependencies and build output. */
  async findUsages(tagName: string, limit = 20): Promise<{ total: number; usages: Usage[] }> {
    let total = 0;
    const usages: Usage[] = [];
    for (const folder of this._folders) {
      const found = await findUsages(this._host, folder, tagName, limit - usages.length);
      total += found.total;
      usages.push(...found.usages);
    }
    return { total, usages };
  }

  /** How the component is meant to be used: the library's examples and guides, and the project's own usages. */
  async getUsage(tagName: string): Promise<ComponentUsage | undefined> {
    for (const reader of this._readers) {
      const component = await reader.getComponentByTagName(tagName);
      if (component == null) continue;

      const usage: ComponentUsage = {
        tagName,
        library: this.libraryOf(reader),
        examples: [],
        guides: [],
        projectUsages: await this.findUsages(tagName, 5),
      };
      if (typeof component.documentation === 'string') usage.documentation = component.documentation;
      if (Array.isArray(component.dependencies) && component.dependencies.length > 0) {
        usage.uses = component.dependencies.filter((d): d is string => typeof d === 'string');
      }

      const dependency = this.discovery.sources.get(reader.uri)?.find(s => !s.isLocal && s.packageJson != null);
      if (dependency?.packageJson != null) {
        const packageDir = new URL('./', dependency.packageJson).href;
        // A library read from the registry isn't in the project, so its files keep their full address.
        const inProject = (path: string) => {
          const { href } = new URL(path, packageDir);
          return href.startsWith(registryUrl) ? href : decodeURIComponent(pathFrom(dependency.folder, href));
        };
        const guidance = await findLibraryGuidance(this._host, packageDir, tagName);
        usage.examples = guidance.examples;
        usage.guides = guidance.guides.map(inProject);
        if (guidance.reference != null) usage.reference = inProject(guidance.reference);
        if (dependency.packageJson.startsWith(registryUrl)) {
          usage.note = `${usage.library} wasn't found in this project's \`node_modules\`, so its examples and some of its guides are missing. If it isn't installed, install it to see them.`;
        }
      }
      return usage;
    }
    return undefined;
  }

  private async inherit(
    component: Component,
    reader: ManifestReader,
  ): Promise<{ component: Component; note?: string }> {
    const inherited = await withInherited(component, this.locate(reader), (reference, from) =>
      this.findParent(reference, from),
    );
    if (inherited.missing == null) return { component: inherited.component };

    const { reference, from } = inherited.missing;
    const { packageName } = parseReference(reference);
    // A base class left out of its own package's manifest is the library's plumbing.
    if (packageName == null || packageName === from.packageName) return { component: inherited.component };

    // Another library's own dependencies aren't the project's to install. A name the project doesn't
    // declare may be a path alias, and someone else's package on npm.
    const canInstall =
      from.isLocal &&
      (await this.isDeclared(packageName, from)) &&
      (await this.findPackage(packageName, from)) === null;
    const reason = canInstall
      ? "which wasn't found in this project's `node_modules`. If it isn't installed, install it to see the rest."
      : "but what it adds couldn't be found.";
    return {
      component: inherited.component,
      note: `This list may be incomplete: the component inherits from ${reference.name} in ${packageName}, ${reason}`,
    };
  }

  private locate(reader: ManifestReader): ClassLocation {
    const sources = this.discovery.sources.get(reader.uri) ?? [];
    const source = sources.find(s => !s.isLocal && s.packageJson != null) ?? sources.find(s => s.isLocal);
    return {
      reader,
      packageName: source?.packageName,
      packageJson: source?.packageJson ?? reader.uri,
      folder: source?.folder ?? new URL('./', reader.uri).href,
      isLocal: source?.packageJson == null || source.isLocal,
    };
  }

  /**
   * The class a manifest names as a parent: in the same manifest, or in the package it's imported
   * from, even one that's excluded, since only its own components are left out. Looks up nothing
   * on the registry that discovery didn't.
   */
  private async findParent(
    reference: ClassReference,
    from: Parent<ClassLocation>,
  ): Promise<Parent<ClassLocation> | undefined> {
    const { packageName, path } = parseReference(reference);
    const find = async (location: ClassLocation) => {
      const declaration = await location.reader.findClass(reference.name ?? '', path, from.declaration);
      return declaration != null ? { declaration, location } : undefined;
    };
    if (packageName == null || packageName === from.location.packageName) return find(from.location);

    const location = await this.findPackage(packageName, from.location);
    if (location != null) return find(location);

    // Path aliases can look like packages, such as `@components/base.js`.
    const isAlias = location === null && !(await this.isDeclared(packageName, from.location));
    return isAlias ? find(from.location) : undefined;
  }

  /** Whether the class's own package, or the project folder's, depends on this one. */
  private async isDeclared(packageName: string, { packageJson, folder }: ClassLocation): Promise<boolean> {
    for (const uri of new Set([packageJson, new URL('package.json', folder).href])) {
      const { dependencies, devDependencies, peerDependencies, optionalDependencies } =
        (await this.readPackage(uri)) ?? {};
      const declared = { ...dependencies, ...devDependencies, ...peerDependencies, ...optionalDependencies };
      if (Object.hasOwn(declared, packageName)) return true;
    }
    return false;
  }

  /** Where an installed package is, or one that discovery found. `null` when there's neither, `undefined` when it has no manifest. */
  private async findPackage(packageName: string, from: ClassLocation): Promise<ClassLocation | undefined | null> {
    const installed = await this.findInstalled(packageName, from);
    if (installed !== null) return installed;

    const discovered = this._readers.map(r => this.locate(r)).filter(l => l.packageName === packageName);
    if (discovered.length === 0) return null;
    return discovered.length === 1 ? discovered[0] : undefined;
  }

  /** `undefined` when the package is installed without a manifest, and `null` when it isn't installed. */
  private async findInstalled(packageName: string, from: ClassLocation): Promise<ClassLocation | undefined | null> {
    const top = this.discovery.installFolders.get(from.folder)?.at(-1) ?? from.folder;
    const found = await findDependencyManifest(this._host, from.packageJson, packageName, top);
    if (found == null) return found;

    const { uri, packageJson } = found;
    let reader = this._readers.find(r => r.uri === uri) ?? this._parentReaders.get(uri);
    if (reader == null) {
      reader = new ManifestReader(this._host, uri);
      this._parentReaders.set(uri, reader);
    }
    return { reader, packageName: found.packageName, packageJson, folder: from.folder, isLocal: false };
  }

  private readersFor(manifest: string | undefined): ManifestReader[] {
    return manifest == null ? this._readers : this._readers.filter(r => r.uri === manifest);
  }

  private async findModule(base: string, candidates: string[]): Promise<string | undefined> {
    for (const candidate of candidates) {
      const uri = resolveInPackage(base, candidate);
      if (uri != null && (await this._host.stat(uri)) != null) return candidate;
    }
    return undefined;
  }

  private async readPackage(uri: string): Promise<PackageData | undefined> {
    try {
      const text = await this._host.readText(uri);
      return text != null ? (JSON.parse(text) as PackageData) : undefined;
    } catch {
      return undefined;
    }
  }

  private libraryOf(reader: ManifestReader): string {
    return this._libraryNames.get(reader.uri) ?? reader.uri;
  }
}

function libraryName(discovery: Discovery, uri: string): string {
  const sources = discovery.sources.get(uri) ?? [];
  const named = sources.find(s => s.packageName);
  if (named?.packageName) return named.packageName;

  const folder = sources[0]?.folder;
  return folder != null && uri.startsWith(folder) ? decodeURIComponent(uri.slice(folder.length)) : uri;
}

/** How well the component matches each word, or 0 where it doesn't. */
function scoreWords(component: Component, words: string[]): number[] {
  const tag = component.tagName?.toLowerCase() ?? '';
  const name = component.name.toLowerCase();
  const text = `${component.summary ?? ''} ${component.description ?? ''}`.toLowerCase();

  return words.map(word => {
    let score = 0;
    if (tag === word) score += 10;
    else if (tag.includes(word)) score += 4;
    if (name.includes(word)) score += 2;
    if (text.includes(word)) score += 1;
    return score + scoreOtherNames(word, tag, text);
  });
}

function summarize(component: Component, library: string): ComponentSummary {
  const text = (component.summary || component.description || '').trim();
  return {
    tagName: component.tagName ?? '',
    name: component.name,
    description: text ? truncate(text, summaryDescriptionLength) : undefined,
    library,
  };
}

function describeSection(component: Component, section: ComponentSection): ApiEntry[] {
  switch (section) {
    case 'attributes':
      return (component.attributes ?? []).map(a => entry(a.name, a.type?.text, a.description ?? a.summary, a.default));
    case 'properties':
      return getComponentPublicProperties(component).map(p =>
        entry(p.name, p.type?.text, p.description ?? p.summary, p.default),
      );
    case 'methods':
      return getComponentPublicMethods(component).map(m => entry(m.name, signature(m), m.description ?? m.summary));
    case 'events':
      return (component.events ?? []).map(e => entry(e.name, e.type?.text, e.description ?? e.summary));
    case 'slots':
      return (component.slots ?? []).map(s => entry(s.name || '(default)', undefined, s.description ?? s.summary));
    case 'cssProperties':
      return (component.cssProperties ?? []).map(c => entry(c.name, c.syntax, c.description ?? c.summary, c.default));
    case 'cssParts':
      return (component.cssParts ?? []).map(c => entry(c.name, undefined, c.description ?? c.summary));
    case 'cssStates':
      return (component.cssStates ?? []).map(c => entry(c.name, undefined, c.description ?? c.summary));
  }
}

/** Manifests give defaults, and sometimes types and descriptions, as values rather than text. */
function entry(name: string, type?: unknown, description?: unknown, defaultValue?: unknown): ApiEntry {
  const result: ApiEntry = { name };
  if (type) result.type = toText(type);
  if (description) result.description = toText(description);
  if (defaultValue != null && defaultValue !== '') result.default = toText(defaultValue);
  return result;
}

function toText(value: unknown): string {
  return typeof value === 'string' ? value : JSON.stringify(value);
}

function signature(method: ReturnType<typeof getComponentPublicMethods>[number]): string {
  const params = (method.parameters ?? []).map(p => (p.type?.text ? `${p.name}: ${p.type.text}` : p.name));
  const returns = method.return?.type?.text;
  return `(${params.join(', ')})${returns ? ` => ${returns}` : ''}`;
}

function truncate(text: string, length: number): string {
  return text.length <= length ? text : `${text.slice(0, length - 1).trimEnd()}…`;
}
