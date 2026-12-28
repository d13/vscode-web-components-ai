import './support/setup';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { afterEach, describe, it } from 'node:test';
import type { TreeItem } from 'vscode';
import { AgentsView } from '../../src/views/agentsView';
import type { Scratch } from './support/project';
import { oldServer, other, scratch } from './support/project';
import { openFolders } from './support/vscode';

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
