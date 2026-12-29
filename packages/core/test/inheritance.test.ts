import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import type { ComponentDescription, Host } from '../src/index.js';
import { Project, withRegistry } from '../src/index.js';
import type { Tree } from './fixtures.js';
import { nodeHost, writeTree } from './fixtures.js';

type Json = Record<string, unknown>;

const cls = (name: string, more: Json = {}): Json => ({ kind: 'class', name, ...more });
const element = (tagName: string, name: string, more: Json = {}): Json =>
  cls(name, { tagName, customElement: true, ...more });
const module = (path: string, ...declarations: Json[]): Json => ({
  kind: 'javascript-module',
  path,
  declarations,
  exports: [],
});
const cem = (...modules: Json[]): Json => ({ schemaVersion: '1.0.0', modules });
const field = (name: string, more: Json = {}): Json => ({ kind: 'field', name, ...more });
const method = (name: string, more: Json = {}): Json => ({ kind: 'method', name, ...more });
const names = (component: ComponentDescription | undefined, section: 'attributes' | 'properties' | 'methods') =>
  (component?.[section] ?? []).map(e => e.name);

/** A library in `node_modules`, as its `package.json` and manifest. */
const library = (name: string, manifest: Json, folder = 'node_modules/'): Tree => ({
  [`${folder}${name}/package.json`]: { name, version: '1.0.0', customElements: 'custom-elements.json' },
  [`${folder}${name}/custom-elements.json`]: manifest,
});

describe('inherited API', () => {
  const realFetch = globalThis.fetch;
  let remove: (() => Promise<void>) | undefined;
  afterEach(async () => {
    globalThis.fetch = realFetch;
    await remove?.();
    remove = undefined;
  });

  async function open(
    tree: Tree,
    options: { host?: Host; exclude?: string[]; registry?: boolean; dependencies?: string[] } = {},
  ): Promise<Project> {
    const dependencies = Object.fromEntries((options.dependencies ?? []).map(d => [d, '^1.0.0']));
    const fixture = await writeTree({
      'package.json': { name: 'app', customElements: 'custom-elements.json', dependencies },
      ...tree,
    });
    remove = fixture.remove;
    const project = await Project.open(options.host ?? nodeHost, [fixture.folder], options);
    assert.ok(project);
    return project;
  }
  const openManifest = (...declarations: Json[]) =>
    open({ 'custom-elements.json': cem(module('index.js', ...declarations)) });

  describe('from the same manifest', () => {
    it('adds every kind of public API from parents at any depth', async () => {
      const project = await openManifest(
        element('x-child', 'Child', {
          attributes: [{ name: 'own' }],
          superclass: { name: 'Parent', module: '/src/index.ts' },
        }),
        cls('Parent', {
          superclass: { name: 'Grandparent', module: 'index.js' },
          attributes: [{ name: 'open', type: { text: 'boolean' } }],
          members: [field('open'), method('show')],
          events: [{ name: 'x-show' }],
          slots: [{ name: '' }, { name: 'footer' }],
        }),
        cls('Grandparent', {
          superclass: { name: 'LitElement', package: 'lit' },
          slots: [{ description: 'The default slot again.' }],
          cssProperties: [{ name: '--gap' }],
          cssParts: [{ name: 'base' }],
          cssStates: [{ name: 'busy' }],
        }),
      );
      assert.deepEqual(await project.getComponent('x-child'), {
        tagName: 'x-child',
        name: 'Child',
        description: undefined,
        library: 'app',
        modulePath: 'index.js',
        attributes: [{ name: 'own' }, { name: 'open', type: 'boolean' }],
        properties: [{ name: 'open' }],
        methods: [{ name: 'show', type: '()' }],
        events: [{ name: 'x-show' }],
        slots: [{ name: '(default)' }, { name: 'footer' }],
        cssProperties: [{ name: '--gap' }],
        cssParts: [{ name: 'base' }],
        cssStates: [{ name: 'busy' }],
      });
    });

    it('prefers the nearest entry: its own, then mixins from the outermost, then the superclass', async () => {
      const size = (description: string) => ({ attributes: [{ name: 'size', description }] });
      const mixins = [{ name: 'Outer' }, { name: 'Inner' }];
      const project = await openManifest(
        element('x-own', 'Own', { ...size('own'), mixins, superclass: { name: 'Base' } }),
        element('x-mixed', 'Mixed', { mixins, superclass: { name: 'Base' } }),
        element('x-plain', 'Plain', { superclass: { name: 'Base' } }),
        { kind: 'mixin', name: 'Outer', mixins: [{ name: 'Within' }] },
        { kind: 'mixin', name: 'Within', ...size('within') },
        { kind: 'mixin', name: 'Inner', ...size('inner') },
        cls('Base', size('base')),
      );
      const size1 = async (tag: string) => (await project.getComponent(tag))?.attributes?.map(a => a.description);
      assert.deepEqual(await size1('x-own'), ['own']);
      assert.deepEqual(await size1('x-mixed'), ['within']);
      assert.deepEqual(await size1('x-plain'), ['base']);
    });

    it('leaves out what a page cannot use, and what a nearer class hides', async () => {
      const project = await openManifest(
        element('x-child', 'Child', {
          superclass: { name: 'Parent' },
          attributes: [{ name: 'aria-label', fieldName: 'label' }],
          members: [field('label'), field('hidden', { privacy: 'private' }), field('shared', { static: true })],
        }),
        cls('Parent', {
          attributes: [
            { name: 'label', fieldName: 'label' },
            { name: 'secret', privacy: 'private' },
            { name: 'guarded', privacy: 'protected' },
          ],
          members: [
            field('hidden'),
            field('shared'),
            field('secret', { privacy: 'private' }),
            field('guarded', { privacy: 'protected' }),
            field('styles', { static: true }),
            field('#count'),
            method('[createValidator]'),
            method('connectedCallback'),
            method('formResetCallback'),
            method('render'),
            method('update', { parameters: [{ name: 'changedProperties' }] }),
            method('focus'),
          ],
        }),
      );
      const child = await project.getComponent('x-child');
      assert.deepEqual(names(child, 'attributes'), ['aria-label']);
      assert.deepEqual(names(child, 'properties'), ['label', 'shared']);
      assert.deepEqual(names(child, 'methods'), ['focus']);
    });

    it('adds nothing when the component already lists what it inherits', async () => {
      const project = await openManifest(
        element('x-child', 'Child', {
          superclass: { name: 'Parent' },
          members: [field('open', { inheritedFrom: { name: 'Parent' } })],
        }),
        element('x-named', 'Named', {
          superclass: { name: 'Parent', package: 'app/index.js' },
          members: [field('open', { inheritedFrom: { name: 'Another' } })],
        }),
        cls('Parent', { members: [field('open')], cssParts: [{ name: 'base' }], superclass: { name: 'Base' } }),
        cls('Base', { slots: [{ name: 'extra' }] }),
      );
      const child = await project.getComponent('x-child');
      assert.deepEqual(names(child, 'properties'), ['open']);
      assert.deepEqual(names(await project.getComponent('x-named'), 'properties'), ['open']);
      assert.equal((await project.getComponent('x-named'))?.cssParts, undefined);
      assert.equal(child?.cssParts, undefined);
      assert.equal(child?.slots, undefined);
    });

    it("leaves out what the manifest's author did", async () => {
      const project = await openManifest(
        element('x-child', 'Child', {
          superclass: { name: 'Parent' },
          omit: [{ name: 'size' }],
          omitMethods: [{ name: 'show' }],
          omitSlots: [{ name: 'footer' }],
        }),
        element('x-other', 'Other', {
          superclass: { name: 'Parent' },
          attributes: [{ name: 'size', description: 'own' }],
          omitInherited: { attributes: ['size', 'open'], members: ['show', 'size'], slots: 'footer' },
        }),
        cls('Parent', {
          attributes: [{ name: 'size' }, { name: 'open' }],
          members: [field('size'), field('open'), method('show')],
          slots: [{ name: 'footer' }],
        }),
      );
      const child = await project.getComponent('x-child');
      assert.deepEqual(names(child, 'attributes'), ['open']);
      assert.deepEqual(names(child, 'properties'), ['open']);
      assert.equal(child?.methods, undefined);
      assert.equal(child?.slots, undefined);

      const other = await project.getComponent('x-other');
      assert.deepEqual(other?.attributes, [{ name: 'size', description: 'own' }]);
      assert.deepEqual(names(other, 'properties'), ['open']);
      assert.equal(other?.methods, undefined);
      assert.deepEqual(other?.slots, [{ name: 'footer' }]);
    });

    it("keeps a component's own update method and any for the page to call", async () => {
      const project = await openManifest(
        element('x-own', 'Own', { members: [method('update', { parameters: [{ name: 'changed' }] })] }),
        element('x-chart', 'Chart', { superclass: { name: 'Base' } }),
        cls('Base', { members: [method('update', { parameters: [{ name: 'data' }] }), field('render')] }),
      );
      assert.deepEqual(names(await project.getComponent('x-own'), 'methods'), ['update']);
      const chart = await project.getComponent('x-chart');
      assert.deepEqual(names(chart, 'methods'), ['update']);
      assert.deepEqual(names(chart, 'properties'), ['render']);
    });

    it('reads past omit lists that are malformed', async () => {
      const omit = {
        omit: [null, 'open', 5],
        omitEvents: null,
        omitSlots: [undefined],
        omitInherited: { events: [null, { toString: null }] },
      };
      const project = await openManifest(
        element('x-child', 'Child', { superclass: { name: 'Parent' }, ...omit }),
        cls('Parent', { attributes: [{ name: 'open' }], ...omit }),
        element('x-none', 'None', { superclass: { name: 'Parent' }, omitInherited: null }),
      );
      for (const tag of ['x-child', 'x-none']) {
        assert.deepEqual(names(await project.getComponent(tag), 'attributes'), ['open'], tag);
      }
    });

    it('takes a class over a variable, and the module a reference names over others with that class', async () => {
      const project = await open({
        'custom-elements.json': cem(
          module(
            'radio.js',
            element('x-radio', 'Radio', { superclass: { name: 'radioBase' } }),
            { kind: 'variable', name: 'radioBase' },
            cls('radioBase', { attributes: [{ name: 'checked' }] }),
          ),
          module('a/base.js', cls('Base', { attributes: [{ name: 'a' }] })),
          module(
            'b.js',
            element('x-b', 'B', { superclass: { name: 'Base', module: '/src/b/base.ts' } }),
            element('x-unknown', 'Unknown', { superclass: { name: 'Base', module: 'c/base.js' } }),
          ),
          module('b/base.ts', cls('Base', { attributes: [{ name: 'b' }] })),
          module('dist/c.js', cls('Copy', { attributes: [{ name: 'built' }] })),
          module('c.js', cls('Copy', { attributes: [{ name: 'exact' }] })),
          module('d.js', element('x-copy', 'XCopy', { superclass: { name: 'Copy', module: 'c.js' } })),
          module('e.js', element('x-twin', 'Twin', { superclass: { name: 'Twin' } })),
          module('f.js', cls('Twin', { attributes: [{ name: 'other' }] })),
        ),
      });
      assert.deepEqual(names(await project.getComponent('x-radio'), 'attributes'), ['checked']);
      assert.deepEqual(names(await project.getComponent('x-b'), 'attributes'), ['b']);
      assert.deepEqual(names(await project.getComponent('x-unknown'), 'attributes'), []);
      assert.deepEqual(names(await project.getComponent('x-copy'), 'attributes'), ['exact']);
      assert.deepEqual(names(await project.getComponent('x-twin'), 'attributes'), ['other']);
    });

    it('stops at cycles, malformed references and names it cannot tell apart', async () => {
      const project = await open({
        'custom-elements.json': cem(
          module(
            'a.js',
            element('x-loop', 'Loop', { superclass: { name: 'Back' }, mixins: [null, 'text', {}, { name: 5 }] }),
            cls('Back', { superclass: { name: 'Loop' }, attributes: [{ name: 'open' }] }),
            element('x-self', 'Self', { superclass: { name: 'Self', module: 'a.js' } }),
            element('x-two', 'Two', { superclass: { name: 'Twin' } }),
            element('x-null', 'Null', { superclass: null, mixins: 'text' }),
            cls('Twin', { attributes: [{ name: 'first' }] }),
          ),
          module('b.js', cls('Twin', { attributes: [{ name: 'second' }] })),
        ),
      });
      assert.deepEqual(names(await project.getComponent('x-loop'), 'attributes'), ['open']);
      for (const tag of ['x-self', 'x-two', 'x-null']) {
        assert.deepEqual(names(await project.getComponent(tag), 'attributes'), [], tag);
      }
    });
  });

  describe('from another package', () => {
    const buttonModule = (attribute: string) => ({
      ...module(
        'components/button/button.js',
        cls('Helper'),
        element('ui-button', 'UiButton', {
          attributes: [{ name: attribute }],
          superclass: { name: 'UiElement', module: '/src/internal/ui-element.js' },
        }),
      ),
      exports: [{ kind: 'js', name: 'default', declaration: { name: 'UiButton' } }],
    });
    const wrapper = (superclass: Json, more: Json = {}): Tree => ({
      'custom-elements.json': cem(
        module('src/my-button.js', element('my-button', 'MyButton', { superclass, ...more })),
      ),
    });
    const button = { name: 'UiButton', package: '@acme/ui' };

    it('finds the parent by name, or by the file it is imported from', async () => {
      for (const superclass of [
        button,
        { name: 'AnyName', package: '@acme/ui/dist/components/button/button.js' },
        { name: 'AnyName', package: '@acme/ui/dist-cdn/components/button/button.js' },
        { name: 'UiButton', package: '@acme/ui', module: 'components/button/button.js' },
      ]) {
        const project = await open(
          { ...wrapper(superclass), ...library('@acme/ui', cem(buttonModule('variant'))) },
          { dependencies: ['@acme/ui'] },
        );
        const component = await project.getComponent('my-button');
        assert.deepEqual(names(component, 'attributes'), ['variant'], JSON.stringify(superclass));
        assert.equal(component?.note, undefined);
        await remove?.();
      }
    });

    it("goes on through the project's own parents that the component already lists", async () => {
      const project = await open(
        {
          'custom-elements.json': cem(
            module(
              'index.js',
              element('my-button', 'MyButton', {
                superclass: { name: 'Base' },
                members: [field('tone', { inheritedFrom: { name: 'Base' } })],
              }),
              cls('Base', { superclass: button, members: [field('tone')], slots: [{ name: 'unlisted' }] }),
            ),
          ),
          ...library('@acme/ui', cem(buttonModule('variant'))),
        },
        { dependencies: ['@acme/ui'] },
      );
      const component = await project.getComponent('my-button');
      assert.deepEqual(names(component, 'attributes'), ['variant']);
      assert.equal(component?.slots, undefined);
    });

    it('uses the module given beside the package, and adds nothing the component already lists', async () => {
      const listed = { attributes: [{ name: 'size', inheritedFrom: { name: 'UiButton', package: '@acme/ui' } }] };
      const superclass = { name: 'UiButton', package: '@acme/ui', module: 'b.js' };
      const project = await open(
        {
          'custom-elements.json': cem(
            module('x.js', element('my-button', 'MyButton', { superclass })),
            module('y.js', element('my-listed', 'MyListed', { superclass, ...listed })),
          ),
          ...library(
            '@acme/ui',
            cem(
              module('a.js', cls('UiButton', { attributes: [{ name: 'a' }] })),
              module('b.js', cls('UiButton', { attributes: [{ name: 'b' }] })),
            ),
          ),
        },
        { dependencies: ['@acme/ui'] },
      );
      assert.deepEqual(names(await project.getComponent('my-button'), 'attributes'), ['b']);
      assert.deepEqual(names(await project.getComponent('my-listed'), 'attributes'), ['size']);
    });

    it('does not take a module with a similar path for the one imported', async () => {
      const icon = {
        ...module('icon/button.js', cls('IconButton', { attributes: [{ name: 'icon' }] })),
        exports: [{ kind: 'js', name: 'default', declaration: { name: 'IconButton' } }],
      };
      const project = await open(
        { ...wrapper({ name: 'Button', package: '@acme/ui/button.js' }), ...library('@acme/ui', cem(icon)) },
        { dependencies: ['@acme/ui'] },
      );
      const component = await project.getComponent('my-button');
      assert.equal(component?.attributes, undefined);
      assert.match(component?.note ?? '', /Button in @acme\/ui, but what it adds couldn't be found/);
    });

    it("finds an outer base class with the same name as the project's own", async () => {
      const base = { name: 'Base', package: '@acme/ui' };
      const tree = {
        'custom-elements.json': cem(
          module(
            'index.js',
            element('my-card', 'MyCard', {
              superclass: { name: 'Base', module: 'base.js' },
              members: [field('tone', { inheritedFrom: { name: 'Base', module: 'base.js' } })],
            }),
          ),
          module('base.js', cls('Base', { superclass: base, members: [field('tone')] })),
        ),
      };
      const project = await open(
        { ...tree, ...library('@acme/ui', cem(module('b.js', cls('Base', { attributes: [{ name: 'size' }] })))) },
        { dependencies: ['@acme/ui'] },
      );
      assert.deepEqual(names(await project.getComponent('my-card'), 'attributes'), ['size']);
      await remove?.();

      const missing = await open(tree, { dependencies: ['@acme/ui'] });
      assert.match((await missing.getComponent('my-card'))?.note ?? '', /Base in @acme\/ui/);
    });

    it("adds a library's own parents even when the component lists some of its own", async () => {
      const project = await open(
        {
          ...wrapper(button, { members: [field('tone', { inheritedFrom: { name: 'Tone' } })] }),
          ...library(
            '@acme/ui',
            cem(
              module(
                'b.js',
                cls('UiButton', { superclass: { name: 'Core' }, attributes: [{ name: 'variant' }] }),
                cls('Core', { attributes: [{ name: 'core' }] }),
              ),
            ),
          ),
        },
        { dependencies: ['@acme/ui'] },
      );
      assert.deepEqual(names(await project.getComponent('my-button'), 'attributes'), ['variant', 'core']);
    });

    it('takes an import for a path alias only when no package.json declares it', async () => {
      const tree = (from: string): Tree => ({
        'custom-elements.json': cem(
          module('a.js', element('my-button', 'MyButton', { superclass: { name: 'Button', package: from } })),
          module('b.js', cls('Button', { attributes: [{ name: 'unrelated' }] })),
        ),
      });
      const alias = await open(tree('@components/b.js'));
      const aliased = await alias.getComponent('my-button');
      assert.deepEqual(names(aliased, 'attributes'), ['unrelated']);
      assert.equal(aliased?.note, undefined);
      await remove?.();

      const installed = await open({ ...tree('extra'), 'node_modules/extra/package.json': { name: 'extra' } });
      assert.equal((await installed.getComponent('my-button'))?.attributes, undefined);
      await remove?.();

      const declared = await open(tree('@acme/ui'), { dependencies: ['@acme/ui'] });
      const component = await declared.getComponent('my-button');
      assert.equal(component?.attributes, undefined);
      assert.match(component?.note ?? '', /Button in @acme\/ui.*install it/);
    });

    it("uses the version the component's own package installs, and packages only a library depends on", async () => {
      const project = await open(
        {
          'custom-elements.json': cem(module('index.js')),
          'packages/a/package.json': { name: 'a', customElements: 'custom-elements.json' },
          'packages/a/custom-elements.json': cem(
            module('a.js', element('a-button', 'AButton', { superclass: button })),
          ),
          ...library(
            '@acme/ui',
            cem(module('b.js', cls('UiButton', { superclass: { name: 'Core', package: 'core' } }))),
          ),
          ...library('core', cem(module('c.js', cls('Core', { attributes: [{ name: 'from-core' }] })))),
          ...library('@acme/ui', cem(buttonModule('nested')), 'packages/b/node_modules/'),
          'packages/b/package.json': { name: 'b', customElements: 'custom-elements.json' },
          'packages/b/custom-elements.json': cem(
            module('b.js', element('b-button', 'BButton', { superclass: button })),
          ),
        },
        { dependencies: ['@acme/ui'] },
      );
      assert.deepEqual(names(await project.getComponent('a-button'), 'attributes'), ['from-core']);
      assert.deepEqual(names(await project.getComponent('b-button'), 'attributes'), ['nested']);
      assert.ok(!(await project.libraries()).some(l => l.name === 'core'));
    });

    it('uses a parent in an excluded library, whose own components stay out', async () => {
      const project = await open(
        { ...wrapper(button), ...library('@acme/ui', cem(buttonModule('variant'))) },
        { dependencies: ['@acme/ui'], exclude: ['@acme/ui'] },
      );
      assert.deepEqual(names(await project.getComponent('my-button'), 'attributes'), ['variant']);
      assert.equal(await project.getComponent('ui-button'), undefined);
      assert.equal((await project.findComponents('')).total, 1);
    });

    it('reads a parent from the registry only in a library discovery found there', async () => {
      const base = 'https://cdn.jsdelivr.net/npm/@acme/ui@1.0.0/';
      const files = new Map<string, object>([
        [
          'https://cdn.jsdelivr.net/npm/@acme/ui@%5E1.0.0/package.json',
          { name: '@acme/ui', version: '1.0.0', customElements: 'custom-elements.json' },
        ],
        [`${base}custom-elements.json`, cem(buttonModule('variant'))],
      ]);
      const asked: string[] = [];
      globalThis.fetch = input => {
        const url = input as string;
        asked.push(url);
        const body = files.get(url);
        return Promise.resolve(new Response(body && JSON.stringify(body), { status: body ? 200 : 404 }));
      };
      const other = { name: 'Other', package: '@private/ui' };
      const project = await open(
        {
          'custom-elements.json': cem(
            module(
              'index.js',
              element('my-button', 'MyButton', { superclass: button }),
              element('my-other', 'MyOther', { superclass: other }),
            ),
          ),
        },
        { dependencies: ['@acme/ui'], host: withRegistry(nodeHost), registry: true },
      );
      assert.deepEqual(names(await project.getComponent('my-button'), 'attributes'), ['variant']);
      assert.match((await project.getComponent('my-other'))?.note ?? '', /Other in @private\/ui/);
      assert.ok(!asked.some(url => url.includes('@private')), asked.join('\n'));
    });

    it('says when the list may be incomplete, and how to complete it', async () => {
      const notInstalled = await open(wrapper(button), { dependencies: ['@acme/ui'] });
      assert.equal(
        (await notInstalled.getComponent('my-button', ['slots']))?.note,
        "This list may be incomplete: the component inherits from UiButton in @acme/ui, which wasn't found in this project's `node_modules`. If it isn't installed, install it to see the rest.",
      );
      await remove?.();

      const notDescribed = await open({ ...wrapper(button), ...library('@acme/ui', cem()) });
      assert.equal(
        (await notDescribed.getComponent('my-button'))?.note,
        "This list may be incomplete: the component inherits from UiButton in @acme/ui, but what it adds couldn't be found.",
      );
    });

    it("suggests installing only what the project's own package.json files declare", async () => {
      const note = async (project: Project, tag = 'my-button') => (await project.getComponent(tag))?.note ?? '';
      for (const from of ['@app/base.js', 'src/base.js']) {
        const alias = await note(await open(wrapper({ name: 'AppBase', package: from })));
        assert.match(alias, /AppBase in/);
        assert.doesNotMatch(alias, /install/, from);
        await remove?.();
      }

      const docs = await open(
        { 'docs/custom-elements.json': wrapper(button)['custom-elements.json'], 'custom-elements.json': cem() },
        { dependencies: ['@acme/ui'] },
      );
      assert.match(await note(docs), /install it/);
      await remove?.();

      const nested = await open({
        'custom-elements.json': cem(),
        'packages/a/package.json': { name: 'a', peerDependencies: { '@acme/ui': '*' } },
        'packages/a/custom-elements.json': wrapper(button)['custom-elements.json'],
      });
      assert.match(await note(nested), /install it/);
      await remove?.();

      const core = { name: 'Core', package: 'core' };
      const library1 = library('@acme/ui', cem(module('b.js', element('ui-button', 'UiButton', { superclass: core }))));
      const library2 = {
        ...library1,
        'node_modules/@acme/ui/package.json': {
          ...(library1['node_modules/@acme/ui/package.json'] as Json),
          dependencies: { core: '^1.0.0' },
        },
      };
      const transitive = await open(library2, { dependencies: ['@acme/ui'] });
      assert.match(await note(transitive, 'ui-button'), /Core in core, but/);
    });

    it("says nothing for framework bases, mixins, a library's own base or parents already listed", async () => {
      const reference = (name: string, from?: string) => ({ name, package: from });
      const cases: Json[] = [
        { superclass: reference('LitElement', 'lit') },
        { superclass: reference('HTMLButtonElement') },
        { superclass: reference('FASTElement', '@microsoft/fast-element') },
        { superclass: reference('AppElement') },
        { superclass: reference('AppElement', 'app/base.js') },
        { superclass: reference('AppElement', '@/base.js') },
        { mixins: [reference('FormMixin', '@acme/forms')] },
        { superclass: button, attributes: [{ name: 'size', inheritedFrom: { name: 'UiButton' } }] },
      ];
      const project = await open({
        'custom-elements.json': cem(module('index.js', ...cases.map((c, i) => element(`x-${i}`, `X${i}`, c)))),
      });
      for (const [i, c] of cases.entries()) {
        assert.equal((await project.getComponent(`x-${i}`))?.note, undefined, JSON.stringify(c));
      }
    });
  });
});
