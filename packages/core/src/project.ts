import type { Component } from '@wc-toolkit/cem-utilities';
import { getComponentPublicMethods, getComponentPublicProperties } from '@wc-toolkit/cem-utilities';
import type { DiscoverOptions, Discovery } from './discovery.js';
import { discoverManifests } from './discovery.js';
import type { Host } from './host.js';
import { ManifestReader } from './reader.js';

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

export type ComponentDescription = ComponentSummary & {
  modulePath?: string;
} & Partial<Record<ComponentSection, ApiEntry[]>>;

/** The components a project can use: its own manifests and its dependencies'. */
export class Project {
  private constructor(
    readonly discovery: Discovery,
    private readonly _readers: ManifestReader[],
    private readonly _libraryNames: Map<string, string>,
  ) {}

  /** Returns `undefined` when `options.signal` is aborted first. */
  static async open(host: Host, folders: readonly string[], options?: DiscoverOptions): Promise<Project | undefined> {
    const discovery = await discoverManifests(host, folders, options);
    if (discovery == null) return undefined;

    const readers = discovery.manifests.map(uri => new ManifestReader(host, uri, options?.logger));
    const names = new Map(discovery.manifests.map(uri => [uri, libraryName(discovery, uri)]));
    return new Project(discovery, readers, names);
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

  /**
   * Components matching any word of `query` in their tag name, class name or description, best
   * matches first. An empty query lists every component.
   */
  async findComponents(query: string, limit = 10): Promise<{ total: number; components: ComponentSummary[] }> {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    const scored: { score: number; summary: ComponentSummary }[] = [];

    for (const reader of this._readers) {
      for (const component of await reader.getAllComponents()) {
        if (!component.tagName) continue;

        const score = words.length === 0 ? 1 : scoreComponent(component, words);
        if (score > 0) scored.push({ score, summary: summarize(component, this.libraryOf(reader)) });
      }
    }

    scored.sort((a, b) => b.score - a.score || a.summary.tagName.localeCompare(b.summary.tagName));
    return { total: scored.length, components: scored.slice(0, limit).map(s => s.summary) };
  }

  /** The component with this tag name, with only the requested sections (all by default). */
  async getComponent(
    tagName: string,
    sections: readonly ComponentSection[] = componentSections,
  ): Promise<ComponentDescription | undefined> {
    for (const reader of this._readers) {
      const component = await reader.getComponentByTagName(tagName);
      if (component == null) continue;

      const description: ComponentDescription = {
        tagName,
        name: component.name,
        description: component.description || component.summary || undefined,
        library: this.libraryOf(reader),
        modulePath: component.modulePath,
      };
      for (const section of sections) {
        const entries = describeSection(component, section);
        if (entries.length > 0) description[section] = entries;
      }
      return description;
    }
    return undefined;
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

function scoreComponent(component: Component, words: string[]): number {
  const tag = component.tagName?.toLowerCase() ?? '';
  const name = component.name.toLowerCase();
  const text = `${component.summary ?? ''} ${component.description ?? ''}`.toLowerCase();

  let score = 0;
  for (const word of words) {
    if (tag === word) score += 10;
    else if (tag.includes(word)) score += 4;
    if (name.includes(word)) score += 2;
    if (text.includes(word)) score += 1;
  }
  return score;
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

function entry(name: string, type?: string, description?: string, defaultValue?: string): ApiEntry {
  const result: ApiEntry = { name };
  if (type) result.type = type;
  if (description) result.description = description;
  if (defaultValue) result.default = defaultValue;
  return result;
}

function signature(method: ReturnType<typeof getComponentPublicMethods>[number]): string {
  const params = (method.parameters ?? []).map(p => (p.type?.text ? `${p.name}: ${p.type.text}` : p.name));
  const returns = method.return?.type?.text;
  return `(${params.join(', ')})${returns ? ` => ${returns}` : ''}`;
}

function truncate(text: string, length: number): string {
  return text.length <= length ? text : `${text.slice(0, length - 1).trimEnd()}…`;
}
