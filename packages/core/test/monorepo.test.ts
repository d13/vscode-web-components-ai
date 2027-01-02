import assert from 'node:assert/strict';
import { mkdir, symlink } from 'node:fs/promises';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { Host } from '../src/index.js';
import { discoverManifests, Project, withRegistry } from '../src/index.js';
import type { Tree } from './fixtures.js';
import { manifest, nodeHost, writeTree } from './fixtures.js';

const lib = (name: string) => ({ name, version: '1.0.0', customElements: 'custom-elements.json' });
const installed = (name: string, tagName: string, at = ''): Tree => ({
  [`${at}node_modules/${name}/package.json`]: lib(name),
  [`${at}node_modules/${name}/custom-elements.json`]: manifest(tagName, 'Installed'),
  [`${at}node_modules/${name}/${tagName}.js`]: '',
});
const app = (...names: string[]) => ({
  name: 'app',
  dependencies: Object.fromEntries(names.map(n => [n, '^1.0.0'])),
});
const npm = (name: string) => ({
  version: '1.0.0',
  resolved: `https://registry.npmjs.org/${name}/-/${name.split('/').pop()}-1.0.0.tgz`,
});
const acme = { version: '1.0.0', resolved: 'https://npm.acme.example/ui.tgz' };
/** Makes the folder it's in the top of a git repository. */
const git: Tree = { '.git/HEAD': '' };

describe('a package of a monorepo, opened on its own', () => {
  const realFetch = globalThis.fetch;
  let top: string;
  let remove: () => Promise<void>;
  let requests: string[];
  let reads: string[];
  let host: Host;

  beforeEach(() => {
    requests = [];
    reads = [];
    globalThis.fetch = input => {
      const url = decodeURIComponent(String(input));
      requests.push(url.slice('https://cdn.jsdelivr.net/npm/'.length).replace('/package.json', ''));
      return Promise.resolve(new Response('', { status: 404 }));
    };
  });
  afterEach(async () => {
    globalThis.fetch = realFetch;
    await remove();
  });

  async function write(tree: Tree) {
    ({ folder: top, remove } = await writeTree(tree));
    const note = (uri: string) => reads.push(uri.startsWith(top) ? uri.slice(top.length) : uri);
    host = {
      findFiles: (folder, name) => (note(`${folder}**/${name}`), nodeHost.findFiles(folder, name)),
      readText: uri => (note(uri), nodeHost.readText(uri)),
      readDirectory: uri => (note(uri), nodeHost.readDirectory(uri)),
      stat: uri => (note(uri), nodeHost.stat(uri)),
      // The temporary folder's own parents stand for the home folder.
      canContainProject: folder => Promise.resolve(folder.startsWith(top)),
    };
  }

  async function open(path = 'packages/app/', exclude: string[] = []) {
    const project = await Project.open(withRegistry(host), [`${top}${path}`], { registry: true, exclude });
    assert.ok(project);
    return project;
  }
  const names = async (project: Project) => (await project.libraries()).map(l => l.name).sort();

  it("finds what's installed at the top of the repository", async () => {
    await write({
      ...git,
      'packages/app/package.json': app('@acme/ui'),
      'packages/app/index.html': '<acme-card></acme-card>',
      'packages/other/index.html': '<acme-card></acme-card>',
      'packages/other/custom-elements.json': manifest('other-card', 'OtherCard'),
      'package-lock.json': { packages: { 'node_modules/@acme/ui': acme } },
      ...installed('@acme/ui', 'acme-card'),
      'node_modules/@acme/ui/llms.txt': '',
    });
    const project = await open();

    assert.deepEqual(await names(project), ['@acme/ui']);
    assert.deepEqual(project.discovery.uninstalledFolders, []);
    const setup = await project.getSetup('acme-card');
    assert.equal(setup?.import, "import '@acme/ui/acme-card.js';");
    assert.deepEqual(setup.warnings, []);
    const usage = await project.getUsage('acme-card');
    assert.deepEqual(usage?.guides, ['../../node_modules/@acme/ui/llms.txt']);
    assert.deepEqual(
      usage.projectUsages.usages.map(u => u.file),
      ['index.html'],
    );
    assert.deepEqual(requests, []);
    assert.deepEqual(
      reads.filter(r => r.includes('**') && !r.startsWith('packages/app/')),
      [],
      'searches nothing outside the package',
    );
  });

  it("doesn't look up a private package that the repository's lockfile shows", async () => {
    await write({
      ...git,
      'packages/app/package.json': app('@acme/ui', '@me/ui', 'public', 'not-in-it'),
      'package-lock.json': {
        packages: {
          'node_modules/@acme/ui': acme,
          'node_modules/@me/ui': { resolved: 'packages/ui', link: true },
          'node_modules/public': npm('public'),
        },
      },
    });
    const project = await open();

    assert.deepEqual(requests, ['public@1.0.0']);
    assert.equal(project.discovery.hasUnconfirmed, true);
    assert.deepEqual(project.discovery.uninstalledFolders, [`${top}packages/app/`]);
  });

  it('uses the nearest install and lockfile', async () => {
    await write({
      ...git,
      'packages/app/package.json': app('ui', 'public'),
      'packages/app/package-lock.json': { packages: { 'node_modules/public': npm('public') } },
      'package-lock.json': { packages: { 'node_modules/public': acme } },
      ...installed('ui', 'near-card', 'packages/app/'),
      ...installed('ui', 'far-card'),
    });
    const project = await open();
    assert.deepEqual(
      (await project.findComponents('')).components.map(c => c.tagName),
      ['near-card'],
    );
    assert.deepEqual(requests, ['public@1.0.0']);
  });

  it('finds sibling packages linked at the top, and never looks them up', async () => {
    await write({
      ...git,
      'packages/app/package.json': app('@me/ui', '@me/plain'),
      'packages/ui/package.json': lib('@me/ui'),
      'packages/ui/custom-elements.json': manifest('me-card', 'MeCard'),
      'packages/plain/package.json': { name: '@me/plain' },
      ...installed('other', 'other-card'),
    });
    await mkdir(new URL('node_modules/@me/', top));
    for (const name of ['ui', 'plain']) {
      await symlink(
        fileURLToPath(new URL(`packages/${name}`, top)),
        new URL(`node_modules/@me/${name}`, top),
        'junction',
      );
    }
    assert.deepEqual(await names(await open()), ['@me/ui']);
    assert.deepEqual(requests, []);
  });

  it("doesn't look up sibling packages that aren't installed, without a package-lock.json", async () => {
    await write({
      ...git,
      'packages/app/package.json': app('@me/private', '@me/ui', 'public'),
      'packages/private/package.json': { name: '@me/private', private: true },
      'packages/ui/package.json': lib('@me/ui'),
      'packages/ui/custom-elements.json': manifest('me-card', 'MeCard'),
    });
    await open();
    assert.deepEqual(requests, ['public@^1.0.0']);
  });

  it('includes what a component inherits from a library at the top, and from one that library uses', async () => {
    const child = (tagName: string, parent: string) => {
      const cem = manifest(tagName, 'Installed') as { modules: { declarations: Record<string, unknown>[] }[] };
      const [declaration] = cem.modules[0].declarations;
      declaration.superclass = { name: 'Installed', package: parent };
      declaration.attributes = [{ name: tagName }];
      return cem;
    };
    await write({
      ...git,
      'packages/app/package.json': { ...lib('app'), dependencies: { ui: '^1.0.0' } },
      'packages/app/custom-elements.json': child('my-card', 'ui'),
      ...installed('ui', 'ui-card'),
      'node_modules/ui/custom-elements.json': child('ui-card', 'base'),
      ...installed('base', 'base-card'),
    });
    const component = await (await open()).getComponent('my-card');
    assert.deepEqual(component?.attributes?.map(a => a.name).sort(), ['my-card', 'open', 'ui-card']);
    assert.equal(component.note, undefined);
  });

  it('leaves out an excluded library, by name, relative path or URI, installed or not', async () => {
    const path = 'node_modules/@acme/ui/custom-elements.json';
    await write({ ...git, 'packages/app/package.json': app('@acme/ui'), ...installed('@acme/ui', 'acme-card') });
    const entries = ['@acme/ui', `../../${path}`, `${top}${path}`];
    for (const entry of entries) assert.deepEqual(await names(await open(undefined, [entry])), [], entry);
    assert.deepEqual(await names(await open(undefined, [`../${path}`])), ['@acme/ui']);

    await remove();
    await write({ ...git, 'packages/app/package.json': app('@acme/ui') });
    for (const entry of ['@acme/ui', `../../${path}`, `${top}${path}`]) {
      await open(undefined, [entry]);
      assert.deepEqual(requests, [], entry);
    }
  });

  it('says dependencies are missing when what is installed above is for something else', async () => {
    await write({ ...git, 'examples/demo/package.json': app('ui'), ...installed('other', 'other-card') });
    const { discovery } = await open('examples/demo/');
    assert.deepEqual(discovery.uninstalledFolders, [`${top}examples/demo/`]);
  });

  it('answers for each of several open folders', async () => {
    await write({
      ...git,
      'packages/a/package.json': { ...app('ui'), name: 'a' },
      'packages/b/package.json': { ...app('ui'), name: 'b' },
      ...installed('ui', 'ui-card'),
    });
    const folders = ['packages/a/', 'packages/b/', ''].map(f => `${top}${f}`);
    const discovery = await discoverManifests(host, folders);
    const uri = `${top}node_modules/ui/custom-elements.json`;
    assert.deepEqual(discovery?.manifests, [uri]);
    assert.deepEqual([...new Set(discovery.sources.get(uri)?.map(s => s.folder))], folders);
    assert.deepEqual(discovery.uninstalledFolders, []);
  });

  describe('looks no further than', () => {
    const outside: Tree = {
      ...installed('ui', 'ui-card'),
      'package-lock.json': { packages: { 'node_modules/ui': acme } },
    };
    const lookedOutside = () => reads.filter(r => /^(node_modules|package-lock)/.test(r));

    it('the top of the repository, whether .git is a folder or a file', async () => {
      for (const at of ['repo/.git/HEAD', 'repo/.git', 'repo/packages/app/.git']) {
        await write({ ...outside, ...git, 'repo/packages/app/package.json': app('ui'), [at]: 'gitdir: x' });
        const project = await open('repo/packages/app/');
        assert.deepEqual(await names(project), [], at);
        assert.deepEqual(lookedOutside(), [], at);
        if (at !== 'repo/packages/app/.git') await remove();
      }
    });

    it('the workspace that includes the package, outside git', async () => {
      const at = (files: Tree) => ({
        ...files,
        'work/packages/app/package.json': app('ui'),
        ...installed('ui', 'ui-card', 'work/'),
      });
      const pnpm = (...lines: string[]) => ({ 'work/pnpm-workspace.yaml': lines.join('\n') });
      const cases: [Tree, boolean][] = [
        [{ 'work/package.json': { workspaces: ['packages/*'] } }, true],
        [{ 'work/package.json': { workspaces: { packages: ['./packages/app/'] } } }, true],
        [pnpm('# ours', 'packages:', '', "  - 'packages/**' # all", 'catalog:', '  lit: 3'), true],
        [pnpm('packages:', '- "packages/*"', '- "!packages/app"'), false],
        [pnpm('catalog:', '  - packages/*'), false],
        [{ 'work/package.json': { workspaces: ['packages/app/*', 'apps/*', 1] } }, false],
        [{ 'work/package.json': { workspaces: 'packages/*' } }, false],
        [{ 'work/package.json': '{' }, false],
        [{ 'work/package.json': { name: 'not-a-workspace' } }, false],
      ];
      for (const [files, isFound] of cases) {
        reads = [];
        await write({ ...outside, ...at(files) });
        assert.deepEqual(await names(await open('work/packages/app/')), isFound ? ['ui'] : [], JSON.stringify(files));
        assert.deepEqual(lookedOutside(), []);
        await remove();
      }
      await write({});
    });

    it('a folder that can’t be part of the project, such as the home folder', async () => {
      await write({ ...outside, ...git, 'package.json': { workspaces: ['**'] }, 'app/package.json': app('ui') });
      host.canContainProject = () => Promise.resolve(false);
      assert.deepEqual(await names(await open('app/')), []);
      assert.deepEqual(
        reads.filter(r => !r.startsWith('app/')),
        [],
      );
    });

    it('the opened folder, when the host can’t say or can’t read above it', async () => {
      await write({ ...outside, ...git, 'app/package.json': app('ui') });
      const { canContainProject, ...inside } = host;
      host = inside;
      assert.deepEqual(await names(await open('app/')), []);
      assert.deepEqual(
        reads.filter(r => !r.startsWith('app/')),
        [],
      );

      const denied = (uri: string) =>
        uri.startsWith(`${top}app/`) ? undefined : Promise.reject(new Error('No permission'));
      host = {
        ...inside,
        canContainProject,
        readText: uri => denied(uri) ?? inside.readText(uri),
        stat: uri => denied(uri) ?? inside.stat(uri),
      };
      assert.deepEqual(await names(await open('app/')), []);
    });
  });
});
