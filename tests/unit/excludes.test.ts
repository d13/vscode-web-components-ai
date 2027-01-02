import './support/setup';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { beforeEach, describe, it } from 'node:test';
import { Uri, workspace } from 'vscode';
import type { Discovery, ManifestSource } from '@wc-ai/core';
import { excludeLibrary, findExcludedLibraries, getExcludes, includeLibrary } from '../../src/cem/excludes';
import { openFolders, reset, state } from './support/vscode';

const uri = (path: string) => Uri.file(resolve('/work', path)).toString();
const section = 'wcai.manifests.exclude';

/** `shared` is installed in both folders, `own` is a manifest with no package in `one`. */
function discovery(): Discovery {
  const shared = uri('one/node_modules/shared/cem.json');
  const own = uri('one/custom-elements.json');
  const source = (manifest: string, folder: string, packageName?: string): ManifestSource => ({
    uri: manifest,
    folder: `${uri(folder)}/`,
    packageName,
    isLocal: packageName == null,
  });
  return {
    manifests: [shared, own],
    sources: new Map([
      [shared, [source(shared, 'one', 'shared'), source(shared, 'two', 'shared')]],
      [own, [source(own, 'one')]],
    ]),
    links: new Map([[shared, [uri('two/node_modules/shared/cem.json')]]]),
    excluded: [],
    uninstalledFolders: [],
    installFolders: new Map(),
    hasUnconfirmed: false,
  };
}
const [shared, own] = discovery().manifests;
const open = (...names: string[]) => openFolders(...names.map(n => resolve('/work', n)));

describe('excludes', () => {
  beforeEach(reset);

  it("adds up the user's and the project's, and makes the project's portable", () => {
    open('one');
    state.global[section] = ['mine'];
    state.workspace[section] = ['mine', 'theirs', 'file:///elsewhere/node_modules/@acme/ui/cem.json'];
    assert.deepEqual(getExcludes(workspace.workspaceFolders![0]), ['mine', 'theirs', '@acme/ui']);
  });

  it("writes to the project's settings, or the user's, once", async () => {
    open('one');
    const found = discovery();
    for (let i = 0; i < 2; i++) {
      await excludeLibrary(found, shared, 'project');
      await excludeLibrary(found, own, 'project');
    }
    assert.deepEqual(state.workspace, { [section]: ['shared', 'custom-elements.json'] });
    assert.deepEqual(
      [...findExcludedLibraries(found)],
      [
        [shared, 'project'],
        [own, 'project'],
      ],
    );

    reset();
    open('one');
    for (let i = 0; i < 2; i++) await excludeLibrary(found, shared, 'user');
    assert.deepEqual(state.global, { [section]: [shared] });
    assert.deepEqual(state.workspace, {});
    assert.deepEqual([...findExcludedLibraries(found)], [[shared, 'user']]);
  });

  it('writes to each folder that has the library in a multi-root workspace', async () => {
    open('one', 'two');
    const found = discovery();
    await excludeLibrary(found, shared, 'project');
    assert.deepEqual(state.folder, {
      [uri('one')]: { [section]: ['shared'] },
      [uri('two')]: { [section]: ['shared'] },
    });
    assert.deepEqual([...findExcludedLibraries(found)], [[shared, 'project']]);

    // Still used by the other folder, whose server returns it.
    delete state.folder[uri('two')];
    assert.deepEqual([...findExcludedLibraries(found)], []);
  });

  it('includes a library again wherever it was excluded, and keeps the other entries', async () => {
    open('one', 'two');
    state.global[section] = [shared, 'other'];
    state.workspace[section] = ['shared'];
    state.folder = { [uri('one')]: { [section]: ['node_modules/shared/cem.json', 'custom-elements.json'] } };
    const found = discovery();
    assert.equal(findExcludedLibraries(found).size, 2);

    await includeLibrary(found, shared);
    assert.deepEqual(state.global, { [section]: ['other'] });
    assert.deepEqual(state.workspace, {});
    assert.deepEqual(state.folder, { [uri('one')]: { [section]: ['custom-elements.json'] } });
    assert.deepEqual([...findExcludedLibraries(found).keys()], [own]);
  });
});
