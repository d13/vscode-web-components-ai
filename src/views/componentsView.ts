import type { Disposable, ProviderResult, TreeItem } from 'vscode';
import { Uri, workspace } from 'vscode';
import type { ComponentSummary, Discovery, Usage } from '@wc-ai/core';
import { componentSections, Project } from '@wc-ai/core';
import { findExcludedIn } from '../cem/excludes';
import { coreLogger, vscodeHost } from '../cem/host';
import { getInstallCommand } from '../cem/install';
import type { Container } from '../container';
import { executeCoreCommand } from '../system/command';
import { configuration } from '../system/configuration';
import { Logger } from '../system/logger';
import { ViewBase } from './base';
import type { ComponentChildNode, EntryNode, UsageNode } from './nodes/componentNodes';
import {
  ComponentNode,
  ImportNode,
  SectionNode,
  splitProperties,
  UndocumentedNode,
  UsagesNode,
} from './nodes/componentNodes';
import { FolderNode } from './nodes/folderNode';
import { InstallNode } from './nodes/installNode';
import type { LibraryInfo } from './nodes/libraryNode';
import { LibraryNode } from './nodes/libraryNode';
import { LoadingNode } from './nodes/loadingNode';

/** A component the search found, and the manifest it's from. */
export type FoundComponent = ComponentSummary & { manifest: string; hasImport: boolean };

export type ComponentsTreeElement =
  | FolderNode
  | LibraryNode
  | ComponentNode
  | ComponentChildNode
  | EntryNode
  | UsageNode
  | UndocumentedNode
  | LoadingNode
  | InstallNode;

const shownUsages = 20;

/** The project's libraries and their components, read through `@wc-ai/core` as the MCP tools read them. */
export class ComponentsView extends ViewBase<ComponentsTreeElement> {
  private _project: Project | undefined;
  /** Whether each component of the project has an import, by manifest and tag name, once it's been checked. */
  private _imports = new Map<string, Promise<boolean>>();
  private _localDisposables: Disposable[] = [];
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

  /** How many libraries and components it shows, excluded ones included. */
  get totals(): { libraries: number; components: number } {
    const libraries = new Map(this.librariesIn().map(l => [l.library.coreUri, l.library.componentCount]));
    return { libraries: libraries.size, components: [...libraries.values()].reduce((sum, count) => sum + count, 0) };
  }

  /** The libraries it shows whose manifests can't be read. */
  get unreadable(): LibraryInfo[] {
    const libraries = this.librariesIn().map(l => l.library);
    return libraries.filter(l => l.error != null && l.excludedFor == null);
  }

  protected async loadData(): Promise<ComponentsTreeElement[]> {
    const generation = ++this._generation;
    const manifests = await this.container.locator.getManifests();
    // Finding them asks for a refresh. This load already covers that, and anything else asked by now.
    this._refreshAgain = false;
    const discovery = this.container.locator.discovery;

    void executeCoreCommand('setContext', 'wcai:manifestsLoaded', true);
    void executeCoreCommand('setContext', 'wcai:hasManifests', manifests.length > 0);

    if (discovery == null || manifests.length === 0) {
      this._project = undefined;
      const rows = await this.byFolder(discovery, []);
      return rows.every(row => row instanceof FolderNode && row.children.length === 0) ? [] : rows;
    }

    const folders = (workspace.workspaceFolders ?? []).map(f => f.uri.toString());
    const project = Project.fromDiscovery(vscodeHost, folders, discovery, coreLogger);
    this._project = project;
    this._imports = new Map();

    const libraries = await Promise.all(
      (await project.libraries()).map(
        async (library): Promise<LibraryInfo> => ({
          name: library.name,
          manifest: Uri.parse(library.manifest),
          coreUri: library.manifest,
          isLocal: library.isLocal,
          componentCount: library.componentCount,
          version: await this.installedVersion(library.manifest),
          error: await project.manifestError(library.manifest),
        }),
      ),
    );

    const rows = await this.byFolder(discovery, libraries);
    void this.checkModules(project, this.librariesIn(rows), generation);
    return rows;
  }

  /** The libraries and what's left to install, under their project folder when several are open. */
  private async byFolder(discovery: Discovery | undefined, libraries: LibraryInfo[]): Promise<ComponentsTreeElement[]> {
    const uninstalled = new Set(this.container.locator.getUninstalledDependencyFolders().map(String));
    const folders = workspace.workspaceFolders ?? [];
    const rows = await Promise.all(
      folders.map(async folder => {
        const uri = `${folder.uri.toString().replace(/\/$/, '')}/`;
        const excluded = discovery != null ? findExcludedIn(discovery, folder) : undefined;
        // One folder's own library can be another's dependency, and each has its own excludes.
        const nodes = libraries
          .map(library => ({
            library,
            sources: discovery?.sources.get(library.coreUri)?.filter(s => s.folder === uri) ?? [],
          }))
          .filter(({ sources }) => sources.length > 0)
          .map(({ library, sources }) => {
            const isLocal = sources.some(s => s.isLocal);
            const excludedFor = excluded?.get(library.coreUri);
            return new LibraryNode({ ...library, isLocal, excludedFor }, folders.length > 1 ? uri : undefined);
          })
          .sort(byProjectThenName);
        if (!uninstalled.has(Uri.parse(uri).toString())) return { folder, children: nodes };

        const command = await getInstallCommand(discovery?.installFolders.get(uri) ?? [uri]);
        return { folder, children: [new InstallNode(folder.uri, folder.name, command), ...nodes] };
      }),
    );
    return rows.length === 1 ? rows[0].children : rows.map(r => new FolderNode(r.folder, r.children));
  }

  private librariesIn(rows: readonly ComponentsTreeElement[] = this.data ?? []): LibraryNode[] {
    return rows
      .flatMap(row => (row instanceof FolderNode ? row.children : [row]))
      .filter(row => row instanceof LibraryNode);
  }

  /** The components that fit a name or a need, best first, without excluded libraries'. */
  async findComponents(query: string): Promise<FoundComponent[]> {
    await this.whenLoaded();
    const project = this._project;
    const imports = this._imports;
    if (project == null) return [];

    const shown = new Set(
      this.librariesIn()
        .filter(l => l.library.excludedFor == null)
        .map(l => l.library.coreUri),
    );
    const found = (await project.search(query)).filter(c => shown.has(c.manifest));
    return Promise.all(
      found.map(async component => {
        const key = `${component.manifest} ${component.tagName}`;
        let hasImport = imports.get(key);
        if (hasImport == null) {
          hasImport = project.getSetup(component.tagName, component.manifest).then(setup => setup?.import != null);
          imports.set(key, hasImport);
        }
        return { ...component, hasImport: await hasImport };
      }),
    );
  }

  /** The row of a component, loading its library's when it hasn't been opened. */
  async findNode({ tagName, manifest }: { tagName: string; manifest: string }): Promise<ComponentNode | undefined> {
    await this.whenLoaded();
    const library = this.librariesIn().find(l => l.library.coreUri === manifest && l.library.excludedFor == null);
    if (library == null) return undefined;
    return (await this.libraryChildren(library)).find(c => c.tagName === tagName);
  }

  /** Only as far down as components, which are all that's revealed. */
  getParent(element: ComponentsTreeElement): ComponentsTreeElement | undefined {
    if (element instanceof ComponentNode) return element.library;
    if (element instanceof LibraryNode || element instanceof InstallNode) {
      return this.data?.find(row => row instanceof FolderNode && row.children.includes(element));
    }
    return undefined;
  }

  getTreeItem(element: ComponentsTreeElement): TreeItem {
    return element;
  }

  getChildren(element?: ComponentsTreeElement): ProviderResult<ComponentsTreeElement[]> {
    if (element == null) {
      if (this.isRefreshing) return [new LoadingNode()];
      return this.data ?? [];
    }

    if (element instanceof FolderNode || element instanceof UndocumentedNode) return element.children;
    if (element instanceof LibraryNode) return this.libraryChildren(element);
    if (element instanceof ComponentNode) return this.componentChildren(element);
    if (element instanceof SectionNode || element instanceof UsagesNode) return element.children;
    return [];
  }

  override async forceRefresh(): Promise<void> {
    await this.container.locator.locate({ force: true });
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
        components.map(async c => {
          const [documentation, setup] = await Promise.all([
            project.documentation(c.tagName, coreUri),
            project.getSetup(c.tagName, coreUri),
          ]);
          return new ComponentNode(c, library, documentation, setup?.import != null);
        }),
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
      const { attributes, documented, undocumented, mirrored } = splitProperties(
        description?.properties,
        description?.attributes,
      );
      const api = { ...description, attributes, properties: documented };
      for (const section of componentSections) {
        const entries = api[section] ?? [];
        const others = section === 'properties' ? undocumented : [];
        if (entries.length + others.length === 0) continue;
        children.push(new SectionNode(component, section, entries, others, mirrored));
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
}

function byProjectThenName(a: LibraryNode, b: LibraryNode): number {
  return Number(b.library.isLocal) - Number(a.library.isLocal) || a.library.name.localeCompare(b.library.name);
}
