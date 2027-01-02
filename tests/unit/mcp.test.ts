import './support/setup';
import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import type { ExtensionContext, McpStdioServerDefinition } from 'vscode';
import { ConfigurationTarget, Uri, workspace } from 'vscode';
import { agentStatus } from '@wc-ai/cli/init';
import { copyMcpConfig } from '../../src/commands/mcp-information';
import { McpInstallCommand, SetUpAgentCommand } from '../../src/commands/mcp-install';
import { McpDefinitionProvider } from '../../src/mcp/definition-provider';
import { Configuration } from '../../src/system/configuration';
import { AgentNode } from '../../src/views/agentsView';
import type { Scratch } from './support/project';
import { other, scratch } from './support/project';
import { openFolders, run, state } from './support/vscode';

let project: Scratch;
beforeEach(async () => {
  project = await scratch();
});
afterEach(() => project.remove());

describe("VS Code's MCP server", () => {
  it('has the name Set Up Agents… gives it, so VS Code runs only one of them', () => {
    const provider = new McpDefinitionProvider(project.container);
    const labels = () => (provider.provideMcpServerDefinitions() as McpStdioServerDefinition[]).map(d => d.label);
    openFolders(project.path('one'));
    assert.deepEqual(labels(), ['wcai']);

    openFolders(project.path('one'), project.path('two'));
    assert.deepEqual(labels(), ['wcai (one)', 'wcai (two)']);

    openFolders(project.path('one/app'), project.path('two/App'), project.path('web'));
    assert.deepEqual(labels(), ['wcai (one/app)', 'wcai (two/App)', 'wcai (web)']);
    provider.dispose();
  });

  it('stays off jsDelivr in the folders whose settings say so', async () => {
    Configuration.configure({ subscriptions: [] } as unknown as ExtensionContext);
    openFolders(project.path('one'), project.path('two'));
    const provider = new McpDefinitionProvider(project.container);
    const args = () => (provider.provideMcpServerDefinitions() as McpStdioServerDefinition[]).map(d => d.args);
    let changes = 0;
    provider.onDidChangeMcpServerDefinitions(() => changes++);
    assert.ok(args().every(a => !a.includes('--offline')));

    const { uri } = workspace.workspaceFolders![1];
    await workspace.getConfiguration('wcai', uri).update('mcp.offline', true, ConfigurationTarget.WorkspaceFolder);
    assert.deepEqual(
      args().map(a => a.includes('--offline')),
      [false, true],
    );
    assert.equal(changes, 1);

    await workspace.getConfiguration('wcai').update('outputLevel', 'debug', ConfigurationTarget.Global);
    assert.equal(changes, 1);

    await workspace.getConfiguration('wcai').update('mcp.offline', true, ConfigurationTarget.Global);
    await workspace.getConfiguration('wcai', uri).update('mcp.offline', false, ConfigurationTarget.WorkspaceFolder);
    assert.deepEqual(
      args().map(a => a.includes('--offline')),
      [true, false],
    );
    provider.dispose();
  });
});

describe('Copy Config', () => {
  const copied = () =>
    (JSON.parse(state.clipboard) as { mcpServers: { wcai: { args: string[] } } }).mcpServers.wcai.args;

  it('says when --root is needed, and copies the config with it', async () => {
    openFolders(project.path('app'));
    await copyMcpConfig();
    assert.deepEqual(copied(), ['-y', '@wc-ai/cli', 'mcp']);
    assert.match(state.messages[0], /--root/);

    state.press = ['Copy with --root'];
    await copyMcpConfig();
    assert.deepEqual(copied(), ['-y', '@wc-ai/cli', 'mcp', '--root', Uri.file(project.path('app')).fsPath]);
  });

  it('leaves the folder to fill in when several are open', async () => {
    openFolders(project.path('one'), project.path('two'));
    state.press = ['Copy with --root'];
    await copyMcpConfig();
    assert.equal(copied().at(-1), '<project folder>');
  });
});

describe('Set Up Agents…', () => {
  /** Runs the command, and waits for what the button pressed on its message does. */
  const setUp = async (row?: AgentNode) => {
    const isDone = await (row != null
      ? new SetUpAgentCommand(project.container).execute(row)
      : new McpInstallCommand(project.container).execute());
    await new Promise(resolve => setImmediate(resolve));
    return isDone;
  };

  it('says beforehand which instruction files it writes', async () => {
    project = await scratch({ 'app/package.json': {} });
    openFolders(project.path('app'));
    await setUp();
    assert.match(state.picks[0].placeHolder ?? '', /instructions to AGENTS\.md$/);
    assert.equal(state.picks[0].title, 'Set Up Agents in app');

    project = await scratch({ 'app/CLAUDE.md': '' });
    openFolders(project.path('app'));
    await setUp();
    assert.match(state.picks[0].placeHolder ?? '', /instructions to AGENTS\.md and CLAUDE\.md$/);
  });

  it("sets up the agent whose + is clicked, in its row's folder, without asking", async () => {
    project = await scratch({ 'one/package.json': {}, 'two/CLAUDE.md': '# Rules\n' });
    openFolders(project.path('one'), project.path('two'));
    const [status] = await agentStatus(project.path('two'));
    await setUp(new AgentNode(workspace.workspaceFolders![1], status));

    assert.deepEqual(state.picks, []);
    assert.match(
      state.messages[0],
      /^Set up Claude Code\. Created \.mcp\.json and AGENTS\.md\. Updated CLAUDE\.md\. Claude Code will ask/,
    );
    await project.read('two/.mcp.json');
    await assert.rejects(project.read('one/.mcp.json'));
  });

  // Without a button, VS Code shows only the message's first line.
  it('offers to open the files it wrote', async () => {
    project = await scratch({ 'app/package.json': {} });
    openFolders(project.path('app'));
    state.press = ['Open Files'];
    await setUp();
    assert.deepEqual(
      state.commands.map(c => c.command),
      ['vscode.open', 'vscode.open'],
    );
  });

  // VS Code passes the focused row to the buttons in a view's title too.
  it("shows the list from the view's title, even with an agent's row focused", async () => {
    project = await scratch({ 'app/CLAUDE.md': '', 'app/.gemini/x': '' });
    openFolders(project.path('app'));
    const command = new McpInstallCommand(project.container);
    const gemini = (await agentStatus(project.path('app'))).find(s => s.id === 'gemini')!;
    await run('wcai.mcp.install', new AgentNode(workspace.workspaceFolders![0], gemini));
    assert.equal(state.picks.length, 1);
    await project.read('app/.mcp.json');
    command.dispose();
  });

  it("opens a config that isn't valid JSON, and leaves AGENTS.md out", async () => {
    project = await scratch({ 'app/.mcp.json': '{ "mcpServers": ' });
    openFolders(project.path('app'));
    state.press = ['Open File'];
    await setUp();
    assert.match(state.messages[0], /^Couldn't update \.mcp\.json, which isn't valid JSON\. Fix it first\./);
    assert.match(state.messages[0], /No agent was set up, so AGENTS\.md wasn't changed\./);
    assert.deepEqual(
      state.commands.map(c => c.command),
      ['vscode.open'],
    );
  });
  it("says what it set up, and what it couldn't change and why", async () => {
    project = await scratch({
      'app/.mcp.json': { mcpServers: { other } },
      'app/.cursor/mcp.json': '{ // mine\n "mcpServers": {} }',
      'app/AGENTS.md': Buffer.from('\ufeff# Rules\r\n', 'utf16le'),
    });
    openFolders(project.path('app'));
    await setUp();

    const [message] = state.messages;
    assert.match(message, /Updated \.mcp\.json\./);
    assert.match(message, /Couldn't update \.cursor[\\/]mcp\.json, which .*by hand/);
    assert.match(message, /Couldn't update AGENTS\.md, which isn't saved as UTF-8/);
    assert.deepEqual(Object.keys(((await project.read('app/.mcp.json')) as { mcpServers: object }).mcpServers), [
      'other',
      'wcai',
    ]);
  });

  it('says the agent will ask for approval, only when it added the server', async () => {
    project = await scratch({ 'app/.mcp.json': { mcpServers: { other } } });
    openFolders(project.path('app'));
    await setUp();
    assert.match(
      state.messages[0],
      /^Set up Claude Code\. Created AGENTS\.md\. Updated \.mcp\.json\. Claude Code will ask you to approve the wcai server/,
    );

    await setUp();
    assert.equal(state.messages[1], 'Claude Code was already set up.');
  });

  it('says to turn the server on in Grok Build, and opens the guide for more', async () => {
    const guide = 'https://github.com/d13/vscode-web-components-ai/blob/main/docs/configure-mcp.md#grok-build';
    project = await scratch({ 'app/.git/HEAD': '', 'app/packages/a/.cursor/rules.md': '' });
    openFolders(project.path('app/packages/a'));
    state.press = ['Open Guide'];
    await setUp();
    assert.match(state.messages[0], /In Grok Build, open Customize > MCPs and turn on wcai\./);
    assert.doesNotMatch(state.messages[0], /approve|cursor-agent/);
    assert.deepEqual(state.opened, [guide]);

    project = await scratch({ 'app/.cursor/mcp.json': '{ // mine\n}' });
    openFolders(project.path('app'));
    state.press = ['Open Guide'];
    await setUp();
    assert.match(
      state.messages[0],
      /Once you've added wcai to \.cursor\/mcp\.json, turn it on in Grok Build under Customize > MCPs\./,
    );
    assert.deepEqual(state.opened, [guide]);
  });

  it('says which old servers it left, and offers to clean them up', async () => {
    const old = { mcpServers: { 'sse-server': { url: 'http://127.0.0.1:4321/sse' } } };
    project = await scratch({ 'app/.mcp.json': old, 'home/.cursor/mcp.json': old });
    openFolders(project.path('app'));
    state.global = { 'wcai.mcp.port': 4321 };
    state.press = ['Clean Up Old Setup…'];
    await setUp();
    assert.match(state.messages[0], /sse-server in \.mcp\.json still points at the old 1\.2\.1 server\./);
    assert.ok(state.commands.some(c => c.command === 'wcai.mcp.cleanUp'));
  });

  it('only counts the files when old servers are left in several, and leaves out the guide', async () => {
    const old = { mcpServers: { 'sse-server': { url: 'http://127.0.0.1:4321/sse' } } };
    project = await scratch({ 'app/.mcp.json': old, 'app/.cursor/mcp.json': old, 'app/.gemini/settings.json': old });
    openFolders(project.path('app'));
    state.global = { 'wcai.mcp.port': 4321 };
    state.press = ['Open Guide'];
    await setUp();
    assert.match(state.messages[0], /Old 1\.2\.1 entries remain in 3 files\./);
    assert.match(state.messages[0], /In Grok Build, open Customize > MCPs/);
    assert.deepEqual(state.opened, []);
  });

  it('still says what it did when it fails to look for old servers', async () => {
    project = await scratch({ 'app/.mcp.json': {} });
    openFolders(project.path('app'));
    project.container.storage.get = () => {
      throw new Error('no storage');
    };
    await setUp();
    assert.match(state.messages[0], /^Set up Claude Code/);
  });

  it('names only the agents that will ask for approval', async () => {
    const configured = { mcpServers: { wcai: other } };
    project = await scratch({ 'app/.cursor/mcp.json': configured, 'app/.mcp.json': {}, 'app/.codex/config.toml': '' });
    openFolders(project.path('app'));
    await setUp();
    assert.match(state.messages[0], / Claude Code and Codex will ask you to approve the wcai server/);
    assert.doesNotMatch(state.messages[0], /turn on/);
  });

  it("opens the files that aren't UTF-8", async () => {
    const text = Buffer.from('\ufeff# Rules\r\n', 'utf16le');
    project = await scratch({ 'app/.mcp.json': '{}', 'app/AGENTS.md': text, 'app/CLAUDE.md': text });
    openFolders(project.path('app'));
    state.press = ['Open Files'];
    await setUp();

    assert.match(state.messages[0], /Couldn't update AGENTS\.md and CLAUDE\.md, which aren't saved as UTF-8/);
    assert.deepEqual(state.press, []);
  });
});
