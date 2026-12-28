import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { getUpgrade, nextMessage } from '../../src/upgrade.utils';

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
