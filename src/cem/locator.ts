import type { CancellationToken, Disposable, Event, WorkspaceFolder } from 'vscode';
import { CancellationTokenSource, EventEmitter, FileSystemError, Uri, workspace } from 'vscode';
import type { Container } from '../container';
import { Logger } from '../system/logger';
import { areEqual } from '../system/set';

const workspaceChangeDebounceMs = 250;
const packageReadConcurrency = 24;

export interface ParsedPackageFile {
  name: string;
  customElements: string;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
}

export interface ManifestLocateOptions {
  force?: boolean;
  silent?: boolean;
}

export interface ManifestSource {
  uri: Uri;
  workspaceFolder?: WorkspaceFolder;
  packageJson?: Uri;
  dependencyName?: string;
  isLocal: boolean;
}

// TODO: think about this API could be reused to build locators for other component frameworks in the future
export class ManifestLocationProvider implements Disposable {
  private _disposables: Disposable[] = [];
  // TODO: this should be in workspace storage
  private _manifestUris: Set<Uri> | undefined = undefined;
  private _manifestSources: Map<string, ManifestSource[]> = new Map();

  private _etag: number | undefined = undefined;
  get etag() {
    return this._etag;
  }

  private _onDidChange: EventEmitter<Uri[]> = new EventEmitter<Uri[]>();
  get onDidChange(): Event<Uri[]> {
    return this._onDidChange.event;
  }

  private _runTokenSource: CancellationTokenSource | undefined;
  private _workspaceChangeTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly _container: Container) {
    this.locate();

    this._disposables.push(workspace.onDidChangeWorkspaceFolders(() => this.scheduleLocate()));
  }

  private scheduleLocate(): void {
    if (this._workspaceChangeTimer) clearTimeout(this._workspaceChangeTimer);
    this._workspaceChangeTimer = setTimeout(() => {
      this._workspaceChangeTimer = undefined;
      void this.locate({ force: true });
    }, workspaceChangeDebounceMs);
  }

  async locate(options?: ManifestLocateOptions): Promise<Uri[]> {
    const { force, silent } = options ?? {};

    // TODO: add etag check for caching
    if (force === true || this._manifestUris === undefined) {
      // Cancel any in-flight run so we don't emit stale results.
      this._runTokenSource?.cancel();
      this._runTokenSource?.dispose();
      this._runTokenSource = new CancellationTokenSource();
      const token = this._runTokenSource.token;

      const manifestUrisSet = new Set<Uri>();
      const pendingSources: Map<string, ManifestSource[]> = new Map();

      const localPackages = await this.findLocalPackages();
      if (token.isCancellationRequested) return Array.from(this._manifestUris ?? []);

      for (const uri of localPackages) {
        const manifests = await this.findManifestsFromPackage(uri, {
          includeDependencies: true,
          pendingSources,
          token,
        });
        if (token.isCancellationRequested) return Array.from(this._manifestUris ?? []);
        manifests.forEach(m => manifestUrisSet.add(m));
      }

      if (manifestUrisSet.size === 0) {
        const localManifests = await this.findLocalManifests(pendingSources);
        if (token.isCancellationRequested) return Array.from(this._manifestUris ?? []);
        localManifests.forEach(m => manifestUrisSet.add(m));
      }

      // Commit results atomically once cancellation is past.
      this._manifestSources = pendingSources;

      if (force === true || this._manifestUris == null || !areEqual(this._manifestUris, manifestUrisSet)) {
        this._manifestUris = manifestUrisSet;
        this._etag = Date.now();

        if (silent !== true) {
          const list = Array.from(this._manifestUris);
          this._onDidChange.fire(list);
          return list;
        }
      }
    }

    return Array.from(this._manifestUris);
  }

  async getManifests(): Promise<Uri[]> {
    return await this.locate();
  }

  getManifestSources(uri: Uri): ManifestSource[] | undefined {
    return this._manifestSources.get(uri.toString());
  }

  getAllManifestSources(): Map<string, ManifestSource[]> {
    return new Map(this._manifestSources);
  }

  private addManifestSource(target: Map<string, ManifestSource[]>, uri: Uri, source: ManifestSource): void {
    const key = uri.toString();
    const sources = target.get(key) || [];

    // Check if this exact source already exists
    const exists = sources.some(
      s =>
        s.isLocal === source.isLocal &&
        s.packageJson?.toString() === source.packageJson?.toString() &&
        s.dependencyName === source.dependencyName,
    );

    if (!exists) {
      sources.push(source);
      target.set(key, sources);
    }
  }

  private async findLocalPackages(): Promise<Uri[]> {
    const localPackages: Uri[] = [];

    try {
      const files = await workspace.findFiles('**/package.json', '**/node_modules/**/package.json');
      localPackages.push(...files);
    } catch (error) {
      Logger.error(error, 'ManifestLocationProvider.findLocalPackages');
    }

    return localPackages;
  }

  private async findLocalManifests(pendingSources: Map<string, ManifestSource[]>): Promise<Uri[]> {
    const localManifests: Uri[] = [];
    try {
      const files = await workspace.findFiles('**/custom-elements.json', '**/node_modules/**/custom-elements.json');

      for (const uri of files) {
        localManifests.push(uri);

        // Track source information for local manifests
        const workspaceFolder = workspace.getWorkspaceFolder(uri);
        this.addManifestSource(pendingSources, uri, {
          uri,
          workspaceFolder,
          isLocal: true,
        });
      }
    } catch (error) {
      Logger.error(error, 'ManifestLocationProvider.findLocalManifests');
    }
    return localManifests;
  }

  private async findManifestsFromPackage(
    packageUri: Uri,
    options: {
      pendingSources: Map<string, ManifestSource[]>;
      isLocal?: boolean;
      includeDependencies?: boolean;
      token?: CancellationToken;
    },
  ): Promise<Uri[]> {
    const manifests: Uri[] = [];
    const workspaceFolder = workspace.getWorkspaceFolder(packageUri);

    const packageData = await this.readPackageFile(packageUri);
    if (packageData == null) return manifests;

    if (packageData.customElements) {
      const manifestUri = Uri.joinPath(packageUri, '../', packageData.customElements);
      manifests.push(manifestUri);

      // Track source information for package manifest
      this.addManifestSource(options.pendingSources, manifestUri, {
        uri: manifestUri,
        workspaceFolder,
        packageJson: packageUri,
        dependencyName: packageData.name,
        isLocal: options.isLocal ?? true,
      });
    }

    if (options.includeDependencies) {
      const dependencies = Object.keys({
        ...(packageData.dependencies || {}),
        ...(packageData.devDependencies || {}),
      });

      // Dependency reads are independent, so resolve them with bounded concurrency
      // instead of serially. Results are returned in declaration order, keeping the
      // discovered manifest list deterministic.
      const depResults = await mapWithConcurrency(dependencies, packageReadConcurrency, async dep => {
        if (options.token?.isCancellationRequested) return [];
        const depPackageUri = Uri.joinPath(packageUri, '../', 'node_modules', dep, 'package.json');
        return this.findManifestsFromPackage(depPackageUri, {
          pendingSources: options.pendingSources,
          isLocal: false,
          includeDependencies: false,
          token: options.token,
        });
      });

      for (const depManifests of depResults) {
        if (depManifests.length > 0) manifests.push(...depManifests);
      }
    }

    return manifests;
  }

  private async readPackageFile(packageUri: Uri): Promise<ParsedPackageFile | undefined> {
    try {
      const packageJson = await workspace.fs.readFile(packageUri);
      return JSON.parse(packageJson.toString()) as ParsedPackageFile;
    } catch (error) {
      // Missing package.json is expected for declared-but-uninstalled dependencies and for
      // hoisted node_modules layouts (pnpm, workspace packages without their own install).
      // Treat those as silent; only log parse errors or unexpected failures.
      if (error instanceof FileSystemError && error.code === 'FileNotFound') {
        if (Logger.enabled('debug')) Logger.debug(`Package not found at ${packageUri.fsPath}`);
      } else {
        const message = error instanceof Error ? error.message : String(error);
        Logger.warn(`Unable to load package at ${packageUri.fsPath}: ${message}`);
      }
      return undefined;
    }
  }

  dispose() {
    if (this._workspaceChangeTimer) clearTimeout(this._workspaceChangeTimer);
    this._runTokenSource?.cancel();
    this._runTokenSource?.dispose();
    this._disposables.forEach(d => d.dispose());
  }
}

/**
 * Maps over `items` with at most `limit` calls to `fn` in flight at once,
 * returning results in the original order. Keeps filesystem fan-out bounded
 * when walking dependency trees with many declared packages.
 */
async function mapWithConcurrency<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  if (items.length === 0) return [];

  const results: R[] = new Array(items.length);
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
