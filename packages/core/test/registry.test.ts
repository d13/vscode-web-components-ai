import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { Project, registryPackageJson, withRegistry } from '../src/index.js';
import type { Tree } from './fixtures.js';
import { manifest, nodeHost, writeTree } from './fixtures.js';

const cdn = 'https://cdn.jsdelivr.net/npm/';

describe('registryPackageJson', () => {
  it('accepts versions, ranges, prereleases and tags', () => {
    assert.equal(registryPackageJson('lit', '3.3.1'), `${cdn}lit@3.3.1/package.json`);
    assert.equal(registryPackageJson('@scope/ui', '^1.2.0'), `${cdn}@scope/ui@%5E1.2.0/package.json`);
    assert.ok(registryPackageJson('ui', '2.0.0-beta.1'));
    assert.ok(registryPackageJson('ui', 'latest'));
  });

  it('rejects specifiers the registry cannot resolve', () => {
    for (const spec of [
      'workspace:*',
      'file:../ui',
      'npm:other@1.0.0',
      'github:owner/ui',
      'git+https://x/ui.git',
      './ui',
    ]) {
      assert.equal(registryPackageJson('ui', spec), undefined, spec);
    }
  });
});

describe('discovery from the registry', () => {
  const realFetch = globalThis.fetch;
  let requests: string[];
  let remove: () => Promise<void>;

  const files: Record<string, unknown> = {
    [`${cdn}lib@1.2.3/package.json`]: { name: 'lib', version: '1.2.3', customElements: 'dist/custom-elements.json' },
    [`${cdn}lib@1.2.3/dist/custom-elements.json`]: manifest('lib-card', 'LibCard', 'A card'),
    [`${cdn}lib@1.2.3/lib-card.js`]: '',
    [`${cdn}plain@2.4.0/package.json`]: { name: 'plain', version: '2.4.0' },
  };

  beforeEach(() => {
    requests = [];
    globalThis.fetch = (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      requests.push(`${init?.method ?? 'GET'} ${url}`);
      const body = files[url];
      if (body === undefined) return Promise.resolve(new Response('Not found', { status: 404 }));
      return Promise.resolve(new Response(typeof body === 'string' ? body : JSON.stringify(body)));
    };
  });
  afterEach(async () => {
    globalThis.fetch = realFetch;
    await remove();
  });

  async function open(registry: boolean) {
    const fixture = await writeTree({
      'package.json': {
        name: 'app',
        dependencies: { lib: '^1.0.0', plain: '^2.0.0', sibling: 'workspace:*', installed: '1.0.0' },
      },
      'package-lock.json': {
        lockfileVersion: 3,
        packages: {
          'node_modules/lib': { version: '1.2.3', resolved: 'https://registry.npmjs.org/lib/-/lib-1.2.3.tgz' },
          'node_modules/plain': { version: '2.4.0', resolved: 'https://registry.npmjs.org/plain/-/plain-2.4.0.tgz' },
        },
      },
      'node_modules/installed/package.json': { name: 'installed', customElements: 'custom-elements.json' },
      'node_modules/installed/custom-elements.json': manifest('in-stalled', 'Installed'),
    });
    remove = fixture.remove;
    const project = await Project.open(withRegistry(nodeHost), [fixture.folder], { registry });
    assert.ok(project);
    return { project, folder: fixture.folder };
  }

  it("fetches manifests of dependencies that aren't installed, at the locked version", async () => {
    const { project, folder } = await open(true);

    assert.deepEqual(project.discovery.manifests, [
      `${cdn}lib@1.2.3/dist/custom-elements.json`,
      `${folder}node_modules/installed/custom-elements.json`,
    ]);
    assert.deepEqual(requests.sort(), [
      `GET ${cdn}lib@1.2.3/package.json`,
      `GET ${cdn}plain@2.4.0/package.json`,
      `HEAD ${cdn}lib@1.2.3/dist/custom-elements.json`,
    ]);

    const found = await project.findComponents('card');
    assert.deepEqual(found.components[0], {
      tagName: 'lib-card',
      name: 'LibCard',
      description: 'A card',
      library: 'lib',
    });
  });

  it('works out the import of a registry component from the package', async () => {
    const { project } = await open(true);
    const setup = await project.getSetup('lib-card');
    assert.deepEqual(setup, {
      tagName: 'lib-card',
      library: 'lib',
      warnings: [
        "lib wasn't found in this project's `node_modules`. If it isn't installed, install it first, or this import won't resolve.",
      ],
      version: '1.2.3',
      module: 'lib-card.js',
      import: "import 'lib/lib-card.js';",
    });
  });

  it('reads each registry file once', async () => {
    const { project } = await open(true);
    await project.getComponent('lib-card');
    await project.getComponent('lib-card');
    assert.equal(requests.filter(r => r === `GET ${cdn}lib@1.2.3/dist/custom-elements.json`).length, 1);
  });

  describe('private packages', () => {
    const npm = (name: string) => `https://registry.npmjs.org/${name}/-/${name.split('/').pop()}-1.0.0.tgz`;
    let hasUnconfirmed: boolean | undefined;
    const lookedUp = async (tree: Tree, exclude: string[] = [], host = nodeHost) => {
      const fixture = await writeTree(tree);
      remove = fixture.remove;
      const project = await Project.open(withRegistry(host), [fixture.folder], {
        registry: true,
        exclude: exclude.map(e => e.replace('<folder>/', fixture.folder)),
      });
      hasUnconfirmed = project?.discovery.hasUnconfirmed;
      return requests.map(r => decodeURIComponent(r.slice(`GET ${cdn}`.length).replace('/package.json', ''))).sort();
    };
    const app = (...names: string[]) => ({ dependencies: Object.fromEntries(names.map(n => [n, '^1.0.0'])) });

    it("aren't asked for unless package-lock.json shows they come from npm's public registry", async () => {
      const packages = {
        'node_modules/public': { version: '1.0.0', resolved: npm('public') },
        'node_modules/@public/scoped': { version: '1.0.0', resolved: npm('@public/scoped') },
        'node_modules/public/node_modules/@public/scoped': { version: '0.9.0', inBundle: true },
        'node_modules/@acme/forked': { version: '1.0.0', resolved: npm('@acme/forked') },
        'node_modules/public/node_modules/@acme/forked': {
          version: '1.0.0',
          resolved: 'https://npm.acme.example/x.tgz',
        },
        'node_modules/alias': { name: '@real/ui', version: '1.0.0', resolved: npm('@real/ui') },
        'node_modules/no-address': { version: '1.0.1' },
        'node_modules/@acme/registry': { version: '1.0.0', resolved: 'https://npm.acme.example/x.tgz' },
        'node_modules/@acme/lookalike': { version: '1.0.0', resolved: 'https://registry.npmjs.org.acme.example/x.tgz' },
        'node_modules/@acme/git': { version: '1.0.0', resolved: 'git+ssh://git@github.com/acme/git.git#abc' },
        'node_modules/@acme/file': { version: '1.0.0', resolved: 'file:vendor/file.tgz' },
        'node_modules/@acme/linked': { resolved: 'packages/linked', link: true },
        'packages/a/node_modules/@acme/nested': { version: '1.0.0', resolved: 'https://npm.acme.example/x.tgz' },
      };
      const names = ['not-in-it', ...Object.keys(packages).map(p => p.split('node_modules/').pop()!)];
      assert.deepEqual(
        await lookedUp({ 'package.json': app(...names), 'package-lock.json': { lockfileVersion: 3, packages } }),
        ['@public/scoped@1.0.0', 'public@1.0.0'],
      );
      assert.equal(hasUnconfirmed, true);
    });

    it("aren't asked for with a version 1 lockfile", async () => {
      const dependencies = {
        public: {
          version: '1.0.0',
          resolved: npm('public'),
          dependencies: { '@acme/nested': { version: 'file:nested' } },
        },
        '@acme/git': { version: 'git+ssh://git@github.com/acme/git.git#abc' },
        '@acme/no-address': { version: '1.0.0' },
        '@acme/registry': { version: '1.0.0', resolved: 'https://npm.acme.example/x.tgz' },
      };
      assert.deepEqual(
        await lookedUp({
          'package.json': app('public', '@acme/nested', '@acme/git', '@acme/no-address', '@acme/registry'),
          'package-lock.json': { lockfileVersion: 1, dependencies },
        }),
        ['public@1.0.0'],
      );
    });

    it('are found in the lockfile of a project in a subfolder', async () => {
      const lock = (address: string) => ({
        packages: { 'node_modules/ui': { version: '1.0.0', resolved: address } },
      });
      assert.deepEqual(
        await lookedUp({
          'package-lock.json': lock('https://npm.acme.example/x.tgz'),
          'web/package.json': app('ui'),
          'web/package-lock.json': lock(npm('ui')),
          'docs/package.json': app('ui'),
        }),
        ['ui@1.0.0'],
      );
    });

    it("aren't asked for when the lockfile can't be read", async () => {
      assert.deepEqual(await lookedUp({ 'package.json': app('ui'), 'package-lock.json': '<<<<<<< HEAD' }), []);
      assert.equal(hasUnconfirmed, true);
    });

    it("aren't asked for when a search leaves out the lockfile", async () => {
      const host: typeof nodeHost = {
        ...nodeHost,
        findFiles: async (folder, name) => (name === 'package-lock.json' ? [] : nodeHost.findFiles(folder, name)),
      };
      const packages = { 'node_modules/ui': { version: '1.0.0', resolved: 'https://npm.acme.example/x.tgz' } };
      assert.deepEqual(await lookedUp({ 'package.json': app('ui'), 'package-lock.json': { packages } }, [], host), []);
    });

    it("aren't reported when they're only excluded or the project's own", async () => {
      const packages = {
        'node_modules/ui': { version: '1.0.0', resolved: npm('ui') },
        'node_modules/tools': { resolved: 'packages/tools', link: true },
      };
      await lookedUp(
        {
          'package.json': app('ui', 'tools', '@acme/excluded'),
          'packages/tools/package.json': { name: 'tools' },
          'package-lock.json': { packages },
        },
        ['@acme/excluded'],
      );
      assert.equal(hasUnconfirmed, false);
    });

    it("aren't asked for when they're excluded, by name or by path", async () => {
      const exclude = [
        '@acme/name',
        'node_modules/@acme/path/custom-elements.json',
        '<folder>/node_modules/@acme/uri/custom-elements.json',
        'file:///elsewhere/node_modules/public/custom-elements.json',
      ];
      const names = ['@acme/name', '@acme/path', '@acme/uri', 'public'];
      assert.deepEqual(await lookedUp({ 'package.json': app(...names) }, exclude), ['public@^1.0.0']);
    });
  });

  it('makes no requests when the registry is off', async () => {
    const { project, folder } = await open(false);
    assert.deepEqual(project.discovery.manifests, [`${folder}node_modules/installed/custom-elements.json`]);
    assert.deepEqual(requests, []);
  });
});
