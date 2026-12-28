import './support/setup';
import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { Uri } from 'vscode';
import { copyMcpConfig } from '../../src/commands/mcp-information';
import type { Scratch } from './support/project';
import { scratch } from './support/project';
import { openFolders, state } from './support/vscode';

let project: Scratch;
beforeEach(async () => {
  project = await scratch();
});
afterEach(() => project.remove());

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
