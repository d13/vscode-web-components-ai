import './support/setup';
import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { Uri } from 'vscode';
import type { OldItem } from '../../src/mcp/legacy';
import { findOldItems, findOldUserItems, hasOldServers, rememberOldServer, removeOldItems } from '../../src/mcp/legacy';
import type { Scratch } from './support/project';
import { oldServer, other, scratch } from './support/project';
import { state, openFolders } from './support/vscode';

const servers = { mcpServers: { 'mcp-wcai-http': oldServer, other } };
const cleaned = { mcpServers: { other } };
const summary = (items: OldItem[]) => items.map(i => `${i.group} | ${i.agent} | ${i.name}`).sort();

describe('the clean-up', () => {
  let project: Scratch;
  afterEach(() => project.remove());

  /** Where the clean-up copies a file: its full path inside the backup folder. */
  const backupOf = (backup: string, file: string) => join(backup, file.replace(/^([a-z]):/i, '$1'));

  it('finds old servers in every open folder, the home folder, the user folder and settings', async () => {
    project = await scratch({
      'one/.cursor/mcp.json': servers,
      'two/.vscode/mcp.json': { servers: { 'mcp-wcai-sse': oldServer } },
      'home/.codeium/windsurf/mcp_config.json': { mcpServers: { mine: { serverUrl: oldServer.url }, other } },
      'home/.claude.json': servers,
      'user/mcp.json': { servers: { 'mcp-wcai-http': oldServer } },
    });
    openFolders(project.path('one'), project.path('two'));
    state.global = {
      'wcai.mcp.port': 4321,
      'amp.mcpServers': { 'mcp-wcai-http': oldServer },
      'augment.advanced': { mcpServers: { 'mcp-wcai-sse': oldServer } },
    };

    const items = await findOldItems(project.container);
    assert.deepEqual(summary(items), [
      'Code user data | VS Code | mcp-wcai-http',
      'Home folder | Claude Code | mcp-wcai-http',
      'Home folder | Devin Desktop (formerly Windsurf) | mine',
      'User settings | Amp | mcp-wcai-http',
      'User settings | Augment | mcp-wcai-sse',
      'User settings | Old setting | wcai.mcp.port',
      'one | Grok Build (formerly Cursor) | mcp-wcai-http',
      'two | VS Code | mcp-wcai-sse',
    ]);
    assert.deepEqual(
      items.filter(i => i.manual != null).map(i => i.agent),
      ['Claude Code'],
    );

    const file = project.path('one/.cursor/mcp.json');
    assert.deepEqual(summary(await findOldItems(project.container, file)), [
      'one | Grok Build (formerly Cursor) | mcp-wcai-http',
    ]);
  });

  it('finds only the servers outside the open folders for the Agents view', async () => {
    project = await scratch({
      'app/.cursor/mcp.json': servers,
      'home/.cursor/mcp.json': servers,
      'user/globalStorage/saoudrizwan.claude-dev/settings/cline_mcp_settings.json': servers,
    });
    openFolders(project.path('app'));
    assert.deepEqual(summary(await findOldUserItems(project.container)), [
      'Code user data | Cline | mcp-wcai-http',
      'Home folder | Grok Build (formerly Cursor) | mcp-wcai-http',
    ]);

    state.remoteName = 'wsl';
    const groups = (await findOldUserItems(project.container)).map(i => i.group);
    assert.ok(groups.includes('Home folder on the remote machine (wsl)'));

    openFolders(project.path('home'));
    assert.deepEqual(summary(await findOldUserItems(project.container)), ['Code user data | Cline | mcp-wcai-http']);
  });

  it('counts servers, not leftover settings, as something to clean up', async () => {
    project = await scratch({ 'app/package.json': {} });
    openFolders(project.path('app'));
    state.global = { 'wcai.mcp.port': 4321, 'wcai.mcp.host': '127.0.0.1' };
    assert.equal(await hasOldServers(project.container), false);

    state.global['amp.mcpServers'] = { mine: oldServer };
    assert.equal(await hasOldServers(project.container), true);
  });

  it('copies each file and setting before removing the old servers from it', async () => {
    project = await scratch({ 'app/.cursor/mcp.json': servers, 'home/.cursor/mcp.json': servers });
    openFolders(project.path('app'));
    state.global = {
      'wcai.mcp.port': 4321,
      'augment.advanced': { theme: 'dark', mcpServers: { mine: oldServer } },
      'amp.mcpServers': { mine: oldServer, other },
    };

    const result = await removeOldItems(project.container, await findOldItems(project.container));
    assert.equal(result.removed.length, 5);
    assert.deepEqual(result.failed, []);

    for (const file of ['app/.cursor/mcp.json', 'home/.cursor/mcp.json']) {
      assert.deepEqual(await project.read(file), cleaned);
      assert.deepEqual(JSON.parse(await readFile(backupOf(result.backup, project.path(file)), 'utf8')), servers);
    }
    assert.deepEqual(state.global, { 'augment.advanced': { theme: 'dark' }, 'amp.mcpServers': { other } });

    const settings = JSON.parse(await readFile(join(result.backup, 'settings.json'), 'utf8')) as object[];
    assert.deepEqual(settings, [
      { in: 'User settings', setting: 'amp.mcpServers', value: { mine: oldServer, other } },
      {
        in: 'User settings',
        setting: 'augment.advanced',
        value: { theme: 'dark', mcpServers: { mine: oldServer } },
      },
      { in: 'User settings', setting: 'wcai.mcp.port', value: 4321 },
    ]);
    if (process.platform !== 'win32') assert.equal((await stat(result.backup)).mode & 0o777, 0o700);
  });

  it('removes only the items it is given, from the folder they are in', async () => {
    project = await scratch({ 'one/.cursor/mcp.json': servers, 'two/.cursor/mcp.json': servers });
    openFolders(project.path('one'), project.path('two'));
    const uri = (name: string) => Uri.file(project.path(name)).toString();
    state.folder = { [uri('one')]: { 'wcai.mcp.port': 1111 }, [uri('two')]: { 'wcai.mcp.port': 2222 } };
    state.workspace = { 'wcai.mcp.host': 'localhost' };

    const items = await findOldItems(project.container);
    assert.deepEqual(summary(items), [
      'Workspace settings | Old setting | wcai.mcp.host',
      'one settings | Old setting | wcai.mcp.port',
      'one | Grok Build (formerly Cursor) | mcp-wcai-http',
      'two settings | Old setting | wcai.mcp.port',
      'two | Grok Build (formerly Cursor) | mcp-wcai-http',
    ]);

    const inTwo = items.filter(i => i.group.startsWith('two'));
    assert.equal((await removeOldItems(project.container, inTwo)).removed.length, 2);
    assert.deepEqual(await project.read('one/.cursor/mcp.json'), servers);
    assert.deepEqual(await project.read('two/.cursor/mcp.json'), cleaned);
    assert.deepEqual(state.folder, { [uri('one')]: { 'wcai.mcp.port': 1111 }, [uri('two')]: {} });
    assert.deepEqual(state.workspace, { 'wcai.mcp.host': 'localhost' });
  });

  // 1.2.1's guide named Claude Code's entry `sse-server`, a name other servers have too.
  const at = (port: number, path = 'sse') => ({ url: `http://127.0.0.1:${port}/${path}` });
  const claude = { mcpServers: { 'sse-server': at(4321), other } };
  const ran121 = () => project.container.storage.store('firstMcpStartRan' as never, true as never);

  it('still finds sse-server in the next project, but no other name, once the settings are gone', async () => {
    const mine = { mcpServers: { 'my-api': at(4321, 'mcp') } };
    project = await scratch({
      'one/.mcp.json': claude,
      'two/.mcp.json': claude,
      'two/.cursor/mcp.json': mine,
      'two/.gemini/settings.json': { mcpServers: { 'sse-server': at(9999) } },
      'two/.codex/config.toml': '[mcp_servers.sse-server]\nurl = "http://127.0.0.1:4321/sse"\n',
    });
    await ran121();
    state.global = { 'wcai.mcp.port': 4321 };
    openFolders(project.path('one'));
    await removeOldItems(project.container, await findOldItems(project.container));
    assert.deepEqual(state.global, {});
    assert.deepEqual(await project.read('one/.mcp.json'), cleaned);

    openFolders(project.path('two'));
    assert.equal(await hasOldServers(project.container), true);
    const items = await findOldItems(project.container);
    assert.deepEqual(summary(items), ['two | Claude Code | sse-server', 'two | Codex | sse-server']);
    assert.equal((await removeOldItems(project.container, items)).removed.length, 2);
    assert.deepEqual(await project.read('two/.mcp.json'), cleaned);
    assert.deepEqual(await project.read('two/.cursor/mcp.json'), mine);
  });

  it('finds any name at the old address while the settings are there', async () => {
    project = await scratch({ 'app/.mcp.json': { mcpServers: { mine: at(4321) } } });
    openFolders(project.path('app'));
    state.global = { 'wcai.mcp.port': 4321 };
    assert.deepEqual(summary(await findOldItems(project.container)), [
      'User settings | Old setting | wcai.mcp.port',
      'app | Claude Code | mine',
    ]);
  });

  it('remembers the address only where 1.2.1 ran', async () => {
    project = await scratch({ 'app/.mcp.json': claude });
    openFolders(project.path('app'));
    for (const ran of [false, true]) {
      if (ran) await ran121();
      state.workspace = { 'wcai.mcp.port': 4321 };
      await rememberOldServer(project.container);
      state.workspace = {};
      assert.deepEqual(summary(await findOldItems(project.container)), ran ? ['app | Claude Code | sse-server'] : []);
    }
  });

  it("reports what it couldn't remove and carries on", async () => {
    project = await scratch({ 'app/.cursor/mcp.json': servers });
    openFolders(project.path('app'));
    state.global = { 'amp.mcpServers': { 'mcp-wcai-http': oldServer } };
    state.undeclared = ['amp.mcpServers'];

    const { removed, failed } = await removeOldItems(project.container, await findOldItems(project.container));
    assert.deepEqual(summary(removed), ['app | Grok Build (formerly Cursor) | mcp-wcai-http']);
    assert.deepEqual(summary(failed), ['User settings | Amp | mcp-wcai-http']);
  });
});
