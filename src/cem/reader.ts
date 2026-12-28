import type { Component } from '@wc-toolkit/cem-utilities';
import type { Disposable, Event, FileSystemWatcher } from 'vscode';
import { EventEmitter, Uri, workspace } from 'vscode';
import { ManifestReader as CoreManifestReader, findExcluded } from '@wc-ai/core';
import type { Container } from '../container';
import { configuration } from '../system/configuration';
import { Logger } from '../system/logger';
import { getExcludes } from './excludes';
import { coreLogger, vscodeHost } from './host';

export { getComponentDetails } from '@wc-ai/core';

export interface CustomElementsManifestReader extends Disposable {
  readonly onDidChange: Event<void>;
  getAllComponents(): Promise<Component[]>;
  getComponentByTagName(tag: string): Promise<Component | undefined>;
  getComponentByClassName(className: string): Promise<Component | undefined>;
  searchComponents(query: string, matching?: 'strict' | 'all' | 'any'): Promise<Component[]>;
}

export class ManifestsProvider implements CustomElementsManifestReader {
  private _onDidChange = new EventEmitter<void>();
  readonly onDidChange: Event<void> = this._onDidChange.event;

  private manifests: ManifestReader[] | undefined = undefined;
  private _cachedEtag: number | undefined = undefined;
  private disposables: Disposable[] = [];
  private manifestDisposables: Disposable[] = [];

  constructor(private readonly _container: Container) {
    this.disposables.push(
      this._onDidChange,
      this._container.locator.onDidChange(_e => {
        if (this.etagIsStale()) {
          this.clearManifests();
          this._cachedEtag = undefined;
          this._onDidChange.fire();
        }
      }),

      // Listen for configuration changes to exclude manifests
      configuration.onDidChangeAny(e => {
        if (e.affectsConfiguration('wcai.manifests.exclude')) {
          // Force refresh when exclude configuration changes
          this.clearManifests();
          this._onDidChange.fire();
        }
      }),
    );
  }

  private etagIsStale(): boolean {
    const currentEtag = this._container.locator.etag;
    return this._cachedEtag !== currentEtag;
  }

  private async ensureManifest(force?: boolean): Promise<boolean> {
    const currentEtag = this._container.locator.etag;

    if (!force && this.manifests !== undefined && this._cachedEtag === currentEtag) {
      return true;
    }

    // Dispose of existing manifests if they are cached
    this.clearManifests();

    const uris = await this._container.locator.getManifests();
    const { discovery } = this._container.locator;
    const excluded = new Set(
      discovery != null ? [...findExcluded(discovery, getExcludes())].map(uri => Uri.parse(uri).toString()) : [],
    );

    // Filter out excluded manifests
    const filteredUris = uris.filter(uri => !excluded.has(uri.toString()));

    this.manifests = filteredUris.map(u => {
      const reader = new ManifestReader(this._container, u);
      this.manifestDisposables.push(reader.onDidChange(() => this._onDidChange.fire()));
      return reader;
    });
    this._cachedEtag = currentEtag;

    if (filteredUris.length > 0) {
      return true;
    }

    return false;
  }

  async getAllComponents(): Promise<Component[]> {
    await this.ensureManifest();
    if (this.manifests === undefined) {
      return [];
    }

    const components: Component[] = [];
    for (const manifest of this.manifests) {
      const manifestComponents = await manifest.getAllComponents();
      components.push(...manifestComponents);
    }

    return components;
  }

  async getComponentByTagName(tag: string): Promise<Component | undefined> {
    await this.ensureManifest();
    if (this.manifests === undefined) {
      return undefined;
    }
    for (const manifest of this.manifests) {
      const component = await manifest.getComponentByTagName(tag);
      if (component !== undefined) {
        return component;
      }
    }
    return undefined;
  }

  async getComponentByClassName(className: string): Promise<Component | undefined> {
    await this.ensureManifest();
    if (this.manifests === undefined) {
      return undefined;
    }
    for (const manifest of this.manifests) {
      const component = await manifest.getComponentByClassName(className);
      if (component !== undefined) {
        return component;
      }
    }
    return undefined;
  }

  async searchComponents(query: string, matching?: 'strict' | 'all' | 'any'): Promise<Component[]> {
    await this.ensureManifest();
    if (this.manifests === undefined) {
      return [];
    }

    const components: Component[] = [];
    for (const manifest of this.manifests) {
      const manifestComponents = await manifest.searchComponents(query, matching);
      components.push(...manifestComponents);
    }

    return components;
  }

  /**
   * Get cache statistics for debugging and monitoring
   */
  getCacheStats(): {
    manifestCount: number;
    etag: number | undefined;
    manifestStats: Array<{
      uri: string;
      lastModified: number | undefined;
      cachedComponents: number;
      tagCacheSize: number;
      classCacheSize: number;
      searchCacheSize: number;
    }>;
  } {
    return {
      manifestCount: this.manifests?.length || 0,
      etag: this._cachedEtag,
      manifestStats: this.manifests?.map(m => m.getCacheStats()) || [],
    };
  }

  /**
   * Clear all caches manually (useful for debugging or memory management)
   */
  clearCaches(): void {
    this.manifests?.forEach(m => m.clearCaches());
  }

  private clearManifests(): void {
    this.manifestDisposables.forEach(d => d.dispose());
    this.manifestDisposables = [];
    this.manifests?.forEach(m => m.dispose());
    this.manifests = undefined;
  }

  dispose(): void {
    this.clearManifests();
    this.disposables.forEach(d => d.dispose());
  }
}

export class ManifestReader implements CustomElementsManifestReader {
  private readonly _reader: CoreManifestReader;
  private _fileWatcher: FileSystemWatcher | undefined = undefined;
  private _onDidChange = new EventEmitter<void>();

  constructor(
    _container: Container,
    private readonly _uri: Uri,
  ) {
    this._reader = new CoreManifestReader(vscodeHost, _uri.toString(), coreLogger);
    this._setupFileWatcher();
  }

  get onDidChange(): Event<void> {
    return this._onDidChange.event;
  }

  get uri(): Uri {
    return this._uri;
  }

  getAllComponents(): Promise<Component[]> {
    return this._reader.getAllComponents();
  }

  getComponentByTagName(tag: string): Promise<Component | undefined> {
    return this._reader.getComponentByTagName(tag);
  }

  getComponentByClassName(className: string): Promise<Component | undefined> {
    return this._reader.getComponentByClassName(className);
  }

  searchComponents(query: string, matching?: 'strict' | 'all' | 'any'): Promise<Component[]> {
    return this._reader.searchComponents(query, matching);
  }

  /**
   * Clear all caches for this manifest reader
   */
  clearCaches(): void {
    this._reader.clearCaches();
  }

  /**
   * Get cache statistics for this manifest reader
   */
  getCacheStats(): ReturnType<CoreManifestReader['getCacheStats']> {
    return this._reader.getCacheStats();
  }

  private _setupFileWatcher(): void {
    try {
      // Watch specifically for this manifest file
      this._fileWatcher = workspace.createFileSystemWatcher(this._uri.fsPath);

      const onFileChanged = () => {
        Logger.debug(`Manifest file changed: ${this._uri.toString()}`);
        this._reader.invalidate();
        // Notify that this manifest has changed
        this._onDidChange.fire();
      };

      this._fileWatcher.onDidChange(onFileChanged);
      this._fileWatcher.onDidDelete(onFileChanged);
    } catch (error) {
      Logger.error(error, `ManifestReader._setupFileWatcher for ${this._uri.toString()}`);
    }
  }

  /**
   * Dispose of the file watcher and clean up resources
   */
  dispose(): void {
    this._fileWatcher?.dispose();
    this._onDidChange.dispose();
  }
}
