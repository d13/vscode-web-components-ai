import type { Disposable, ProviderResult, TreeItem } from 'vscode';
import { Uri, window, workspace } from 'vscode';
import type { Usage } from '@wc-ai/core';
import { componentSections, Project } from '@wc-ai/core';
import { findExcludedLibraries } from '../cem/excludes';
import { coreLogger, vscodeHost } from '../cem/host';
import type { Container } from '../container';
import { executeCommand, executeCoreCommand } from '../system/command';
import { configuration } from '../system/configuration';
import { Logger } from '../system/logger';
import { ViewBase } from './base';
import type { ComponentChildNode, EntryNode, UsageNode } from './nodes/componentNodes';
import { ComponentNode, ImportNode, SectionNode, UsagesNode } from './nodes/componentNodes';
import { DependenciesNotInstalledNode, type DependencyFolderNode } from './nodes/dependenciesNotInstalledNode';
import { LibraryNode } from './nodes/libraryNode';
import { LoadingNode } from './nodes/loadingNode';

type ComponentsTreeElement =
  | LibraryNode
  | ComponentNode
  | ComponentChildNode
  | EntryNode
  | UsageNode
  | LoadingNode
  | DependenciesNotInstalledNode
  | DependencyFolderNode;

const shownUsages = 20;

/** The project's libraries and their components, read through `@wc-ai/core` as the MCP tools read them. */
export class ComponentsView extends ViewBase<ComponentsTreeElement> {
  private _project: Project | undefined;
  private _localDisposables: Disposable[] = [];
  private _alertedUninstalledFolders = new Set<string>();
  private _generation = 0;

  constructor(container: Container) {
    super(container);

    this._localDisposables.push(
      this.container.locator.onDidChange(() => void this.refresh()),
      configuration.onDidChangeAny(e => {
        if (e.affectsConfiguration('wcai.manifests.exclude')) void this.refresh();
      }),
    );

    queueMicrotask(() => void this.refresh());
  }

  /** The project the view shows, for commands acting on its rows. */
  get project(): Project | undefined {
    return this._project;
  }

  protected async loadData(): Promise<ComponentsTreeElement[]> {
    const generation = ++this._generation;
    const manifests = await this.container.locator.getManifests();
    // Finding them asks for a refresh. This load already covers that, and anything else asked by now.
    this._refreshAgain = false;
    const discovery = this.container.locator.discovery;

    const uninstalledFolders = this.container.locator.getUninstalledDependencyFolders();
    this.notifyUninstalledDependencies(uninstalledFolders);
    const dependenciesNode =
      uninstalledFolders.length > 0 ? new DependenciesNotInstalledNode(uninstalledFolders) : undefined;

    void executeCoreCommand('setContext', 'wcai:manifestsLoaded', true);
    void executeCoreCommand('setContext', 'wcai:hasManifests', manifests.length > 0);

    if (discovery == null || manifests.length === 0) {
      this._project = undefined;
      return dependenciesNode ? [dependenciesNode] : [];
    }

    const folders = (workspace.workspaceFolders ?? []).map(f => f.uri.toString());
    const project = Project.fromDiscovery(vscodeHost, folders, discovery, coreLogger);
    this._project = project;

    const excluded = findExcludedLibraries(discovery);
    const libraries = await Promise.all(
      (await project.libraries()).map(
        async library =>
          new LibraryNode({
            name: library.name,
            manifest: Uri.parse(library.manifest),
            coreUri: library.manifest,
            isLocal: library.isLocal,
            componentCount: library.componentCount,
            version: await this.installedVersion(library.manifest),
            excludedFor: excluded.get(library.manifest),
          }),
      ),
    );
    libraries.sort(
      (a, b) => Number(b.library.isLocal) - Number(a.library.isLocal) || a.library.name.localeCompare(b.library.name),
    );

    void this.checkModules(project, libraries, generation);

    return dependenciesNode ? [dependenciesNode, ...libraries] : libraries;
  }

  getTreeItem(element: ComponentsTreeElement): TreeItem {
    return element;
  }

  getChildren(element?: ComponentsTreeElement): ProviderResult<ComponentsTreeElement[]> {
    if (element == null) {
      if (this.isRefreshing) return [new LoadingNode()];
      return this.data ?? [];
    }

    if (element instanceof DependenciesNotInstalledNode) return element.children;
    if (element instanceof LibraryNode) return this.libraryChildren(element);
    if (element instanceof ComponentNode) return this.componentChildren(element);
    if (element instanceof SectionNode || element instanceof UsagesNode) return element.children;
    return [];
  }

  override async forceRefresh(): Promise<void> {
    await executeCommand('wcai.manifests.locate', { force: true });
    await super.forceRefresh();
  }

  override dispose(): void {
    this._localDisposables.forEach(d => d.dispose());
    super.dispose();
  }

  private async libraryChildren(library: LibraryNode): Promise<ComponentNode[]> {
    const project = this._project;
    if (project == null || library.library.excludedFor != null) return [];

    if (library.children == null) {
      const { coreUri } = library.library;
      const components = await project.componentsOf(coreUri);
      library.children = await Promise.all(
        components.map(async c => new ComponentNode(c, coreUri, await project.documentation(c.tagName, coreUri))),
      );
    }
    return library.children;
  }

  private async componentChildren(component: ComponentNode): Promise<ComponentChildNode[]> {
    const project = this._project;
    if (project == null) return [];

    if (component.children == null) {
      const [description, setup] = await Promise.all([
        project.getComponent(component.tagName, componentSections, component.manifest),
        project.getSetup(component.tagName, component.manifest),
      ]);

      const children: ComponentChildNode[] = [];
      if (setup != null) children.push(new ImportNode(component, setup));
      for (const section of componentSections) {
        const entries = description?.[section];
        if (entries?.length) children.push(new SectionNode(component, section, entries));
      }

      const usages = new UsagesNode(component);
      children.push(usages);
      component.children = children;
      void this.findUsages(project, usages);
    }
    return component.children;
  }

  private async findUsages(project: Project, node: UsagesNode): Promise<void> {
    try {
      const { total, usages } = await project.findUsages(node.component.tagName, shownUsages);
      node.setUsages(total, await Promise.all(usages.map(async usage => ({ usage, uri: await this.usageUri(usage) }))));
    } catch (error) {
      Logger.error(error, 'ComponentsView.findUsages');
      node.description = "couldn't search";
    }
    this.fireTreeDataChanged(node);
  }

  /** Usages are relative to a project folder; in a multi-root workspace, the first folder that has the file. */
  private async usageUri(usage: Usage): Promise<Uri> {
    const folders = workspace.workspaceFolders ?? [];
    for (const folder of folders) {
      const uri = Uri.joinPath(folder.uri, usage.file);
      if ((await vscodeHost.stat(uri.toString())) != null) return uri;
    }
    return Uri.joinPath(folders[0]?.uri ?? Uri.file('/'), usage.file);
  }

  /** Flags libraries whose manifests name modules the package doesn't have, after the tree is shown. */
  private async checkModules(project: Project, libraries: LibraryNode[], generation: number): Promise<void> {
    for (const library of libraries) {
      if (library.library.excludedFor != null || library.isRemote) continue;

      const missing: string[] = [];
      for (const component of await project.componentsOf(library.library.coreUri)) {
        if (generation !== this._generation) return;
        const setup = await project.getSetup(component.tagName, library.library.coreUri);
        if (setup != null && setup.module == null) missing.push(component.tagName);
      }

      if (missing.length > 0 && generation === this._generation) {
        library.setMissingModules(missing);
        this.fireTreeDataChanged(library);
      }
    }
  }

  private async installedVersion(manifest: string): Promise<string | undefined> {
    const source = this.container.locator.discovery?.sources
      .get(manifest)
      ?.find(s => !s.isLocal && s.packageJson != null);
    if (source?.packageJson == null) return undefined;

    try {
      const text = await vscodeHost.readText(source.packageJson);
      const version: unknown = text != null ? (JSON.parse(text) as { version?: unknown }).version : undefined;
      return typeof version === 'string' ? version : undefined;
    } catch {
      return undefined;
    }
  }

  /**
   * Shows a single aggregated warning when dependencies are not installed,
   * deduped per session so it does not re-fire on every refresh. A folder that
   * becomes uninstalled after being installed is alerted again.
   */
  private notifyUninstalledDependencies(folders: Uri[]): void {
    if (folders.length === 0) return;

    const hasNew = folders.some(uri => !this._alertedUninstalledFolders.has(uri.toString()));
    if (!hasNew) return;
    folders.forEach(uri => this._alertedUninstalledFolders.add(uri.toString()));

    const names = folders.map(uri => workspace.getWorkspaceFolder(uri)?.name ?? workspace.asRelativePath(uri, false));
    const message =
      folders.length === 1
        ? `Dependencies are not installed in "${names[0]}". Some web component manifests may not be discovered until you install them.`
        : `Dependencies are not installed in ${folders.length} workspace folders: ${names.join(', ')}. Some web component manifests may not be discovered until you install them.`;

    void window.showWarningMessage(message);
  }
}
