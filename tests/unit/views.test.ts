import './support/setup';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { afterEach, describe, it } from 'node:test';
import type { TreeItem } from 'vscode';
import { McpCleanUpCommand } from '../../src/commands/mcp-clean-up';
import type { Container } from '../../src/container';
import type { UserConfigsNode } from '../../src/views/agentsView';
import { AgentsView } from '../../src/views/agentsView';
import { ViewBase } from '../../src/views/base';
import type { Scratch } from './support/project';
import { oldServer, other, scratch } from './support/project';
import { openFolders, reset, state } from './support/vscode';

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
    assert.ok(rows.includes('Cursor: .cursor/mcp.json'));
    assert.deepEqual(rows.slice(-3), [
      'Home folder: old 1.2.1 entries',
      '  Claude Code: mcp-wcai-http in .claude.json',
      '  Windsurf: mcp-wcai-http in mcp_config.json',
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
    assert.equal(windsurf.label, 'Windsurf');
    await new McpCleanUpCommand(project.container).execute(windsurf);
    assert.match(state.messages[0], /^Removed 1 old entry/);
    assert.deepEqual(await project.read('home/.codeium/windsurf/mcp_config.json'), { mcpServers: { other } });
    assert.deepEqual(await project.read('home/.cursor/mcp.json'), servers);

    await view.refresh();
    assert.deepEqual(show(view).slice(-2), ['Home folder: old 1.2.1 entries', '  Cursor: mcp-wcai-http in mcp.json']);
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
      .map(row => row.id);
    assert.equal(ids.length, 4);
    assert.equal(new Set(ids).size, 4);
    view.dispose();
  });

  it('shows no group when nothing old is left', async () => {
    project = await scratch({ 'app/package.json': {}, 'home/.cursor/mcp.json': { mcpServers: { other } } });
    openFolders(project.path('app'));
    const view = new AgentsView(project.container);
    await view.refresh();
    assert.equal(show(view).at(-1), 'Kiro: not set up');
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

  it("has the clean-up in the Agents view's menu", () => {
    const item = contributes.menus['view/title'].find(m => m.command === 'wcai.mcp.cleanUp');
    assert.equal(item?.when, 'view == wcai.views.agents');
    assert.doesNotMatch(item.group, /navigation/);
  });
});
