import type { Disposable, Event, WorkspaceFolder } from 'vscode';
import { CancellationTokenSource, EventEmitter, RelativePattern, Uri, workspace } from 'vscode';
import type { Discovery } from '@wc-ai/core';
import { discoverManifests } from '@wc-ai/core';
import type { Container } from '../container';
import { areEqual } from '../system/set';
import { coreLogger, vscodeHost } from './host';

const workspaceChangeDebounceMs = 250;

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
  private _installWatchers: Disposable[] = [];
  private _watchedFolders = new Set<string>();
  // TODO: this should be in workspace storage
  private _manifestUris: Uri[] | undefined = undefined;
  private _manifestKeys: Set<string> | undefined = undefined;
  private _manifestSources: Map<string, ManifestSource[]> = new Map();
  private _discovery: Discovery | undefined;

  /** The last completed discovery, as `@wc-ai/core` reported it. */
  get discovery(): Discovery | undefined {
    return this._discovery;
  }

  private _etag: number | undefined = undefined;
  get etag() {
    return this._etag;
  }

  private _uninstalledDependencyFolders: Uri[] = [];

  private _onDidChange: EventEmitter<Uri[]> = new EventEmitter<Uri[]>();
  get onDidChange(): Event<Uri[]> {
    return this._onDidChange.event;
  }

  private _runTokenSource: CancellationTokenSource | undefined;
  private _workspaceChangeTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly _container: Container) {
    this.locate();

    this._disposables.push(
      workspace.onDidChangeWorkspaceFolders(() => {
        this.watchInstalls();
        this.scheduleLocate();
      }),
    );
    this.watchInstalls();

    // Installs, new manifests and edited package.json files change what discovery finds.
    const onFileChange = (uri: Uri) => {
      if (!uri.path.includes('/node_modules/')) this.scheduleLocate();
    };
    const fileWatcher = workspace.createFileSystemWatcher('**/{package.json,custom-elements.json}');
    this._disposables.push(
      fileWatcher,
      fileWatcher.onDidCreate(onFileChange),
      fileWatcher.onDidChange(onFileChange),
      fileWatcher.onDidDelete(onFileChange),
    );
  }

  /**
   * Watches each workspace folder's `node_modules`, and those above it in its repository, which
   * appear or go away when dependencies are installed or removed.
   */
  private watchInstalls(): void {
    const folders = new Set((workspace.workspaceFolders ?? []).map(f => f.uri.toString().replace(/\/?$/, '/')));
    for (const folder of [...folders]) {
      this._discovery?.installFolders.get(folder)?.forEach(f => folders.add(f));
    }
    if (areEqual(this._watchedFolders, folders)) return;

    this._watchedFolders = folders;
    this._installWatchers.forEach(d => d.dispose());
    this._installWatchers = [...folders].flatMap(folder => {
      const watcher = workspace.createFileSystemWatcher(
        new RelativePattern(Uri.parse(folder), 'node_modules'),
        false,
        true,
        false,
      );
      return [
        watcher,
        watcher.onDidCreate(() => this.scheduleLocate()),
        watcher.onDidDelete(() => this.scheduleLocate()),
      ];
    });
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

      const folders = workspace.workspaceFolders ?? [];
      const discovery = await discoverManifests(
        vscodeHost,
        folders.map(f => f.uri.toString()),
        {
          logger: coreLogger,
          signal: {
            get aborted() {
              return token.isCancellationRequested;
            },
          },
        },
      );
      if (discovery == null || token.isCancellationRequested) return [...(this._manifestUris ?? [])];

      // Commit results atomically once cancellation is past.
      const manifestUris = discovery.manifests.map(uri => Uri.parse(uri));
      const manifestKeys = new Set(manifestUris.map(uri => uri.toString()));
      this._manifestSources = new Map(
        [...discovery.sources].map(([uri, sources]) => [
          Uri.parse(uri).toString(),
          sources.map(s => {
            const sourceUri = Uri.parse(s.uri);
            return {
              uri: sourceUri,
              workspaceFolder: workspace.getWorkspaceFolder(sourceUri),
              packageJson: s.packageJson != null ? Uri.parse(s.packageJson) : undefined,
              dependencyName: s.packageName,
              isLocal: s.isLocal,
            };
          }),
        ]),
      );
      this._uninstalledDependencyFolders = discovery.uninstalledFolders.map(uri => Uri.parse(uri));
      this._discovery = discovery;
      this.watchInstalls();

      if (force === true || this._manifestUris == null || !areEqual(this._manifestKeys, manifestKeys)) {
        this._manifestUris = manifestUris;
        this._manifestKeys = manifestKeys;
        this._etag = Date.now();

        if (silent !== true) {
          const list = [...this._manifestUris];
          this._onDidChange.fire(list);
          return list;
        }
      }
    }

    return [...this._manifestUris];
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

  /**
   * Workspace folders that declare dependencies in their root `package.json` but
   * have no `node_modules` directory — i.e. their dependencies are not installed.
   */
  getUninstalledDependencyFolders(): Uri[] {
    return [...this._uninstalledDependencyFolders];
  }

  dispose() {
    if (this._workspaceChangeTimer) clearTimeout(this._workspaceChangeTimer);
    this._runTokenSource?.cancel();
    this._runTokenSource?.dispose();
    this._installWatchers.forEach(d => d.dispose());
    this._disposables.forEach(d => d.dispose());
  }
}
