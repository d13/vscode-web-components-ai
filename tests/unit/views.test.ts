import './support/setup';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { afterEach, describe, it } from 'node:test';
import type { TreeItem } from 'vscode';
import { Uri } from 'vscode';
import { CleanUpFileCommand, McpCleanUpCommand } from '../../src/commands/mcp-clean-up';
import type { Container } from '../../src/container';
import type { AgentFolderNode, AgentNode, UserConfigsNode } from '../../src/views/agentsView';
import { AgentsView } from '../../src/views/agentsView';
import { ViewBase } from '../../src/views/base';
import type { Scratch } from './support/project';
import { oldServer, other, scratch } from './support/project';
import { openFolders, reset, run, state } from './support/vscode';

describe('refreshing a view', () => {
  /** Loads the value it has when a load starts, once `finish` is called. */
  class View extends ViewBase<TreeItem> {
    value = 'first';
    loads = 0;
    finish: ((error?: Error) => void) | undefined;
    protected loadData(): Promise<TreeItem[]> {
      this.loads++;
      const { value } = this;
      return new Promise((resolve, reject) => {
        this.finish = error => (error != null ? reject(error) : resolve([{ label: value }]));
      });
    }
    getTreeItem = (element: TreeItem) => element;
    getChildren = () => this.data;
  }
  const settle = () => new Promise(resolve => setImmediate(resolve));

  it('loads again when asked while it is loading', async () => {
    const view = new View({} as Container);
    let done = 0;
    void view.refresh().then(() => done++);
    view.value = 'second';
    void view.refresh().then(() => done++);
    void view.refresh().then(() => done++);

    view.finish?.();
    await settle();
    assert.equal(view.isRefreshing, true);
    assert.equal(done, 0);

    view.finish?.();
    await settle();
    assert.equal(view.isRefreshing, false);
    assert.equal(done, 3);
    assert.deepEqual(view.data, [{ label: 'second' }]);
    assert.equal(view.loads, 2);
  });

  it('can refresh again after a load fails', async () => {
    reset();
    const view = new View({} as Container);
    const failed = view.refresh();
    view.finish?.(new Error('no'));
    await failed;
    assert.match(state.messages[0], /^Couldn't refresh the view: no$/);

    const refreshed = view.refresh();
    view.finish?.();
    await refreshed;
    assert.deepEqual(view.data, [{ label: 'first' }]);
  });
});

describe('the Agents view', () => {
  let project: Scratch;
  afterEach(() => project.remove());

  const show = (view: AgentsView, rows = view.getChildren() as TreeItem[], indent = ''): string[] =>
    rows.flatMap(row => [
      `${indent}${String(row.label)}: ${String(row.description)}`,
      ...show(view, view.getChildren(row as never) as TreeItem[], `${indent}  `),
    ]);

  it('shows old servers outside the project in a group of their own', async () => {
    const servers = { mcpServers: { 'mcp-wcai-http': oldServer, other } };
    project = await scratch({
      'app/.cursor/mcp.json': servers,
      'home/.codeium/windsurf/mcp_config.json': servers,
      'home/.claude.json': servers,
    });
    openFolders(project.path('app'));
    const view = new AgentsView(project.container);
    await view.refresh();

    const rows = show(view);
    assert.ok(rows.includes('Grok Build (formerly Cursor): old entry'));
    assert.deepEqual(rows.slice(-3), [
      'Home folder: old 1.2.1 entries',
      '  Claude Code: mcp-wcai-http in .claude.json',
      '  Devin Desktop (formerly Windsurf): mcp-wcai-http in mcp_config.json',
    ]);

    const group = (view.getChildren() as TreeItem[]).at(-1)!;
    const [byHand, windsurf] = view.getChildren(group) as TreeItem[];
    // What the trash icon's `when` clause looks for.
    assert.equal(windsurf.contextValue, 'agent-legacy');
    assert.match(String(byHand.tooltip), /by hand/);
    view.dispose();
  });

  it('cleans up the file of the row whose trash icon is clicked', async () => {
    const servers = { mcpServers: { 'mcp-wcai-http': oldServer, other } };
    project = await scratch({
      'app/.cursor/mcp.json': servers,
      'home/.codeium/windsurf/mcp_config.json': servers,
      'home/.cursor/mcp.json': servers,
    });
    openFolders(project.path('app'));
    const view = new AgentsView(project.container);
    Object.assign(project.container, { agentsView: view });
    await view.refresh();

    const [, windsurf] = (view.getChildren() as UserConfigsNode[]).at(-1)!.children;
    assert.equal(windsurf.label, 'Devin Desktop (formerly Windsurf)');
    await new CleanUpFileCommand(project.container).execute(windsurf);
    assert.match(state.messages[0], /^Removed 1 old entry/);
    assert.deepEqual(await project.read('home/.codeium/windsurf/mcp_config.json'), { mcpServers: { other } });
    assert.deepEqual(await project.read('home/.cursor/mcp.json'), servers);

    await view.refresh();
    assert.deepEqual(show(view).slice(-2), [
      'Home folder: old 1.2.1 entries',
      '  Grok Build (formerly Cursor): mcp-wcai-http in mcp.json',
    ]);
    view.dispose();
  });

  it('keeps offering the steps left after a clean-up, without full paths', async () => {
    const servers = { mcpServers: { 'mcp-wcai-http': oldServer } };
    project = await scratch({
      'app/.cursor/mcp.json': servers,
      'home/.codeium/windsurf/mcp_config.json': servers,
    });
    openFolders(project.path('app'));
    Object.assign(project.container, { agentsView: { refresh: () => {} } });
    state.press = ['Copy Config', 'Show Backup'];
    await new McpCleanUpCommand(project.container).execute();
    await new Promise(resolve => setTimeout(resolve, 20));

    assert.deepEqual(state.messages, [
      'Removed 2 old entries, and kept a copy. Next, set up your agents again, and copy the config for Devin Desktop (formerly Windsurf).',
      'Copied. Paste it into the MCP settings of Devin Desktop (formerly Windsurf). Next, set up your agents again.',
      'The old entries are gone. Next, set up your agents again.',
    ]);
    assert.match(state.clipboard, /"--root"/);
    assert.deepEqual(
      state.commands.map(c => c.command),
      ['revealFileInOS'],
    );
  });

  it("says what a clean-up did in a remote window, where the backup can't be shown", async () => {
    project = await scratch({ 'app/.vscode/mcp.json': { servers: { 'mcp-wcai-http': oldServer } } });
    openFolders(project.path('app'));
    Object.assign(project.container, { agentsView: { refresh: () => {} } });
    state.remoteName = 'wsl';
    await new McpCleanUpCommand(project.container).execute();
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(state.messages.length, 1);
    const copies = Uri.file(project.path('user', 'globalStorage', 'wcai', 'backups')).fsPath;
    assert.ok(state.messages[0].startsWith(`Removed 1 old entry. The original is in ${copies}`), state.messages[0]);
  });

  it("copies the backup's path in a remote window", async () => {
    project = await scratch({ 'app/.vscode/mcp.json': { servers: { 'mcp-wcai-http': oldServer } } });
    openFolders(project.path('app'));
    Object.assign(project.container, { agentsView: { refresh: () => {} } });
    state.remoteName = 'wsl';
    state.press = ['Copy Backup Path'];
    await new McpCleanUpCommand(project.container).execute();
    await new Promise(resolve => setTimeout(resolve, 20));
    const copies = Uri.file(project.path('user', 'globalStorage', 'wcai', 'backups')).fsPath;
    assert.ok(state.clipboard.startsWith(copies), state.clipboard);
  });

  it("checks everything from the view's menu, even with an old entry's row focused", async () => {
    const servers = { mcpServers: { 'mcp-wcai-http': oldServer } };
    project = await scratch({ 'app/.mcp.json': servers, 'app/.cursor/mcp.json': servers });
    openFolders(project.path('app'));
    Object.assign(project.container, { agentsView: { refresh: () => {} } });
    const command = new McpCleanUpCommand(project.container);
    const view = new AgentsView(project.container);
    await view.refresh();
    const claude = (view.getChildren() as AgentNode[]).find(n => n.label === 'Claude Code')!;
    await run('wcai.mcp.cleanUp', claude.children[0]);
    assert.match(state.messages[0], /^Removed 2 old entries/);
    command.dispose();
    view.dispose();
  });

  it('gives each row its own id when a file has the same old server twice', async () => {
    const twice = { mcpServers: { 'mcp-wcai-http': oldServer }, servers: { 'mcp-wcai-http': oldServer } };
    project = await scratch({ 'app/.cursor/mcp.json': twice, 'home/.cursor/mcp.json': twice });
    openFolders(project.path('app'));
    const view = new AgentsView(project.container);
    await view.refresh();

    const ids = (view.getChildren() as TreeItem[])
      .flatMap(row => view.getChildren(row as never) as TreeItem[])
      .filter(row => row.contextValue === 'agent-legacy')
      .map(row => row.id);
    assert.equal(ids.length, 4);
    assert.equal(new Set(ids).size, 4);
    view.dispose();
  });

  it('lists the agents each project uses, and the rest in a collapsed row', async () => {
    project = await scratch({
      'none/package.json': {},
      'some/CLAUDE.md': '# Rules',
      'some/.cursor/mcp.json': { mcpServers: { 'mcp-wcai-http': oldServer } },
      'some/.kiro/settings/mcp.json': { mcpServers: { wcai: other } },
      'all/GEMINI.md': '',
      'all/.claude/settings.json': {},
      'all/.cursor/rules.md': '',
      'all/.codex/config.toml': '',
      'all/.kiro/steering.md': '',
    });
    openFolders(project.path('none'));
    const view = new AgentsView(project.container);
    await view.refresh();
    const none = [
      'GitHub Copilot: registered',
      'Claude Code: not set up',
      'Other supported agents: undefined',
      '  Grok Build (formerly Cursor): not set up',
      '  Codex: not set up',
      '  Gemini CLI: not set up',
      '  Kiro: not set up',
    ];
    assert.deepEqual(show(view), none);
    const others = (view.getChildren() as TreeItem[])[2];
    assert.equal(others.collapsibleState, 1);
    // What the Set Up action's `when` clause looks for.
    const [cursor] = view.getChildren(others) as TreeItem[];
    assert.equal(cursor.contextValue, 'agent-unconfigured');

    openFolders(project.path('none'), project.path('some'), project.path('all'));
    await view.refresh();
    const [first, second, third] = (view.getChildren() as TreeItem[]).map(folder =>
      show(view, view.getChildren(folder as never) as TreeItem[]),
    );
    assert.deepEqual(first, none);
    assert.deepEqual(second, [
      'GitHub Copilot: registered',
      'Claude Code: not set up',
      'Grok Build (formerly Cursor): old entry',
      '  Old 1.2.1 entry: mcp-wcai-http',
      'Kiro: set up',
      'Other supported agents: undefined',
      '  Codex: not set up',
      '  Gemini CLI: not set up',
    ]);
    assert.equal(third.length, 6);
    assert.ok(third.every(row => !row.startsWith('Other')));
    view.dispose();
  });

  it("shows a config that can't be read, and the other agents", async () => {
    project = await scratch({
      'app/.cursor/mcp.json/folder.txt': '',
      'app/.mcp.json': { mcpServers: { wcai: other } },
    });
    openFolders(project.path('app'));
    const view = new AgentsView(project.container);
    await view.refresh();
    assert.deepEqual(show(view).slice(0, 3), [
      'GitHub Copilot: registered',
      'Claude Code: set up',
      "Grok Build (formerly Cursor): can't be read",
    ]);
    assert.deepEqual(state.messages, []);
    view.dispose();
  });

  it('says which files setting up an agent writes', async () => {
    project = await scratch({ 'one/package.json': {}, 'two/CLAUDE.md': '' });
    openFolders(project.path('one'), project.path('two'));
    const view = new AgentsView(project.container);
    await view.refresh();
    const hovers = (view.getChildren() as AgentFolderNode[]).map(f => f.children[1].tooltip);
    assert.deepEqual(hovers, [
      'Not set up yet. Click + to add the wcai server to .mcp.json, and instructions to AGENTS.md.',
      'Not set up yet. Click + to add the wcai server to .mcp.json, and instructions to AGENTS.md and CLAUDE.md.',
    ]);
    view.dispose();
  });

  it("shows a config that isn't valid JSON as one that can't be read, and opens it", async () => {
    project = await scratch({ 'app/.mcp.json': '{ "mcpServers": ' });
    openFolders(project.path('app'));
    const view = new AgentsView(project.container);
    await view.refresh();
    const claude = (view.getChildren() as TreeItem[])[1];
    assert.equal(claude.description, "can't be read");
    assert.match(String(claude.tooltip), /^\.mcp\.json can't be read.*JSON/);
    // What the Open Config action's `when` clause looks for.
    assert.equal(claude.contextValue, 'agent-unreadable');
    assert.equal(claude.command?.command, 'vscode.open');
    view.dispose();
  });

  it('shows no group when nothing old is left', async () => {
    project = await scratch({ 'app/package.json': {}, 'home/.cursor/mcp.json': { mcpServers: { other } } });
    openFolders(project.path('app'));
    const view = new AgentsView(project.container);
    await view.refresh();
    assert.equal(show(view).at(-1), '  Kiro: not set up');
    view.dispose();
  });
});

describe('package.json', () => {
  const { displayName, contributes } = JSON.parse(readFileSync('package.json', 'utf8')) as {
    displayName: string;
    contributes: {
      commands: { command: string; category?: string }[];
      menus: Record<string, { command: string; when: string; group: string }[]>;
    };
  };

  it("lists the commands under the extension's name", () => {
    const categories = contributes.commands.map(c => c.category).filter(c => c != null);
    assert.deepEqual([...new Set(categories)], [displayName]);
  });

  it('has menus only for commands it declares, and registers them all', () => {
    const declared = contributes.commands.map(c => c.command);
    const inMenus = Object.values(contributes.menus).flatMap(items => items.map(i => i.command));
    assert.deepEqual(
      inMenus.filter(c => !declared.includes(c)),
      [],
    );
    const sources = readdirSync('src/commands').map(file => readFileSync(`src/commands/${file}`, 'utf8'));
    assert.deepEqual(
      declared.filter(c => !sources.some(source => source.includes(`'${c}'`))),
      [],
    );
  });

  it("has the clean-up in the Agents view's menu", () => {
    const item = contributes.menus['view/title'].find(m => m.command === 'wcai.mcp.cleanUp');
    assert.equal(item?.when, 'view == wcai.views.agents');
    assert.doesNotMatch(item.group, /navigation/);
  });
});
