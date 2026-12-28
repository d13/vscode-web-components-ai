import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { discoverManifests, findExcluded, Project } from '../src/index.js';
import type { Tree } from './fixtures.js';
import { manifest, nodeHost, writeTree } from './fixtures.js';

describe('discoverManifests', () => {
  let remove: (() => Promise<void>) | undefined;
  afterEach(async () => {
    await remove?.();
    remove = undefined;
  });

  async function discover(tree: Tree, warnings?: string[]) {
    const fixture = await writeTree(tree);
    remove = fixture.remove;
    const logger = { warn: (message: string) => warnings?.push(message) };
    const discovery = await discoverManifests(nodeHost, [fixture.folder], { logger });
    assert.ok(discovery);
    const relative = (uri: string) => uri.slice(fixture.folder.length);
    return { discovery, folder: fixture.folder, manifests: discovery.manifests.map(relative), relative };
  }

  it("finds the project's own manifest from its customElements field", async () => {
    const { manifests, discovery } = await discover({
      'package.json': { name: 'app', customElements: 'dist/custom-elements.json' },
      'dist/custom-elements.json': manifest('my-app', 'MyApp'),
    });

    assert.deepEqual(manifests, ['dist/custom-elements.json']);
    const [source] = discovery.sources.get(discovery.manifests[0]) ?? [];
    assert.equal(source.isLocal, true);
    assert.equal(source.packageName, 'app');
  });

  it("finds dependencies' manifests in node_modules", async () => {
    const { manifests, discovery } = await discover({
      'package.json': { name: 'app', dependencies: { lib: '^1.0.0' } },
      'node_modules/lib/package.json': { name: 'lib', customElements: 'custom-elements.json' },
      'node_modules/lib/custom-elements.json': manifest('lib-button', 'LibButton'),
    });

    assert.deepEqual(manifests, ['node_modules/lib/custom-elements.json']);
    const [source] = discovery.sources.get(discovery.manifests[0]) ?? [];
    assert.equal(source.isLocal, false);
    assert.equal(source.packageName, 'lib');
  });

  it('finds dependencies hoisted to a parent node_modules', async () => {
    const { manifests } = await discover({
      'package.json': { name: 'monorepo', private: true },
      'packages/app/package.json': { name: 'app', dependencies: { '@scope/lib': '^1.0.0' } },
      'node_modules/@scope/lib/package.json': { name: '@scope/lib', customElements: 'custom-elements.json' },
      'node_modules/@scope/lib/custom-elements.json': manifest('lib-button', 'LibButton'),
    });

    assert.deepEqual(manifests, ['node_modules/@scope/lib/custom-elements.json']);
  });

  it('lists a manifest once when several packages depend on it', async () => {
    const { manifests, discovery } = await discover({
      'packages/a/package.json': { name: 'a', dependencies: { lib: '^1.0.0' } },
      'packages/b/package.json': { name: 'b', dependencies: { lib: '^1.0.0' } },
      'node_modules/lib/package.json': { name: 'lib', customElements: 'custom-elements.json' },
      'node_modules/lib/custom-elements.json': manifest('lib-button', 'LibButton'),
    });

    assert.deepEqual(manifests, ['node_modules/lib/custom-elements.json']);
    assert.equal(discovery.sources.get(discovery.manifests[0])?.length, 1);
  });

  it('lists one manifest for the same package version installed at several paths, as pnpm links them', async () => {
    const lib = (version: string) => ({ name: 'lib', version, customElements: 'custom-elements.json' });
    const { manifests, discovery } = await discover({
      'packages/a/package.json': { name: 'a', dependencies: { lib: '^1.0.0' } },
      'packages/b/package.json': { name: 'b', dependencies: { lib: '^1.0.0' } },
      'packages/c/package.json': { name: 'c', dependencies: { lib: '^2.0.0' } },
      'packages/a/node_modules/lib/package.json': lib('1.0.0'),
      'packages/a/node_modules/lib/custom-elements.json': manifest('lib-button', 'LibButton'),
      'packages/b/node_modules/lib/package.json': lib('1.0.0'),
      'packages/b/node_modules/lib/custom-elements.json': manifest('lib-button', 'LibButton'),
      'packages/c/node_modules/lib/package.json': lib('2.0.0'),
      'packages/c/node_modules/lib/custom-elements.json': manifest('lib-button', 'LibButton'),
    });

    assert.deepEqual(manifests, [
      'packages/a/node_modules/lib/custom-elements.json',
      'packages/c/node_modules/lib/custom-elements.json',
    ]);
    assert.equal(discovery.sources.get(discovery.manifests[0])?.length, 1);
  });

  it('lists a workspace package once when another package depends on it', async () => {
    // Installed as a link, so the same files are at both paths. 'app' is found before 'ui'.
    const workspace = (version: object, spec: string, installed: boolean) => {
      const ui = { name: '@acme/ui', ...version, customElements: 'custom-elements.json' };
      const at = (dir: string) => ({
        [`${dir}/package.json`]: ui,
        [`${dir}/custom-elements.json`]: manifest('ui-button', 'UiButton'),
        [`${dir}/ui-button.js`]: '',
      });
      return {
        'packages/app/package.json': { name: 'app', dependencies: { '@acme/ui': spec } },
        ...at('packages/ui'),
        ...(installed ? at('packages/app/node_modules/@acme/ui') : {}),
      };
    };

    for (const version of [{ version: '1.0.0' }, {}]) {
      const { manifests, discovery, folder } = await discover(workspace(version, 'workspace:*', true));
      assert.deepEqual(manifests, ['packages/ui/custom-elements.json']);

      const project = Project.fromDiscovery(nodeHost, [folder], discovery);
      assert.equal((await project.findComponents('button')).total, 1);
      assert.deepEqual(
        (await project.libraries()).map(l => [l.name, l.isLocal]),
        [['@acme/ui', true]],
      );
      assert.equal((await project.getSetup('ui-button'))?.import, "import '@acme/ui/ui-button.js';");
      for (const entry of ['@acme/ui', manifests[0], `packages/app/node_modules/@acme/ui/custom-elements.json`]) {
        assert.equal(findExcluded(discovery, [entry]).size, 1, entry);
      }
      await remove?.();
    }
  });

  it("doesn't ask the registry for a workspace package that isn't installed", async () => {
    const asked: string[] = [];
    const host = {
      ...nodeHost,
      readText: (uri: string) => {
        if (!uri.startsWith('https:')) return nodeHost.readText(uri);
        asked.push(uri);
        return Promise.resolve(undefined);
      },
    };
    const fixture = await writeTree({
      'packages/app/package.json': { name: 'app', dependencies: { ui: '^1.0.0', other: '^1.0.0' } },
      'packages/ui/package.json': { name: 'ui', version: '1.0.0' },
      'packages/ui/custom-elements.json': manifest('ui-button', 'UiButton'),
      // Not built yet: published packages may be on the registry, private ones never are.
      'packages/docs/package.json': { name: 'docs', dependencies: { secret: '^1.0.0', unbuilt: '^1.0.0' } },
      'packages/secret/package.json': { name: 'secret', version: '1.0.0', private: true },
      'packages/unbuilt/package.json': { name: 'unbuilt', version: '1.0.0' },
    });
    remove = fixture.remove;
    const discovery = await discoverManifests(host, [fixture.folder], { registry: true });
    assert.equal(discovery?.manifests.length, 1);
    assert.deepEqual(asked.sort(), [
      'https://cdn.jsdelivr.net/npm/other@%5E1.0.0/package.json',
      'https://cdn.jsdelivr.net/npm/unbuilt@%5E1.0.0/package.json',
    ]);
  });

  it('keeps an installed copy apart from a workspace package with unreleased changes', async () => {
    const at = (dir: string, tagName: string) => ({
      [`${dir}/package.json`]: { name: 'ui', version: '1.0.0', customElements: 'custom-elements.json' },
      [`${dir}/custom-elements.json`]: manifest(tagName, 'Ui'),
      [`${dir}/${tagName}.js`]: '',
    });
    const { manifests, discovery, folder } = await discover({
      // The published 1.0.0 is installed for the docs, and the app links the workspace's.
      'docs/package.json': { name: 'docs', dependencies: { ui: '1.0.0' } },
      ...at('docs/node_modules/ui', 'ui-old'),
      'packages/app/package.json': { name: 'app', dependencies: { ui: 'workspace:*' } },
      ...at('packages/app/node_modules/ui', 'ui-new'),
      ...at('packages/ui', 'ui-new'),
    });
    assert.deepEqual(manifests, ['docs/node_modules/ui/custom-elements.json', 'packages/ui/custom-elements.json']);

    const project = Project.fromDiscovery(nodeHost, [folder], discovery);
    assert.equal((await project.getSetup('ui-old'))?.import, "import 'ui/ui-old.js';");
    assert.equal((await project.getSetup('ui-new'))?.import, "import 'ui/ui-new.js';");
  });

  it('prefers the version a package installed over a newer one in the workspace', async () => {
    const at = (dir: string, version: string) => ({
      [`${dir}/package.json`]: { name: '@me/ui', version, customElements: 'custom-elements.json' },
      [`${dir}/custom-elements.json`]: manifest('me-button', 'Button'),
      [`${dir}/me-button.js`]: '',
    });
    const { manifests, discovery, folder } = await discover({
      'apps/web/package.json': { name: 'web', dependencies: { '@me/ui': '^1.4.0' } },
      ...at('apps/web/node_modules/@me/ui', '1.4.0'),
      ...at('packages/ui', '2.0.0'),
    });
    assert.deepEqual(manifests, [
      'apps/web/node_modules/@me/ui/custom-elements.json',
      'packages/ui/custom-elements.json',
    ]);
    const setup = await Project.fromDiscovery(nodeHost, [folder], discovery).getSetup('me-button');
    assert.equal(setup?.import, "import '@me/ui/me-button.js';");
    assert.equal(setup.version, '1.4.0');
  });

  it('keeps an unreferenced local manifest when a dependency has one', async () => {
    const { manifests } = await discover({
      'package.json': { name: 'app', dependencies: { lib: '^1.0.0' } },
      'custom-elements.json': manifest('my-app', 'MyApp'),
      'node_modules/lib/package.json': { name: 'lib', customElements: 'custom-elements.json' },
      'node_modules/lib/custom-elements.json': manifest('lib-button', 'LibButton'),
    });

    assert.deepEqual(manifests.sort(), ['custom-elements.json', 'node_modules/lib/custom-elements.json']);
  });

  it('falls back to the usual locations when customElements is missing or wrong', async () => {
    const { manifests } = await discover({
      'package.json': { name: 'app', dependencies: { unlisted: '^1.0.0', broken: '^1.0.0', none: '^1.0.0' } },
      'node_modules/unlisted/package.json': { name: 'unlisted' },
      'node_modules/unlisted/dist/custom-elements.json': manifest('un-listed', 'Unlisted'),
      'node_modules/broken/package.json': { name: 'broken', customElements: 'missing/custom-elements.json' },
      'node_modules/broken/custom-elements.json': manifest('bro-ken', 'Broken'),
      'node_modules/none/package.json': { name: 'none' },
    });

    assert.deepEqual(manifests, [
      'node_modules/unlisted/dist/custom-elements.json',
      'node_modules/broken/custom-elements.json',
    ]);
  });

  it('reports a folder whose dependencies are not installed', async () => {
    const { discovery, folder } = await discover({
      'package.json': { name: 'app', dependencies: { lib: '^1.0.0' } },
    });

    assert.deepEqual(discovery.uninstalledFolders, [folder]);
    assert.deepEqual(discovery.manifests, []);
  });

  it('warns about an unreadable package.json and carries on', async () => {
    const warnings: string[] = [];
    const { manifests } = await discover(
      {
        'bad/package.json': '{ not json',
        'good/package.json': { name: 'good', customElements: 'custom-elements.json' },
        'good/custom-elements.json': manifest('go-od', 'Good'),
      },
      warnings,
    );

    assert.deepEqual(manifests, ['good/custom-elements.json']);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /bad\/package\.json/);
  });

  it('returns undefined when cancelled', async () => {
    const fixture = await writeTree({ 'package.json': { name: 'app' } });
    remove = fixture.remove;
    const discovery = await discoverManifests(nodeHost, [fixture.folder], { signal: AbortSignal.abort() });
    assert.equal(discovery, undefined);
  });
});
