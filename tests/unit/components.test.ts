import './support/setup';
import assert from 'node:assert/strict';
import { mkdir, symlink } from 'node:fs/promises';
import { afterEach, describe, it } from 'node:test';
import type { TreeItem } from 'vscode';
import { Uri } from 'vscode';
import { ManifestLocationProvider } from '../../src/cem/locator';
import { InstallDependenciesCommand } from '../../src/commands/install';
import { LocateManifestsCommand } from '../../src/commands/manifests-locate';
import type { ComponentsTreeElement } from '../../src/views/componentsView';
import { ComponentsView } from '../../src/views/componentsView';
import { splitProperties } from '../../src/views/nodes/componentNodes';
import type { InstallNode } from '../../src/views/nodes/installNode';
import type { Scratch } from './support/project';
import { scratch } from './support/project';
import { openFolders, state } from './support/vscode';

const component = (tagName: string, rest: object = {}) => ({
  kind: 'class',
  name: tagName.replaceAll('-', ''),
  tagName,
  customElement: true,
  ...rest,
});
const manifest = (...components: ReturnType<typeof component>[]) => ({
  schemaVersion: '1.0.0',
  modules: components.map(c => ({ kind: 'javascript-module', path: `${c.tagName}.js`, declarations: [c] })),
});
/** An installed library whose components' files all exist. */
const library = (folder: string, name: string, ...components: ReturnType<typeof component>[]) => ({
  [`${folder}/node_modules/${name}/package.json`]: {
    name,
    version: '3.16.0',
    customElements: 'custom-elements.json',
  },
  [`${folder}/node_modules/${name}/custom-elements.json`]: manifest(...components),
  ...Object.fromEntries(components.map(c => [`${folder}/node_modules/${name}/${c.tagName}.js`, ''])),
});
const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise(resolve => setTimeout(resolve, 2));
};

let project: Scratch;
let locator: ManifestLocationProvider;
let view: ComponentsView;
const revealed: TreeItem[] = [];
afterEach(async () => {
  view.dispose();
  locator.dispose();
  revealed.length = 0;
  await project.remove();
});

/** The Components view with these files in `folders`. */
async function open(files: Record<string, unknown>, ...folders: string[]) {
  project = await scratch(files);
  openFolders(...folders.map(f => project.path(f)));
  locator = new ManifestLocationProvider(project.container);
  Object.assign(project.container, { locator });
  view = new ComponentsView(project.container);
  Object.assign(project.container, {
    componentsView: view,
    componentsTree: { reveal: (node: TreeItem) => Promise.resolve(void revealed.push(node)) },
  });
  await view.refresh();
}
const rows = async (parent?: ComponentsTreeElement) => (await view.getChildren(parent)) as ComponentsTreeElement[];
const text = (items: TreeItem[]) => items.map(i => `${String(i.label)}: ${String(i.description)}`);

describe('the Components view', () => {
  it("shows a manifest that can't be read, with the reason, and opens it", async () => {
    await open(
      {
        'app/package.json': { name: 'app' },
        'app/custom-elements.json': '{ "modules": [',
        'app/x/custom-elements.json': {},
      },
      'app',
    );
    const [broken, other] = await rows();
    assert.equal(broken.description, "can't be read");
    assert.match((broken.tooltip as { value: string }).value, /JSON/);
    assert.equal(broken.command?.command, 'vscode.open');
    assert.match(broken.accessibilityInformation?.label ?? '', /can't be read/);
    assert.match((other.tooltip as { value: string }).value, /isn't a Custom Elements Manifest/);
    assert.deepEqual(state.messages, []);
  });

  it('puts the number of components first, and reads it out in full', async () => {
    await open(
      {
        'app/package.json': { name: 'app', dependencies: { ui: '^3.0.0' } },
        'app/custom-elements.json': manifest(component('my-card')),
        ...library('app', 'ui', component('ui-a'), component('ui-b')),
      },
      'app',
    );
    const items = await rows();
    assert.deepEqual(text(items), ['app: 1 · this project', 'ui: 2 · 3.16.0']);
    assert.deepEqual(
      items.map(i => i.accessibilityInformation?.label),
      ['app, this project, 1 component', 'ui, version 3.16.0, 2 components'],
    );
  });

  it('groups libraries by project folder only when several are open', async () => {
    const shared = library('two', 'ui', component('ui-a'));
    await open(
      {
        'one/package.json': { name: 'one' },
        'one/custom-elements.json': manifest(component('one-card')),
        'two/package.json': { name: 'two', dependencies: { ui: '^3.0.0' } },
        ...shared,
        'three/package.json': { name: 'three' },
      },
      'one',
      'two',
      'three',
    );
    const folders = await rows();
    assert.deepEqual(text(folders), ['one: undefined', 'two: undefined', 'three: no components']);
    assert.deepEqual(text(await rows(folders[0])), ['one: 1 · this project']);
    const [ui] = await rows(folders[1]);
    assert.equal(ui.label, 'ui');

    const [card] = await rows(ui);
    assert.equal(view.getParent(card), ui);
    assert.equal(view.getParent(ui), folders[1]);
    assert.equal(view.getParent(folders[1]), undefined);
  });

  it("shows one folder's own library as a dependency of another that links to it", async () => {
    await open(
      {
        'repo/app/package.json': { name: 'app', dependencies: { ui: '*' } },
        'repo/ui/package.json': { name: 'ui', version: '2.0.0', customElements: 'custom-elements.json' },
        'repo/ui/custom-elements.json': manifest(component('ui-a')),
      },
      'repo/app',
      'repo/ui',
    );
    await mkdir(project.path('repo/app/node_modules'));
    await symlink(project.path('repo/ui'), project.path('repo/app/node_modules/ui'), 'junction');
    await locator.locate({ force: true });
    await view.refresh();
    const folders = await rows();
    assert.deepEqual(text(await rows(folders[0])), ['ui: 1 · 2.0.0']);
    assert.deepEqual(text(await rows(folders[1])), ['ui: 1 · this project']);
  });

  it('offers Copy Import only on components that have one', async () => {
    await open(
      {
        'app/package.json': { name: 'app', dependencies: { ui: '^3.0.0' } },
        'app/custom-elements.json': manifest(component('my-card')),
        ...library('app', 'ui', component('ui-a', { documentation: 'https://ui.example' })),
      },
      'app',
    );
    const [own, ui] = await rows();
    assert.equal((await rows(own))[0].contextValue, 'component');
    assert.equal((await rows(ui))[0].contextValue, 'component+import+docs');
  });

  it("offers to install what's missing, and types the command without running it", async () => {
    const needs = { dependencies: { ui: '^3.0.0' } };
    await open({ 'repo/.git/HEAD': '', 'repo/pnpm-lock.yaml': '', 'repo/app/package.json': needs }, 'repo/app');
    const [row, ...others] = await rows();
    assert.deepEqual(text([row, ...others]), ['Install dependencies: some missing']);
    assert.deepEqual(state.messages, []);

    const install = new InstallDependenciesCommand(project.container);
    install.execute(row as InstallNode);
    const cwd = Uri.file(project.path('repo', 'app')).toString();
    assert.deepEqual(state.terminals, [{ name: 'Install: app', cwd, typed: 'pnpm install', ran: false }]);

    install.execute(row as InstallNode);
    assert.equal(state.terminals.length, 1);
  });

  it('keeps undocumented properties out of the way, and leaves out those that only mirror an attribute', async () => {
    const field = (name: string, type: string, description?: string) => ({
      kind: 'field',
      name,
      type: { text: type },
      description,
    });
    const card = component('ui-card', {
      attributes: [
        { name: 'with-caret', fieldName: 'withCaret', type: { text: 'boolean' } },
        { name: 'items', type: { text: 'string' } },
      ],
      members: [
        field('withCaret', 'boolean', 'Shows a caret.'),
        field('items', 'Item[]', 'The items.'),
        field('internals', 'ElementInternals'),
      ],
    });
    const internal = component('ui-plain', { members: [field('internals', 'ElementInternals')] });
    await open(
      { 'app/package.json': { dependencies: { ui: '^3.0.0' } }, ...library('app', 'ui', card, internal) },
      'app',
    );
    const components = await rows((await rows())[0]);
    const sections = async (node: ComponentsTreeElement) => (await rows(node)).filter(n => n.label === 'Properties');

    const [properties] = await sections(components[0]);
    assert.equal(properties.description, '1');
    assert.match(String(properties.tooltip), /^1 more is the same as an attribute/);
    assert.deepEqual(text(await rows(properties)), ['items: Item[]', 'Undocumented: 1']);
    assert.deepEqual(text(await rows((await rows(properties))[1])), ['internals: ElementInternals']);

    const [undocumented] = await sections(components[1]);
    assert.equal(undocumented.description, '1 undocumented');
    assert.deepEqual(text(await rows(undocumented)), ['internals: ElementInternals']);
  });

  it('has no properties to show when they all mirror attributes', () => {
    const open = { name: 'open', type: 'boolean' };
    assert.deepEqual(splitProperties([open], [open]), { documented: [], undocumented: [], mirrored: 1 });
  });
});

describe('Look for Component Libraries Again', () => {
  it('says what it found', async () => {
    await open(
      { 'app/package.json': { dependencies: { ui: '^3.0.0' } }, ...library('app', 'ui', component('ui-card')) },
      'app',
    );
    await new LocateManifestsCommand(project.container).execute();
    assert.deepEqual(state.messages, ['Found 1 web component in 1 library.']);
  });

  it('says when no folder is open, or the dependencies come first', async () => {
    await open({});
    state.press = ['Open Folder'];
    await new LocateManifestsCommand(project.container).execute();
    await settle();
    assert.deepEqual(state.messages, ['Open a project folder to see its web components.']);
    assert.equal(state.commands.at(-1)?.command, 'workbench.action.files.openFolder');
    view.dispose();
    locator.dispose();
    await project.remove();

    await open({ 'app/package.json': { dependencies: { ui: '^3.0.0' } } }, 'app');
    await new LocateManifestsCommand(project.container).execute();
    assert.match(state.messages[0], /^Install the project's dependencies/);
  });
});
