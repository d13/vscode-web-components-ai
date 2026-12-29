import './support/setup';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { describe, it } from 'node:test';
import { Uri } from 'vscode';
import type { Container } from '../../src/container';
import { trackVersion } from '../../src/upgrade';
import { getUpgrade, nextMessage } from '../../src/upgrade.utils';
import { scratch } from './support/project';
import { state } from './support/vscode';

const nothing = { serverRan: false, hasSettings: false };

describe('getUpgrade', () => {
  it('treats nothing stored and no leftovers as a new install', () => {
    assert.deepEqual(getUpgrade('1.3.0', {}, nothing), { previousVersion: undefined, cleanUp: false, whatsNew: false });
  });

  it('detects 1.x from the flag 1.2.1 stored once its server ran', () => {
    const upgrade = getUpgrade('2.0.0', {}, { serverRan: true, hasSettings: false });
    assert.deepEqual(upgrade, { previousVersion: '1.2.1', cleanUp: true, whatsNew: true });
  });

  it("detects 1.x from 1.2.1's settings", () => {
    const upgrade = getUpgrade('1.3.0', {}, { serverRan: false, hasSettings: true });
    assert.deepEqual(upgrade, { previousVersion: '1.2.1', cleanUp: true, whatsNew: false });
  });

  it('ignores the leftovers once a version is stored', () => {
    const upgrade = getUpgrade('1.3.1', { preVersion: '1.3.0' }, { serverRan: true, hasSettings: true });
    assert.deepEqual(upgrade, { previousVersion: '1.3.0', cleanUp: false, whatsNew: false });
  });

  it('says nothing for an upgrade within 2.x', () => {
    const upgrade = getUpgrade('2.1.0', { version: '2.0.0', syncedVersion: '2.0.0' }, nothing);
    assert.deepEqual(upgrade, { previousVersion: '2.0.0', cleanUp: false, whatsNew: false });
  });

  it("shows what's new when the previews lead to 2.0", () => {
    const upgrade = getUpgrade('2.0.0', { preVersion: '1.3.4', version: '1.2.1' }, nothing);
    assert.deepEqual(upgrade, { previousVersion: '1.3.4', cleanUp: false, whatsNew: true });
  });

  it('says nothing on a downgrade', () => {
    const upgrade = getUpgrade('1.3.0', { version: '2.0.0', preVersion: '1.3.0' }, nothing);
    assert.deepEqual(upgrade, { previousVersion: '2.0.0', cleanUp: false, whatsNew: false });
  });

  it("follows the synced version for what's new and this machine's for the clean-up", () => {
    const upgrade = getUpgrade('2.0.0', { syncedVersion: '2.0.0' }, { serverRan: true, hasSettings: false });
    assert.deepEqual(upgrade, { previousVersion: '2.0.0', cleanUp: true, whatsNew: false });
  });

  it('treats a new machine with synced settings as new, not as an upgrade', () => {
    const upgrade = getUpgrade('2.0.0', { syncedVersion: '2.0.0' }, { serverRan: false, hasSettings: true });
    assert.equal(upgrade.cleanUp, false);
  });
});

describe('nextMessage', () => {
  it('offers the clean-up only when something still points at the old server', () => {
    assert.equal(nextMessage({ cleanUp: true, whatsNew: false }, false), undefined);
    assert.equal(nextMessage({ cleanUp: true, whatsNew: false }, true), 'cleanUp');
  });

  it("shows what's new when there is nothing to clean up", () => {
    assert.equal(nextMessage({ cleanUp: true, whatsNew: true }, false), 'whatsNew');
    assert.equal(nextMessage({ cleanUp: true, whatsNew: true }, true), 'cleanUp');
  });

  it('says nothing when nothing is pending', () => {
    assert.equal(nextMessage({ cleanUp: false, whatsNew: false }, true), undefined);
  });
});

describe("What's New", () => {
  // vsce packages CHANGELOG.md as changelog.md, and where case matters only one of the names opens.
  for (const name of ['changelog.md', 'CHANGELOG.md']) {
    it(`opens ${name}`, async () => {
      const project = await scratch({ [`extension/${name}`]: '# Change Log' });
      await project.container.storage.store('version', '1.2.1');
      state.press = ["What's New"];
      await trackVersion({
        context: {
          ...project.container.context,
          extension: { packageJSON: { version: '2.0.0' } },
          extensionUri: Uri.file(project.path('extension')),
          globalState: { setKeysForSync: () => {} },
        },
        prerelease: false,
        storage: project.container.storage,
        version: '2.0.0',
      } as unknown as Container);

      const preview = state.commands.find(c => c.command === 'markdown.showPreview');
      assert.equal(await readFile((preview?.args[0] as Uri).fsPath, 'utf8'), '# Change Log');
      await project.remove();
    });
  }
});

describe('starting up', () => {
  it("remembers 1.2.1's address before its settings can go", async () => {
    const project = await scratch({});
    state.global = { 'wcai.mcp.port': 4321, 'wcai.mcp.host': 'dev.local' };
    const { container } = project;
    await container.storage.store('firstMcpStartRan' as never, true as never);
    await trackVersion({
      ...container,
      context: { ...container.context, globalState: { setKeysForSync: () => {} } },
    } as unknown as Container);
    assert.deepEqual(container.storage.get('oldServer'), { ports: [4321], hosts: ['dev.local'] });
    await project.remove();
  });
});
