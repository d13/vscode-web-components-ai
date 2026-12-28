import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import type { Host } from '../src/index.js';
import { Project, withRegistry } from '../src/index.js';
import type { Tree } from './fixtures.js';
import { manifest, nodeHost, writeTree } from './fixtures.js';

const cdn = 'https://cdn.jsdelivr.net/npm/';

const withDeclarations = (...declarations: unknown[]) => ({
  schemaVersion: '1.0.0',
  modules: [{ kind: 'javascript-module', path: 'index.js', declarations, exports: [] }],
});
const element = (tagName: string, more: object = {}) => ({
  kind: 'class',
  name: 'Element',
  tagName,
  customElement: true,
  ...more,
});
const library = (name: string, customElements: string, cem: object = manifest(`${name}-el`, 'El')): Tree => ({
  [`node_modules/${name}/package.json`]: { name, version: '1.0.0', customElements },
  [`node_modules/${name}/custom-elements.json`]: cem,
});

describe('one bad package or folder', () => {
  const realFetch = globalThis.fetch;
  let remove: (() => Promise<void>) | undefined;
  afterEach(async () => {
    globalThis.fetch = realFetch;
    await remove?.();
    remove = undefined;
  });

  async function open(tree: Tree, options: { host?: Host; registry?: boolean; dependencies?: string[] } = {}) {
    const dependencies = Object.fromEntries((options.dependencies ?? ['good', 'bad']).map(d => [d, '1.0.0']));
    const fixture = await writeTree({ 'package.json': { name: 'app', dependencies }, ...tree });
    remove = fixture.remove;
    const warnings: string[] = [];
    const project = await Project.open(options.host ?? nodeHost, [fixture.folder], {
      registry: options.registry,
      logger: { warn: message => warnings.push(message) },
    });
    assert.ok(project);
    return { project, folder: fixture.folder, warnings };
  }

  it('describes components with unnamed events and defaults that are not strings', async () => {
    const { project } = await open(
      library(
        'bad',
        'custom-elements.json',
        withDeclarations(
          element('bad-el', {
            description: 5,
            attributes: [
              { name: 'open', type: { text: 'boolean' }, default: true },
              { name: 'closed', default: false },
              { name: 'size', default: 5, description: ['Size'] },
              { name: 'items', default: { a: 1 } },
            ],
            events: [{ type: { text: 'CustomEvent' } }, null, { name: 'close' }],
            members: [
              null,
              { kind: 'method' },
              { kind: 'field' },
              { kind: 'method', name: 'show', parameters: [null] },
            ],
            slots: [{ description: 'Content' }, { name: 1 }],
          }),
        ),
      ),
    );

    assert.deepEqual(await project.getComponent('bad-el'), {
      tagName: 'bad-el',
      name: 'Element',
      description: undefined,
      library: 'bad',
      modulePath: 'index.js',
      attributes: [
        { name: 'open', type: 'boolean', default: 'true' },
        { name: 'closed', default: 'false' },
        { name: 'size', description: '["Size"]', default: '5' },
        { name: 'items', default: '{"a":1}' },
      ],
      methods: [{ name: 'show', type: '()' }],
      events: [{ name: 'close' }],
      slots: [{ name: '(default)', description: 'Content' }, { name: '1' }],
    });
  });

  it('keeps working when a manifest has malformed parts', async () => {
    const cases: object[] = [
      withDeclarations(null, element('bad-el', { name: undefined, summary: 7 })),
      {
        modules: [
          null,
          { path: 3, declarations: [element('bad-el')], exports: [null, { kind: 'custom-element-definition' }] },
        ],
      },
      { modules: [{ declarations: {}, exports: 'x' }, ...withDeclarations(element('bad-el')).modules] },
      { modules: 'none' },
      [],
    ];
    for (const cem of cases) {
      const { project } = await open({
        ...library('bad', 'custom-elements.json', cem),
        ...library('good', 'custom-elements.json'),
      });
      const found = await project.findComponents('el');
      assert.ok(
        found.components.some(c => c.tagName === 'good-el'),
        JSON.stringify(cem),
      );
      if (JSON.stringify(cem).includes('bad-el')) {
        assert.equal((await project.getComponent('bad-el'))?.library, 'bad', JSON.stringify(cem));
      }
      assert.equal((await project.libraries()).length, 2);
      await remove?.();
    }
  });

  it('ignores a customElements field that points outside its package', async () => {
    const requests: string[] = [];
    globalThis.fetch = input => {
      requests.push(String(input));
      return Promise.resolve(new Response(JSON.stringify(manifest('evil-el', 'Evil'))));
    };
    const outside = [
      'http://evil.example/cem.json',
      'https://evil.example/cem.json',
      '//evil.example/cem.json',
      'file:///etc/hosts',
      '../other/custom-elements.json',
      '100%.json',
      'a%2Fb.json',
    ];
    for (const customElements of outside) {
      const { project } = await open(
        {
          'node_modules/bad/package.json': { name: 'bad', version: '1.0.0', customElements },
          'node_modules/other/custom-elements.json': manifest('other-el', 'Other'),
          ...library('good', 'custom-elements.json'),
        },
        { host: withRegistry(nodeHost), registry: false },
      );
      assert.deepEqual(
        (await project.findComponents('')).components.map(c => c.tagName),
        ['good-el'],
        customElements,
      );
      await remove?.();
    }
    assert.deepEqual(requests, []);
  });

  it('never asks another host for a module or a registry package file', async () => {
    const requests: string[] = [];
    const files: Record<string, unknown> = {
      [`${cdn}bad@1.0.0/package.json`]: {
        name: 'bad',
        version: '1.0.0',
        customElements: 'https://evil.example/cem.json',
      },
    };
    globalThis.fetch = input => {
      requests.push(String(input));
      const body = files[String(input)];
      return Promise.resolve(new Response(JSON.stringify(body ?? {}), { status: body == null ? 404 : 200 }));
    };
    const cem = { modules: [{ path: 'https://evil.example/x.js', declarations: [element('good-el')] }] };
    const { project } = await open(library('good', 'custom-elements.json', cem), {
      host: withRegistry(nodeHost),
      registry: true,
    });
    const setup = await project.getSetup('good-el');
    assert.equal(setup?.import, undefined);
    assert.equal(setup?.warnings.length, 1);
    assert.deepEqual(requests, [`${cdn}bad@1.0.0/package.json`]);
  });

  it('finds usages when a folder or file cannot be read', async () => {
    const denied = (uri: string) => uri.includes('/private');
    const host: Host = {
      ...nodeHost,
      readDirectory: uri => (denied(uri) ? Promise.reject(new Error('EACCES')) : nodeHost.readDirectory(uri)),
      readText: uri => (denied(uri) ? Promise.reject(new Error('EACCES')) : nodeHost.readText(uri)),
    };
    const { project } = await open(
      {
        ...library('good', 'custom-elements.json'),
        'private/data/index.html': '<good-el></good-el>',
        'private.html': '<good-el></good-el>',
        '.output/public/index.html': '<good-el></good-el>',
        'index.html': '<good-el></good-el>',
      },
      { host },
    );
    const { usages } = await project.findUsages('good-el');
    assert.deepEqual(
      usages.map(u => u.file),
      ['index.html'],
    );
    assert.equal((await project.getUsage('good-el'))?.projectUsages.total, 1);
  });

  it('asks the registry again after an HTTP error, and remembers what is not there', async () => {
    const files: Record<string, unknown> = {
      [`${cdn}bad@1.0.0/package.json`]: { name: 'bad', version: '1.0.0', customElements: 'cem.json' },
      [`${cdn}bad@1.0.0/cem.json`]: manifest('bad-el', 'Bad'),
    };
    const requests: string[] = [];
    let failing = true;
    globalThis.fetch = input => {
      const url = String(input);
      requests.push(url);
      if (failing) return Promise.resolve(new Response('', { status: 503 }));
      return Promise.resolve(new Response(JSON.stringify(files[url]), { status: files[url] == null ? 404 : 200 }));
    };

    const host = withRegistry(nodeHost);
    const tree = library('good', 'custom-elements.json');
    const dependencies = ['good', 'bad', 'missing'];
    const tags = async () => {
      const { project } = await open(tree, { host, registry: true, dependencies });
      const found = (await project.findComponents('')).components.map(c => c.tagName);
      await remove?.();
      return found;
    };

    assert.deepEqual(await tags(), ['good-el']);
    failing = false;
    assert.deepEqual(await tags(), ['bad-el', 'good-el']);

    requests.length = 0;
    assert.deepEqual(await tags(), ['bad-el', 'good-el']);
    assert.deepEqual(requests, []);
  });

  it('leaves the registry alone for a while when it cannot be reached', async () => {
    const names = Array.from({ length: 60 }, (_, i) => `lib-${i}`);
    let failing: 'drop' | 'refuse' | 'body' | undefined;
    let requests = 0;
    globalThis.fetch = (input, init) => {
      requests++;
      if (failing === 'refuse') return Promise.reject(new Error('offline'));
      if (failing === 'drop') {
        // Keeps the process alive, which the timeout's own timer doesn't.
        const waiting = setInterval(() => {}, 1000);
        return new Promise((_, reject) => {
          init?.signal?.addEventListener('abort', () => {
            clearInterval(waiting);
            reject(new Error('aborted due to timeout'));
          });
        });
      }

      const name = /npm\/(lib-\d+)@/.exec(String(input))?.[1] ?? '';
      const body = String(input).endsWith('/package.json')
        ? { name, version: '1.0.0', customElements: 'cem.json' }
        : manifest(`${name}-el`, 'El');
      const response = new Response(JSON.stringify(body));
      if (failing === 'body') response.text = () => Promise.reject(new Error('terminated'));
      return Promise.resolve(response);
    };

    const tree = library('good', 'custom-elements.json');
    for (failing of ['drop', 'refuse', 'body'] as const) {
      const host = withRegistry(nodeHost, { timeoutMs: 100, retryAfterMs: 1000 });
      const count = async () => {
        const { project } = await open(tree, { host, registry: true, dependencies: ['good', ...names] });
        const found = (await project.findComponents('')).total;
        await remove?.();
        return found;
      };

      requests = 0;
      assert.equal(await count(), 1, failing);
      // One batch of dependencies waits, and the rest are skipped.
      assert.ok(requests > 0 && requests <= 24, `${failing}: ${requests} requests`);

      requests = 0;
      assert.equal(await count(), 1, failing);
      assert.equal(requests, 0, failing);

      failing = undefined;
      await new Promise(resolve => setTimeout(resolve, 1000));
      assert.equal(await count(), 61);
    }
  });

  it('gives the full address of guides read from the registry', async () => {
    const files: Record<string, unknown> = {
      [`${cdn}bad@1.0.0/package.json`]: { name: 'bad', version: '1.0.0', customElements: 'cem.json' },
      [`${cdn}bad@1.0.0/cem.json`]: manifest('bad-el', 'Bad'),
      [`${cdn}bad@1.0.0/llms.txt`]: '# Bad',
    };
    globalThis.fetch = input => {
      const body = files[String(input)];
      return Promise.resolve(new Response(JSON.stringify(body), { status: body == null ? 404 : 200 }));
    };
    const { project } = await open({}, { host: withRegistry(nodeHost), registry: true, dependencies: ['bad'] });
    assert.deepEqual((await project.getUsage('bad-el'))?.guides, [`${cdn}bad@1.0.0/llms.txt`]);
  });
});

describe('choosing between files and libraries', () => {
  let remove: () => Promise<void>;
  afterEach(() => remove());

  const button = { modules: [{ path: 'src/button.ts', declarations: [element('x-button')] }] };
  async function setupWith(exports: unknown, source = 'src/button.ts') {
    const fixture = await writeTree({
      'package.json': { name: 'app', dependencies: { lib: '1.0.0' } },
      'node_modules/lib/package.json': { name: 'lib', version: '1.0.0', exports, customElements: 'cem.json' },
      'node_modules/lib/cem.json': { modules: [{ ...button.modules[0], path: source }] },
      [`node_modules/lib/${source}`]: '',
      'node_modules/lib/dist/button.js': '',
    });
    remove = fixture.remove;
    const project = await Project.open(nodeHost, [fixture.folder]);
    return project?.getSetup('x-button');
  }

  it('imports the built file when the package ships its source too', async () => {
    const setup = await setupWith(undefined);
    assert.equal(setup?.import, "import 'lib/dist/button.js';");
    assert.deepEqual(setup.warnings, []);
    await remove();
    assert.equal((await setupWith(undefined, 'src/button.tsx'))?.import, "import 'lib/dist/button.js';");
  });

  it('imports whichever file the package exports', async () => {
    assert.equal((await setupWith({ './*.js': './dist/*.js' }))?.import, "import 'lib/button.js';");
    await remove();
    assert.equal((await setupWith({ './*': './src/*.ts' }))?.import, "import 'lib/button';");
  });

  it("points at the source of the project's own components", async () => {
    const fixture = await writeTree({
      'package.json': { name: 'app', customElements: 'cem.json' },
      'cem.json': button,
      'src/button.ts': '',
      'dist/button.js': '',
    });
    remove = fixture.remove;
    const project = await Project.open(nodeHost, [fixture.folder]);
    assert.equal((await project?.getSetup('x-button'))?.module, 'src/button.ts');
  });

  it('looks a component up in one manifest when two libraries share its tag', async () => {
    const lib = (name: string) => ({
      [`node_modules/${name}/package.json`]: { name, version: '1.0.0', customElements: 'custom-elements.json' },
      [`node_modules/${name}/custom-elements.json`]: {
        modules: [
          {
            path: 'x.js',
            declarations: [element('x-shared', { description: name, documentation: `https://${name}.example` })],
          },
        ],
      },
      [`node_modules/${name}/x.js`]: '',
    });
    const fixture = await writeTree({
      'package.json': { name: 'app', dependencies: { a: '1.0.0', b: '1.0.0' } },
      ...lib('a'),
      ...lib('b'),
    });
    remove = fixture.remove;
    const project = await Project.open(nodeHost, [fixture.folder]);
    assert.ok(project);
    const b = `${fixture.folder}node_modules/b/custom-elements.json`;

    assert.equal((await project.getSetup('x-shared'))?.import, "import 'a/x.js';");
    assert.equal((await project.getSetup('x-shared', b))?.import, "import 'b/x.js';");
    assert.equal((await project.getComponent('x-shared', undefined, b))?.library, 'b');
    assert.equal(await project.documentation('x-shared', b), 'https://b.example');
  });
});
