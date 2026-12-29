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
          attributes: [{ name: 'label', fieldName: 'label' }],
          members: [
            field('hidden'),
            field('shared'),
            field('secret', { privacy: 'private' }),
            field('guarded', { privacy: 'protected' }),
            field('styles', { static: true }),
            field('#count'),
            method('[createValidator]'),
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
        cls('Parent', { members: [field('open')], cssParts: [{ name: 'base' }], superclass: { name: 'Base' } }),
        cls('Base', { slots: [{ name: 'extra' }] }),
      );
      const child = await project.getComponent('x-child');
      assert.deepEqual(names(child, 'properties'), ['open']);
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
      const notInstalled = await open(wrapper(button));
      assert.equal(
        (await notInstalled.getComponent('my-button', ['slots']))?.note,
        "This list may be incomplete: the component inherits from UiButton in @acme/ui, which wasn't found in this project's `node_modules`. If it isn't installed, install it to see the rest.",
      );
      await remove?.();

      const notDescribed = await open({ ...wrapper(button), ...library('@acme/ui', cem()) });
      assert.equal(
        (await notDescribed.getComponent('my-button'))?.note,
        'This list may be incomplete: the component inherits from UiButton in @acme/ui, which no manifest found here describes.',
      );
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
