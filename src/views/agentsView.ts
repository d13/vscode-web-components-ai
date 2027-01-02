import { basename } from 'node:path';
import type { Disposable, ProviderResult, WorkspaceFolder } from 'vscode';
import { RelativePattern, ThemeColor, ThemeIcon, TreeItem, TreeItemCollapsibleState, Uri, workspace } from 'vscode';
import type { AgentId, AgentStatus } from '@wc-ai/cli/init';
import { agents, agentStatus, detectAgents } from '@wc-ai/cli/init';
import type { Container } from '../container';
import type { OldItem } from '../mcp/legacy';
import { findOldUserItems, oldServerAddress } from '../mcp/legacy';
import { supportsMcpDefinitionProvider } from '../system/mcp';
import { exists } from '../system/uris';
import { ViewBase } from './base';

/** The agents' configs, and the files and folders that show a project uses them. */
const agentsGlob = `{${[...new Set(Object.values(agents).flatMap(a => [a.file, ...a.signs]))].join(',')}}`;

/** The files that setting up an agent writes instructions to, besides the agent's own config. */
export async function instructionFiles(folder: WorkspaceFolder): Promise<string> {
  return (await exists(Uri.joinPath(folder.uri, 'CLAUDE.md'))) ? 'AGENTS.md and CLAUDE.md' : 'AGENTS.md';
}

export class AgentFolderNode extends TreeItem {
  constructor(
    readonly folder: WorkspaceFolder,
    readonly children: AgentTreeElement[],
  ) {
    super(folder.name, TreeItemCollapsibleState.Expanded);
    this.id = `agents:${folder.uri.toString()}`;
    this.iconPath = ThemeIcon.Folder;
    this.contextValue = 'agent-folder';
  }
}

/** VS Code's own chat, which the extension gives the server without a config file. */
export class BuiltInAgentNode extends TreeItem {
  constructor(folder: WorkspaceFolder) {
    super('GitHub Copilot', TreeItemCollapsibleState.None);
    this.id = `agents:${folder.uri.toString()}:copilot`;
    this.description = 'registered';
    this.iconPath = new ThemeIcon('pass', new ThemeColor('testing.iconPassed'));
    this.tooltip =
      'The extension registers the wcai server with VS Code for this folder. VS Code starts it when a chat first needs it, which takes a chat you can use, such as Copilot signed in.';
    this.contextValue = 'agent-builtin';
    this.accessibilityInformation = { label: 'GitHub Copilot, server registered' };
  }
}

export class AgentNode extends TreeItem {
  readonly children: LegacyEntryNode[];

  constructor(
    readonly folder: WorkspaceFolder,
    readonly status: AgentStatus,
    instructions = 'AGENTS.md',
  ) {
    super(status.name, status.legacy.length > 0 ? TreeItemCollapsibleState.Expanded : TreeItemCollapsibleState.None);

    this.id = `agents:${folder.uri.toString()}:${status.id}`;
    this.children = status.legacy.map(
      (name, index) =>
        new LegacyEntryNode(this.configUri, {
          // A file can have the same name in two groups of servers.
          id: `${this.id}:${name}:${index}`,
          label: 'Old 1.2.1 entry',
          description: name,
          tooltip: `${name} points at the HTTP server 1.2.1 ran, which is gone. Clean it up to remove it from ${status.file}.`,
        }),
    );

    if (status.legacy.length > 0) {
      this.iconPath = new ThemeIcon('warning', new ThemeColor('problemsWarningIcon.foreground'));
      this.description = 'old entry';
      this.tooltip = `${status.file} still has the 1.2.1 HTTP server, which no longer exists.`;
    } else if (status.configured) {
      this.iconPath = new ThemeIcon('pass', new ThemeColor('testing.iconPassed'));
      this.description = 'set up';
      this.tooltip = `${status.file} has the wcai server, which the agent starts when it needs it. Click to open the file.`;
    } else if (status.error != null) {
      this.iconPath = new ThemeIcon('warning', new ThemeColor('problemsWarningIcon.foreground'));
      this.description = "can't be read";
      this.tooltip = `${status.file} can't be read, by ${status.name} either: ${status.error}\n\nClick to open the file.`;
    } else {
      this.iconPath = new ThemeIcon('circle-large-outline');
      this.description = 'not set up';
      this.tooltip = `Not set up yet. Click + to add the wcai server to ${status.file}, and instructions to ${instructions}.`;
    }

    this.accessibilityInformation = { label: `${status.name}, ${String(this.description)}` };
    this.contextValue = status.configured || status.legacy.length > 0 ? 'agent-configured' : 'agent-unconfigured';
    if (status.error != null && status.legacy.length === 0) this.contextValue = 'agent-unreadable';
    if (this.contextValue !== 'agent-unconfigured') {
      this.command = { command: 'vscode.open', title: 'Open Config', arguments: [this.configUri] };
    }
  }

  get agentId(): AgentId {
    return this.status.id;
  }

  get configUri(): Uri {
    return Uri.joinPath(this.folder.uri, this.status.file);
  }
}

/** The agents a project shows no signs of using. */
export class OtherAgentsNode extends TreeItem {
  constructor(
    folder: WorkspaceFolder,
    readonly children: AgentNode[],
  ) {
    super('Other supported agents', TreeItemCollapsibleState.Collapsed);
    this.id = `agents:${folder.uri.toString()}:others`;
    this.contextValue = 'agent-others';
  }
}

/** An old 1.2.1 server left in an agent's config. */
export class LegacyEntryNode extends TreeItem {
  constructor(
    readonly configUri: Uri,
    options: { id: string; label: string; description: string; tooltip: string; icon?: ThemeIcon },
  ) {
    super(options.label, TreeItemCollapsibleState.None);
    this.id = options.id;
    this.description = options.description;
    this.tooltip = options.tooltip;
    this.iconPath = options.icon;
    this.contextValue = 'agent-legacy';
    this.accessibilityInformation = { label: `${options.label}, ${options.description}` };
    this.command = { command: 'vscode.open', title: 'Open Config', arguments: [configUri] };
  }
}

/** Old 1.2.1 servers in configs outside any project: in the home folder, or the editor's user folder. */
export class UserConfigsNode extends TreeItem {
  readonly children: LegacyEntryNode[];

  constructor(label: string, items: OldItem[]) {
    super(label, TreeItemCollapsibleState.Expanded);
    this.id = `agents:user:${label}`;
    this.iconPath = new ThemeIcon('home');
    this.description = 'old 1.2.1 entries';
    this.tooltip = "Agents' settings for all your projects, not files in this one.";
    this.contextValue = 'agent-user-configs';
    this.accessibilityInformation = { label: `${label}, old 1.2.1 entries` };

    this.children = items.flatMap(({ name, path, agent, manual, source }) => {
      if (source.type !== 'file') return [];

      const { file } = source.config;
      const node = new LegacyEntryNode(Uri.file(file), {
        id: `${this.id}:${file}:${(path ?? [name]).join('/')}`,
        label: agent,
        description: `${name} in ${basename(file)}`,
        tooltip: `${name} in ${file} points at the HTTP server 1.2.1 ran, which is gone. ${manual != null ? `Remove it by hand: ${manual}.` : 'Clean it up to remove it.'}`,
        icon: new ThemeIcon('warning', new ThemeColor('problemsWarningIcon.foreground')),
      });
      return [node];
    });
  }
}

type AgentTreeElement =
  | AgentFolderNode
  | BuiltInAgentNode
  | AgentNode
  | OtherAgentsNode
  | LegacyEntryNode
  | UserConfigsNode;

/** Which agents each project folder has set up to use the wcai server, and old servers left outside them. */
export class AgentsView extends ViewBase<AgentTreeElement> {
  private _localDisposables: Disposable[] = [];
  private _watchers: Disposable[] = [];

  constructor(container: Container) {
    super(container);

    this._localDisposables.push(
      workspace.onDidChangeWorkspaceFolders(() => {
        this.watch();
        void this.refresh();
      }),
    );
    this.watch();
    queueMicrotask(() => void this.refresh());
  }

  protected async loadData(): Promise<AgentTreeElement[]> {
    const folders = (workspace.workspaceFolders ?? []).filter(f => f.uri.scheme === 'file');
    const builtIn = await supportsMcpDefinitionProvider();

    const perFolder = await Promise.all(
      folders.map(async folder => {
        const rows: AgentTreeElement[] = builtIn ? [new BuiltInAgentNode(folder)] : [];
        const root = folder.uri.fsPath;
        const [statuses, used, instructions] = await Promise.all([
          agentStatus(root, oldServerAddress(this.container)),
          detectAgents(root),
          instructionFiles(folder),
        ]);
        const nodes = statuses.map(status => new AgentNode(folder, status, instructions));
        // An agent's config is one of its signs, so this has every agent that's set up or has an old server.
        rows.push(...nodes.filter(n => used.includes(n.agentId)));
        const others = nodes.filter(n => !used.includes(n.agentId));
        if (others.length > 0) rows.push(new OtherAgentsNode(folder, others));
        return { folder, rows };
      }),
    );

    const old = await findOldUserItems(this.container);
    const userConfigs = [...new Set(old.map(i => i.group))].map(
      group =>
        new UserConfigsNode(
          group,
          old.filter(i => i.group === group),
        ),
    );

    if (perFolder.length === 1) return [...perFolder[0].rows, ...userConfigs];
    return [...perFolder.map(({ folder, rows }) => new AgentFolderNode(folder, rows)), ...userConfigs];
  }

  getTreeItem(element: AgentTreeElement): TreeItem {
    return element;
  }

  getChildren(element?: AgentTreeElement): ProviderResult<AgentTreeElement[]> {
    if (element == null) return this.data ?? [];
    if (
      element instanceof AgentFolderNode ||
      element instanceof AgentNode ||
      element instanceof OtherAgentsNode ||
      element instanceof UserConfigsNode
    ) {
      return element.children;
    }
    return [];
  }

  override dispose(): void {
    this._watchers.forEach(d => d.dispose());
    this._localDisposables.forEach(d => d.dispose());
    super.dispose();
  }

  private watch(): void {
    this._watchers.forEach(d => d.dispose());
    this._watchers = (workspace.workspaceFolders ?? [])
      .filter(f => f.uri.scheme === 'file')
      .flatMap(folder => {
        const watcher = workspace.createFileSystemWatcher(new RelativePattern(folder, agentsGlob));
        const onChange = () => void this.refresh();
        return [watcher, watcher.onDidCreate(onChange), watcher.onDidChange(onChange), watcher.onDidDelete(onChange)];
      });
  }
}
