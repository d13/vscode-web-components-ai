import assert from 'node:assert/strict';
import { utimes, writeFile } from 'node:fs/promises';
import { afterEach, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { getComponentDetails, ManifestReader } from '../src/index.js';
import { manifest, nodeHost, writeTree } from './fixtures.js';

describe('ManifestReader', () => {
  let remove: (() => Promise<void>) | undefined;
  afterEach(async () => {
    await remove?.();
    remove = undefined;
  });

  async function reader() {
    const fixture = await writeTree({ 'custom-elements.json': manifest('wa-dialog', 'WaDialog', 'A modal dialog') });
    remove = fixture.remove;
    return new ManifestReader(nodeHost, new URL('custom-elements.json', fixture.folder).href);
  }

  it('lists components and finds them by tag and class name', async () => {
    const r = await reader();

    assert.deepEqual(
      (await r.getAllComponents()).map(c => c.tagName),
      ['wa-dialog'],
    );
    assert.equal((await r.getComponentByTagName('wa-dialog'))?.name, 'WaDialog');
    assert.equal((await r.getComponentByClassName('WaDialog'))?.tagName, 'wa-dialog');
    assert.equal(await r.getComponentByTagName('wa-missing'), undefined);
  });

  it('searches by tag, name and description', async () => {
    const r = await reader();

    assert.equal((await r.searchComponents('dialog')).length, 1);
    assert.equal((await r.searchComponents('modal')).length, 1);
    assert.equal((await r.searchComponents('modal button', 'all')).length, 0);
    assert.equal((await r.searchComponents('modal button', 'any')).length, 1);
    assert.equal((await r.searchComponents('wa-dialog', 'strict')).length, 1);
    assert.equal((await r.searchComponents('   ')).length, 0);
  });

  it('re-reads the manifest when it changes on disk', async () => {
    const r = await reader();
    assert.equal((await r.getAllComponents())[0].tagName, 'wa-dialog');

    const path = fileURLToPath(r.uri);
    await writeFile(path, JSON.stringify(manifest('wa-drawer', 'WaDrawer')));
    const later = new Date(Date.now() + 5_000);
    await utimes(path, later, later);

    assert.deepEqual(
      (await r.getAllComponents()).map(c => c.tagName),
      ['wa-drawer'],
    );
    assert.equal(await r.getComponentByTagName('wa-dialog'), undefined);
  });

  it('re-reads after invalidate even when the modification time is unchanged', async () => {
    const r = await reader();
    const path = fileURLToPath(r.uri);
    const fixed = new Date('2026-01-01T00:00:00Z');
    await utimes(path, fixed, fixed);
    assert.equal((await r.getAllComponents())[0].tagName, 'wa-dialog');

    await writeFile(path, JSON.stringify(manifest('wa-drawer', 'WaDrawer')));
    await utimes(path, fixed, fixed);

    assert.equal((await r.getAllComponents())[0].tagName, 'wa-dialog');
    r.invalidate();
    assert.equal((await r.getAllComponents())[0].tagName, 'wa-drawer');
  });

  it('returns nothing for a missing or invalid manifest, with a warning', async () => {
    const fixture = await writeTree({ 'custom-elements.json': '{ not json' });
    remove = fixture.remove;
    const warnings: string[] = [];
    const logger = { warn: (message: string) => warnings.push(message) };

    const invalid = new ManifestReader(nodeHost, new URL('custom-elements.json', fixture.folder).href, logger);
    const missing = new ManifestReader(nodeHost, new URL('missing.json', fixture.folder).href, logger);

    assert.deepEqual(await invalid.getAllComponents(), []);
    assert.deepEqual(await missing.getAllComponents(), []);
    assert.equal(warnings.length, 1);
  });
});

describe('getComponentDetails', () => {
  it('keeps public members and drops private ones', async () => {
    const fixture = await writeTree({ 'custom-elements.json': manifest('wa-dialog', 'WaDialog') });
    try {
      const r = new ManifestReader(nodeHost, new URL('custom-elements.json', fixture.folder).href);
      const component = await r.getComponentByTagName('wa-dialog');
      assert.ok(component);

      const names = (getComponentDetails(component, 'public').members ?? []).map(m => m.name).sort();
      assert.deepEqual(names, ['open', 'show']);
      assert.deepEqual(Object.keys(getComponentDetails(component, 'basic')).sort(), [
        'className',
        'customElement',
        'description',
        'name',
        'tagName',
      ]);
    } finally {
      await fixture.remove();
    }
  });
});
