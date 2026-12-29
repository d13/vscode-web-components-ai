import './support/setup';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { env } from 'vscode';
import { supportsMcpDefinitionProvider } from '../../src/system/mcp';
import { scratch } from './support/project';

describe('the editor', () => {
  it("isn't given an MCP server when it's Devin Desktop or Grok Build, which ignore it", async () => {
    const project = await scratch({ 'product.json': { nameLong: 'Devin', applicationName: 'devin-desktop' } });
    Object.assign(env, { appName: 'Devin', appRoot: project.path() });

    assert.equal(await supportsMcpDefinitionProvider(), false);
    assert.equal(await supportsMcpDefinitionProvider('cursor'), false);
    assert.equal(await supportsMcpDefinitionProvider('code'), true);
    await project.remove();
  });

  it("isn't given an MCP server when it's Positron, which has no chat to use it", async () => {
    assert.equal(await supportsMcpDefinitionProvider('positron'), false);
  });
});
