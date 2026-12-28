import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { Project, registryPackageJson, withRegistry } from '../src/index.js';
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
    [`${cdn}plain@%5E2.0.0/package.json`]: { name: 'plain', version: '2.4.0' },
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
      'package-lock.json': { lockfileVersion: 3, packages: { 'node_modules/lib': { version: '1.2.3' } } },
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
      `GET ${cdn}plain@%5E2.0.0/package.json`,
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

  it('makes no requests when the registry is off', async () => {
    const { project, folder } = await open(false);
    assert.deepEqual(project.discovery.manifests, [`${folder}node_modules/installed/custom-elements.json`]);
    assert.deepEqual(requests, []);
  });
});
