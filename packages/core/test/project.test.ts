import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { Project } from '../src/index.js';
import { manifest, nodeHost, writeTree } from './fixtures.js';

const dialogManifest = {
  schemaVersion: '1.0.0',
  modules: [
    {
      kind: 'javascript-module',
      path: 'dialog.js',
      declarations: [
        {
          kind: 'class',
          name: 'WaDialog',
          tagName: 'wa-dialog',
          customElement: true,
          summary: 'Dialogs, sometimes called modals, appear above the page.',
          documentation: 'https://ui.example/docs/dialog',
          attributes: [{ name: 'open', type: { text: 'boolean' }, default: 'false', description: 'Shows the dialog.' }],
          members: [
            { kind: 'field', name: 'open', type: { text: 'boolean' }, attribute: 'open' },
            { kind: 'field', name: '_internal', privacy: 'private' },
            {
              kind: 'method',
              name: 'show',
              parameters: [{ name: 'focus', type: { text: 'boolean' } }],
              return: { type: { text: 'Promise<void>' } },
            },
          ],
          events: [{ name: 'wa-show', type: { text: 'CustomEvent' } }],
          slots: [{ name: '', description: 'The dialog body.' }, { name: 'footer' }],
          cssParts: [{ name: 'panel' }],
          cssProperties: [{ name: '--width', default: '31rem' }],
        },
        { kind: 'class', name: 'Helper' },
      ],
      exports: [],
    },
  ],
};

describe('Project', () => {
  let project: Project;
  let remove: () => Promise<void>;

  before(async () => {
    const fixture = await writeTree({
      'package.json': { name: 'app', dependencies: { '@awesome/ui': '^3.0.0' } },
      'docs/custom-elements.json': manifest('demo-card', 'DemoCard', 'A card for the docs site'),
      'node_modules/@awesome/ui/package.json': { name: '@awesome/ui', customElements: 'custom-elements.json' },
      'node_modules/@awesome/ui/custom-elements.json': dialogManifest,
    });
    remove = fixture.remove;
    const opened = await Project.open(nodeHost, [fixture.folder]);
    assert.ok(opened);
    project = opened;
  });
  after(() => remove());

  it('lists libraries with their component counts', async () => {
    const libraries = (await project.libraries()).map(({ name, isLocal, componentCount }) => ({
      name,
      isLocal,
      componentCount,
    }));
    assert.deepEqual(
      libraries.sort((a, b) => a.name.localeCompare(b.name)),
      [
        { name: '@awesome/ui', isLocal: false, componentCount: 1 },
        { name: 'docs/custom-elements.json', isLocal: true, componentCount: 1 },
      ],
    );
  });

  it('ranks components by how well they match', async () => {
    const { total, components } = await project.findComponents('dialog modal');
    assert.equal(total, 1);
    assert.deepEqual(components[0], {
      tagName: 'wa-dialog',
      name: 'WaDialog',
      description: 'Dialogs, sometimes called modals, appear above the page.',
      library: '@awesome/ui',
    });

    const card = await project.findComponents('card');
    assert.deepEqual(
      card.components.map(c => c.tagName),
      ['demo-card'],
    );
  });

  it('says which manifest each match is from', async () => {
    const [match] = await project.search('modal');
    assert.equal(match.tagName, 'wa-dialog');
    assert.match(match.manifest, /node_modules\/@awesome\/ui\/custom-elements\.json$/);
    const { components } = await project.findComponents('modal');
    assert.ok(!('manifest' in components[0]));
  });

  it("gives the reason a manifest can't be read", async () => {
    const fixture = await writeTree({
      'package.json': { name: 'app' },
      'custom-elements.json': '{ "modules": [',
      'docs/custom-elements.json': dialogManifest,
      'old/custom-elements.json': [],
    });
    const opened = await Project.open(nodeHost, [fixture.folder]);
    const errors = await Promise.all(
      ['', 'docs/', 'old/'].map(f => opened!.manifestError(`${fixture.folder}${f}custom-elements.json`)),
    );
    assert.match(errors[0] ?? '', /JSON/);
    assert.equal(errors[1], undefined);
    assert.match(errors[2] ?? '', /modules/);
    await fixture.remove();
  });

  it('lists every component for an empty query, within the limit', async () => {
    assert.equal((await project.findComponents('')).total, 2);
    const limited = await project.findComponents('', 1);
    assert.equal(limited.total, 2);
    assert.equal(limited.components.length, 1);
  });

  it('describes a component with compact sections', async () => {
    const dialog = await project.getComponent('wa-dialog');
    assert.deepEqual(dialog, {
      tagName: 'wa-dialog',
      name: 'WaDialog',
      description: 'Dialogs, sometimes called modals, appear above the page.',
      library: '@awesome/ui',
      modulePath: 'dialog.js',
      attributes: [{ name: 'open', type: 'boolean', description: 'Shows the dialog.', default: 'false' }],
      properties: [{ name: 'open', type: 'boolean' }],
      methods: [{ name: 'show', type: '(focus: boolean) => Promise<void>' }],
      events: [{ name: 'wa-show', type: 'CustomEvent' }],
      slots: [{ name: '(default)', description: 'The dialog body.' }, { name: 'footer' }],
      cssProperties: [{ name: '--width', default: '31rem' }],
      cssParts: [{ name: 'panel' }],
    });
  });

  it('returns only the requested sections', async () => {
    const dialog = await project.getComponent('wa-dialog', ['slots']);
    assert.deepEqual(Object.keys(dialog ?? {}).sort(), [
      'description',
      'library',
      'modulePath',
      'name',
      'slots',
      'tagName',
    ]);
    assert.equal(await project.getComponent('wa-missing'), undefined);
  });

  it("lists one library's components by tag name", async () => {
    const [ui] = (await project.libraries()).filter(l => l.name === '@awesome/ui');
    assert.deepEqual(
      (await project.componentsOf(ui.manifest)).map(c => c.tagName),
      ['wa-dialog'],
    );
    assert.deepEqual(await project.componentsOf('file:///nowhere/custom-elements.json'), []);
  });

  it("gives a component's documentation link", async () => {
    assert.equal(await project.documentation('wa-dialog'), 'https://ui.example/docs/dialog');
    assert.equal(await project.documentation('demo-card'), undefined);
  });

  it('reuses a discovery the host already ran', async () => {
    const reused = Project.fromDiscovery(nodeHost, [], project.discovery);
    assert.equal((await reused.libraries()).length, 2);
  });
});
