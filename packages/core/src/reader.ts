import type { Component } from '@wc-toolkit/cem-utilities';
import {
  getAllComponents,
  getComponentByClassName,
  getComponentByTagName,
  getComponentPublicMethods,
  getPropertyOnlyFields,
} from '@wc-toolkit/cem-utilities';
import type { Declaration, Package } from 'custom-elements-manifest';
import type { Host, Logger } from './host.js';
import { findDeclaration } from './inheritance.js';
import { normalizeManifest } from './normalize.js';

export type SearchMatching = 'strict' | 'all' | 'any';

/** Reads one manifest, re-reading it when its modification time changes. */
export class ManifestReader {
  private manifest: Package | undefined;
  private _lastModified: number | undefined;
  private _error: string | undefined;
  private _hasModules = false;
  private _cachedComponents: Component[] | undefined;
  private _cachedComponentsByTag = new Map<string, Component>();
  private _cachedComponentsByClass = new Map<string, Component>();
  private _searchCache = new Map<string, Component[]>();

  constructor(
    private readonly _host: Host,
    readonly uri: string,
    private readonly _logger?: Logger,
  ) {}

  /** Why the manifest can't be read, when it's there. */
  async getError(): Promise<string | undefined> {
    const isRead = await this.ensureManifest();
    return isRead && !this._hasModules
      ? "It has no list of modules, so it isn't a Custom Elements Manifest."
      : this._error;
  }

  private async ensureManifest(): Promise<boolean> {
    this._error = undefined;
    try {
      const stat = await this._host.stat(this.uri);
      if (stat == null) {
        this.manifest = undefined;
        this._lastModified = undefined;
        this.clearCaches();
        return false;
      }

      if (this.manifest !== undefined && this._lastModified === stat.mtime) return true;

      const text = await this._host.readText(this.uri);
      if (text == null) return false;

      const data: unknown = JSON.parse(text);
      this.manifest = normalizeManifest(data);
      this._hasModules = Array.isArray((data as { modules?: unknown } | null)?.modules);
      this._lastModified = stat.mtime;
      this.clearCaches();
      return true;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this._error = message;
      this._logger?.warn(`Unable to read manifest at ${this.uri}: ${message}`);
      return false;
    }
  }

  async getAllComponents(): Promise<Component[]> {
    if (!(await this.ensureManifest()) || this.manifest === undefined) return [];
    if (this._cachedComponents !== undefined) return this._cachedComponents;

    const components = getAllComponents(this.manifest);
    this._cachedComponents = components;
    for (const component of components) {
      if (component.tagName) this._cachedComponentsByTag.set(component.tagName, component);
      if (typeof component.className === 'string') this._cachedComponentsByClass.set(component.className, component);
    }
    return components;
  }

  async getComponentByTagName(tag: string): Promise<Component | undefined> {
    if (!(await this.ensureManifest()) || this.manifest === undefined) return undefined;
    if (this._cachedComponentsByTag.has(tag)) return this._cachedComponentsByTag.get(tag);

    const component = getComponentByTagName(this.manifest, tag);
    if (component !== undefined) this._cachedComponentsByTag.set(tag, component);
    return component;
  }

  async getComponentByClassName(className: string): Promise<Component | undefined> {
    if (!(await this.ensureManifest()) || this.manifest === undefined) return undefined;
    if (this._cachedComponentsByClass.has(className)) return this._cachedComponentsByClass.get(className);

    const component = getComponentByClassName(this.manifest, className);
    if (component !== undefined) this._cachedComponentsByClass.set(className, component);
    return component;
  }

  /** The class or mixin with this name, from the module at `path` when that's known, other than `self`. */
  async findClass(name: string, path: string | undefined, self: Declaration): Promise<Declaration | undefined> {
    if (!(await this.ensureManifest()) || this.manifest === undefined) return undefined;
    return findDeclaration(this.manifest, name, path, self);
  }

  async searchComponents(query: string, matching?: SearchMatching): Promise<Component[]> {
    query = query.trim();
    if (query.length === 0) return [];

    const components = await this.getAllComponents();
    const cacheKey = `${query}:${matching ?? 'any'}`;
    const cached = this._searchCache.get(cacheKey);
    if (cached !== undefined) return cached;

    const results = filterComponents(components, query, matching);
    this._searchCache.set(cacheKey, results);
    return results;
  }

  /** Forgets the manifest so the next query reads it again, even if its modification time is unchanged. */
  invalidate(): void {
    this.manifest = undefined;
    this._lastModified = undefined;
    this.clearCaches();
  }

  clearCaches(): void {
    this._cachedComponents = undefined;
    this._cachedComponentsByTag.clear();
    this._cachedComponentsByClass.clear();
    this._searchCache.clear();
  }

  getCacheStats(): {
    uri: string;
    lastModified: number | undefined;
    cachedComponents: number;
    tagCacheSize: number;
    classCacheSize: number;
    searchCacheSize: number;
  } {
    return {
      uri: this.uri,
      lastModified: this._lastModified,
      cachedComponents: this._cachedComponents?.length ?? 0,
      tagCacheSize: this._cachedComponentsByTag.size,
      classCacheSize: this._cachedComponentsByClass.size,
      searchCacheSize: this._searchCache.size,
    };
  }
}

export function filterComponents(
  components: Component[],
  query: string,
  matching: SearchMatching = 'any',
): Component[] {
  if (matching === 'strict') {
    return components.filter(c => c.tagName === query || c.name === query || c.description === query);
  }

  const filterComponent = (c: Component, text: string): boolean =>
    (c.tagName?.toLowerCase().includes(text) ||
      c.name.toLowerCase().includes(text) ||
      c.description?.toLowerCase().includes(text)) ??
    false;

  const normalizedQuery = query.toLowerCase();
  if (normalizedQuery.includes(' ')) {
    const words = normalizedQuery.split(/\s+/).filter(word => word.length > 0);
    if (matching === 'all') {
      return components.filter(c => words.every(word => filterComponent(c, word)));
    }
    return components.filter(c => words.some(word => filterComponent(c, word)));
  }

  return components.filter(c => filterComponent(c, normalizedQuery));
}

export function getComponentDetails(component: Component, detail: 'basic' | 'public' | 'all' = 'public'): Component {
  switch (detail) {
    case 'basic':
      return {
        name: component.name,
        tagName: component.tagName,
        className: component.className,
        description: component.description,
        customElement: component.customElement,
      };
    case 'public':
      return {
        ...component,
        members: [...getPropertyOnlyFields(component), ...getComponentPublicMethods(component)],
      };
    case 'all':
      return component;
  }
}
