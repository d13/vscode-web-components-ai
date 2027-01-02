import './support/setup';
import assert from 'node:assert/strict';
import { mkdir, rm } from 'node:fs/promises';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { Uri } from 'vscode';
import { ManifestLocationProvider } from '../../src/cem/locator';
import type { Scratch } from './support/project';
import { scratch } from './support/project';
import { openFolders, state } from './support/vscode';

describe('a package of a monorepo, opened on its own', () => {
  const realHome = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
  let project: Scratch;
  let locator: ManifestLocationProvider;
  beforeEach(async () => {
    project = await scratch({
      '.git/HEAD': '',
      'node_modules/ui/package.json': { name: 'ui', version: '1.0.0' },
      'node_modules/ui/custom-elements.json': {},
      'repo/.git/HEAD': '',
      'repo/packages/app/package.json': { name: 'app', dependencies: { ui: '^1.0.0' } },
      'repo/node_modules/ui/package.json': { name: 'ui', version: '1.0.0' },
      'repo/node_modules/ui/custom-elements.json': {},
    });
    Object.assign(process.env, { HOME: project.path(), USERPROFILE: project.path() });
    openFolders(project.path('repo', 'packages', 'app'));
  });
  afterEach(async () => {
    locator.dispose();
    for (const [name, value] of Object.entries(realHome)) {
      if (value != null) process.env[name] = value;
      else delete process.env[name];
    }
    await project.remove();
  });
  const uri = (...path: string[]) => Uri.file(project.path(...path)).toString();
  const found = async () => (await locator.locate({ force: true })).map(String);

  it("finds what's installed at the top of the repository, and watches for installs there", async () => {
    locator = new ManifestLocationProvider(project.container);
    assert.deepEqual(await found(), [uri('repo/node_modules/ui/custom-elements.json')]);
    assert.deepEqual(locator.getUninstalledDependencyFolders(), []);
    const watched = ['repo/packages/app/', 'repo/packages/', 'repo/'].map(f => uri(f));
    assert.deepEqual([...state.installWatchers.keys()], watched);

    const changed = () =>
      new Promise<string[]>(resolve => {
        const listener = locator.onDidChange(uris => {
          listener.dispose();
          resolve(uris.map(String));
        });
        state.installWatchers.get(uri('repo/'))?.();
      });
    await rm(project.path('repo/node_modules'), { recursive: true });
    assert.deepEqual(await changed(), []);
    assert.deepEqual(locator.getUninstalledDependencyFolders().map(String), [uri('repo/packages/app/')]);
    assert.deepEqual([...state.installWatchers.keys()], watched);
  });

  it("doesn't look in the home folder, even when it's in git", async () => {
    await rm(project.path('repo/.git'), { recursive: true });
    await mkdir(project.path('repo/packages/app/src'));
    locator = new ManifestLocationProvider(project.container);
    assert.deepEqual(await found(), []);
    assert.deepEqual([...state.installWatchers.keys()], [uri('repo/packages/app/')]);
  });
});
