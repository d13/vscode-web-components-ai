import './support/setup';
import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import type { ExtensionContext, McpStdioServerDefinition } from 'vscode';
import { ConfigurationTarget, Uri, workspace } from 'vscode';
import { copyMcpConfig } from '../../src/commands/mcp-information';
import { McpDefinitionProvider } from '../../src/mcp/definition-provider';
import { Configuration } from '../../src/system/configuration';
import type { Scratch } from './support/project';
import { scratch } from './support/project';
import { openFolders, state } from './support/vscode';

let project: Scratch;
beforeEach(async () => {
  project = await scratch();
});
afterEach(() => project.remove());

describe("VS Code's MCP server", () => {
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
