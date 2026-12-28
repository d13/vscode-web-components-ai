import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import {
  discoverManifests,
  excludeEntries,
  findExcluded,
  portableExcludes,
  Project,
  withRegistry,
} from '../src/index.js';
import type { Tree } from './fixtures.js';
import { manifest, nodeHost, writeTree } from './fixtures.js';

const lib = (version = '1.0.0') => ({ name: '@scope/lib', version, customElements: 'custom-elements.json' });
const libManifest = 'node_modules/@scope/lib/custom-elements.json';
const tree: Tree = {
  'package.json': { name: 'app', dependencies: { '@scope/lib': '^1.0.0' } },
  'docs/custom-elements.json': manifest('demo-card', 'DemoCard'),
  'index.html': '<lib-button></lib-button>',
  'node_modules/@scope/lib/package.json': lib(),
  [libManifest]: manifest('lib-button', 'LibButton'),
};

describe('exclude', () => {
  let remove: (() => Promise<void>) | undefined;
  const realFetch = globalThis.fetch;
  afterEach(async () => {
    globalThis.fetch = realFetch;
    await remove?.();
    remove = undefined;
  });

  async function write(files: Tree): Promise<string> {
    const fixture = await writeTree(files);
    remove = fixture.remove;
    return fixture.folder;
  }

  async function discover(folder: string, exclude: string[]): Promise<string[]> {
    const discovery = await discoverManifests(nodeHost, [folder], { exclude });
    assert.ok(discovery);
    return discovery.manifests.map(uri => uri.slice(folder.length));
  }

  it('matches a package name, a relative path or a URI however it is encoded', async () => {
    const folder = await write(tree);
    const uri = `${folder}${libManifest}`;
    for (const entry of ['@scope/lib', libManifest, `./${libManifest}`, uri, uri.replace('@', '%40')]) {
      assert.deepEqual(await discover(folder, [entry]), ['docs/custom-elements.json'], entry);
    }
    assert.deepEqual(await discover(folder, ['docs/custom-elements.json']), [libManifest]);
  });

  it("ignores entries that match nothing, such as another project's URI", async () => {
    const folder = await write(tree);
    const entries = ['', '%', 'lib', `file:///other/${libManifest}`, 'file:///other/docs/custom-elements.json'];
    assert.equal((await discover(folder, entries)).length, 2);
  });

  it('leaves excluded manifests out of the project', async () => {
    const folder = await write(tree);
    const project = await Project.open(nodeHost, [folder], { exclude: ['@scope/lib'] });
    assert.ok(project);

    assert.deepEqual(
      (await project.libraries()).map(l => l.name),
      ['docs/custom-elements.json'],
    );
    assert.equal((await project.findComponents('')).total, 1);
    assert.equal(await project.getComponent('lib-button'), undefined);
    assert.equal(await project.getSetup('lib-button'), undefined);
    assert.equal(await project.getUsage('lib-button'), undefined);
    assert.equal(await project.isExcluded('lib-button'), true);
    assert.equal(await project.isExcluded('demo-card'), false);
    assert.equal(await project.isExcluded('un-known'), false);
  });

  it('matches any path a package is linked at, and only the version at that path', async () => {
    const folder = await write({
      'packages/a/package.json': { name: 'a', dependencies: { '@scope/lib': '^1.0.0' } },
      'packages/b/package.json': { name: 'b', dependencies: { '@scope/lib': '^1.0.0' } },
      'packages/c/package.json': { name: 'c', dependencies: { '@scope/lib': '^2.0.0' } },
      'packages/a/node_modules/@scope/lib/package.json': lib(),
      [`packages/a/${libManifest}`]: manifest('lib-button', 'LibButton'),
      'packages/b/node_modules/@scope/lib/package.json': lib(),
      [`packages/b/${libManifest}`]: manifest('lib-button', 'LibButton'),
      'packages/c/node_modules/@scope/lib/package.json': lib('2.0.0'),
      [`packages/c/${libManifest}`]: manifest('lib-button', 'LibButton'),
    });
    assert.deepEqual(await discover(folder, [`${folder}packages/b/${libManifest}`]), [`packages/c/${libManifest}`]);
  });

  it('still excludes a library read from the registry after its install is removed', async () => {
    const folder = await write({ 'package.json': { name: 'app', dependencies: { '@scope/lib': '1.0.0' } } });
    globalThis.fetch = () => Promise.resolve(new Response(JSON.stringify(lib())));

    const open = (exclude: string[]) =>
      discoverManifests(withRegistry(nodeHost), [folder], { registry: true, exclude }).then(d => d?.manifests.length);
    assert.equal(await open([]), 1);
    for (const entry of [`${folder}${libManifest}`, libManifest, '@scope/lib']) {
      assert.equal(await open([entry]), 0, entry);
    }
    assert.equal(await open([`file:///other/${libManifest}`]), 1);
  });

  it('compares Windows drive letters whatever their case and encoding', () => {
    const uri = 'file:///C:/app/node_modules/lib/custom-elements.json';
    const sources = new Map([[uri, [{ uri, folder: 'file:///C:/app/', isLocal: false }]]]);
    const excluded = findExcluded({ sources, links: new Map() }, [uri.replace('C:', 'c%3A')]);
    assert.deepEqual([...excluded], [uri]);
  });

  it('names what to write to exclude a manifest, which then excludes it on its own', async () => {
    const folder = await write({ ...tree, 'my docs/custom-elements.json': manifest('doc-page', 'DocPage') });
    const discovery = await discoverManifests(nodeHost, [folder]);
    assert.ok(discovery);

    const expected: Record<string, string> = {
      [libManifest]: '@scope/lib',
      'docs/custom-elements.json': 'docs/custom-elements.json',
      'my%20docs/custom-elements.json': 'my docs/custom-elements.json',
    };
    assert.equal(discovery.manifests.length, 3);
    for (const uri of discovery.manifests) {
      const entries = excludeEntries(discovery, uri, folder.slice(0, -1));
      assert.deepEqual(entries, { project: expected[uri.slice(folder.length)], user: uri });
      assert.deepEqual(portableExcludes([entries.project], [folder]), [entries.project]);
      for (const entry of Object.values(entries)) {
        assert.deepEqual([...findExcluded(discovery, [entry], folder)], [uri], entry);
      }
    }
    assert.equal(excludeEntries(discovery, discovery.manifests[0], 'file:///other'), undefined);
  });

  it("matches each project folder's excludes only against what it contains", async () => {
    const root = await write(
      Object.fromEntries(
        ['a', 'b'].flatMap(name => [
          [`${name}/package.json`, { name, dependencies: { '@scope/lib': '^1.0.0' } }],
          [`${name}/docs/custom-elements.json`, manifest(`${name}-card`, 'Card')],
          [`${name}/node_modules/@scope/lib/package.json`, lib()],
          [`${name}/${libManifest}`, manifest('lib-button', 'LibButton')],
        ]),
      ),
    );
    const [a, b] = [`${root}a/`, `${root}b/`];
    const discovery = await discoverManifests(nodeHost, [a, b]);
    assert.ok(discovery);

    const docs = 'docs/custom-elements.json';
    assert.deepEqual([...findExcluded(discovery, [docs], a)], [`${a}${docs}`]);
    assert.deepEqual([...findExcluded(discovery, [docs], b)], [`${b}${docs}`]);

    // Both folders install the same version, so it's one library, at a different path in each.
    const shared = `${a}${libManifest}`;
    assert.deepEqual([...discovery.manifests].sort(), [`${a}${docs}`, shared, `${b}${docs}`]);
    assert.deepEqual(excludeEntries(discovery, shared, a), { project: '@scope/lib', user: shared });
    assert.deepEqual(excludeEntries(discovery, shared, b), { project: '@scope/lib', user: `${b}${libManifest}` });
    assert.deepEqual([...findExcluded(discovery, [shared], a)], [shared]);
    assert.deepEqual([...findExcluded(discovery, [shared], b)], []);
  });

  it("turns another machine's dependency URIs into package names", () => {
    const portable = portableExcludes(
      [
        'file:///home/a/app/node_modules/%40scope/lib/dist/custom-elements.json',
        'file:///home/a/app/node_modules/.pnpm/lib@1.0.0/node_modules/lib/custom-elements.json',
        'file:///home/a/app/custom-elements.json',
        'file:///home/b/app/node_modules/lib/custom-elements.json',
        'lib',
      ],
      ['file:///home/b/app'],
    );
    assert.deepEqual(portable, [
      '@scope/lib',
      'lib',
      'file:///home/a/app/custom-elements.json',
      'file:///home/b/app/node_modules/lib/custom-elements.json',
      'lib',
    ]);
  });
});
