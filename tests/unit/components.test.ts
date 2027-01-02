import './support/setup';
import assert from 'node:assert/strict';
import { mkdir, symlink } from 'node:fs/promises';
import { afterEach, describe, it } from 'node:test';
import type { TreeItem } from 'vscode';
import { Uri } from 'vscode';
import { ManifestLocationProvider } from '../../src/cem/locator';
import { CopyImportCommand, FindComponentCommand, InsertComponentCommand } from '../../src/commands/components';
import { InstallDependenciesCommand } from '../../src/commands/install';
import { LocateManifestsCommand } from '../../src/commands/manifests-locate';
import type { ComponentsTreeElement } from '../../src/views/componentsView';
import { ComponentsView } from '../../src/views/componentsView';
import type { ComponentNode } from '../../src/views/nodes/componentNodes';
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
    assert.deepEqual(text(items), ['app: 1 component · this project', 'ui: 2 components']);
    assert.match((items[1].tooltip as { value: string }).value, /3\.16\.0/);
    assert.deepEqual(
      items.map(i => i.accessibilityInformation?.label),
      ['app, 1 component, this project', 'ui, version 3.16.0, 2 components'],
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
    assert.deepEqual(text(await rows(folders[0])), ['one: 1 component · this project']);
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
    assert.deepEqual(text(await rows(folders[0])), ['ui: 1 component']);
    assert.deepEqual(text(await rows(folders[1])), ['ui: 1 component · this project']);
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
    assert.equal(state.shownTerminal, 0);
  });

  it('opens a terminal of its own for each of two folders with the same name', async () => {
    const needs = { dependencies: { ui: '^3.0.0' } };
    await open({ 'a/app/package.json': needs, 'b/app/package.json': needs, 'b/app/yarn.lock': '' }, 'a/app', 'b/app');
    const install = new InstallDependenciesCommand(project.container);
    for (const folder of await rows()) install.execute((await rows(folder))[0] as InstallNode);
    assert.deepEqual(
      state.terminals.map(t => [t.cwd, t.typed]),
      [
        [Uri.file(project.path('a/app')).toString(), 'npm install'],
        [Uri.file(project.path('b/app')).toString(), 'yarn install'],
      ],
    );
  });

  it('shows a library excluded in one folder as excluded only there', async () => {
    await open(
      {
        'one/package.json': { dependencies: { ui: '*' } },
        'two/package.json': { dependencies: { ui: '*' } },
        ...library('one', 'ui', component('ui-a')),
      },
      'one',
      'two',
    );
    await mkdir(project.path('two/node_modules'));
    await symlink(project.path('one/node_modules/ui'), project.path('two/node_modules/ui'), 'junction');
    await locator.locate({ force: true });
    state.folder = { [Uri.file(project.path('one')).toString()]: { 'wcai.manifests.exclude': ['ui'] } };
    await view.refresh();
    const folders = await rows();
    assert.deepEqual(text(await rows(folders[0])), ['ui: excluded']);
    assert.deepEqual(text(await rows(folders[1])), ['ui: 1 component']);

    const [found] = await view.findComponents('ui-a');
    const node = await view.findNode(found);
    assert.equal(view.getParent(node!.library), folders[1]);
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

  it("leaves out a property only when its attribute's row shows all of it", () => {
    const open = { name: 'open', type: 'boolean' };
    const none = { documented: [], undocumented: [] };
    assert.deepEqual(splitProperties([open], [open]), { ...none, attributes: [open], mirrored: 1 });

    const size = { name: 'size', type: "'s' | 'm'", default: "'m'", description: 'How big it is.' };
    assert.deepEqual(splitProperties([size], [{ name: 'size' }]), { ...none, attributes: [size], mirrored: 1 });

    const names = [{ name: 'read-only' }, { name: 'readonly' }];
    assert.deepEqual(splitProperties([{ name: 'readOnly' }], names).attributes, names);

    for (const attribute of [
      { name: 'size', type: 'string' },
      { name: 'size', default: "'s'" },
      { name: 'size', description: 'Another description.' },
    ]) {
      const split = splitProperties([size], [attribute]);
      assert.deepEqual(split, { documented: [size], undocumented: [], attributes: [attribute], mirrored: 0 });
    }
  });
});

describe('Find Component…', () => {
  const files = {
    'app/package.json': { name: 'app', dependencies: { ui: '^3.0.0', old: '^1.0.0' } },
    'app/custom-elements.json': manifest(component('my-modal-opener')),
    ...library('app', 'ui', component('ui-card'), component('ui-dialog')),
    ...library('app', 'old', component('old-modal')),
  };
  const labels = () => state.quickPick!.items.map(i => i.label);

  it('finds components by need in libraries that are closed, and shows the chosen one', async () => {
    await open(files, 'app');
    state.global = { 'wcai.manifests.exclude': ['old'] };
    await view.refresh();
    const command = new FindComponentCommand(project.container).execute();
    await settle();
    assert.deepEqual(labels(), ['my-modal-opener', 'ui-card', 'ui-dialog']);

    state.quickPick!.type('modal');
    await settle();
    assert.deepEqual(labels(), ['my-modal-opener', 'ui-dialog']);
    state.quickPick!.choose('ui-dialog');
    await command;
    assert.deepEqual(
      revealed.map(n => n.label),
      ['ui-dialog'],
    );
  });

  it('has Copy Import on results that have one, and Insert when a file is open', async () => {
    await open(files, 'app');
    state.editor = { text: '', inserted: [] };
    const command = new FindComponentCommand(project.container).execute();
    await settle();
    const buttons = Object.fromEntries(state.quickPick!.items.map(i => [i.label, i.buttons?.map(b => b.tooltip)]));
    assert.deepEqual(buttons['ui-card'], ['Copy Import', 'Insert at Cursor']);
    assert.deepEqual(buttons['my-modal-opener'], ['Insert at Cursor']);

    state.quickPick!.choose('ui-card', 'Copy Import');
    await command;
    await settle();
    const { command: run, args } = state.commands.at(-1)!;
    assert.equal(run, 'wcai.components.copyImport');
    await new CopyImportCommand(project.container).execute(args[0] as ComponentNode);
    assert.equal(state.clipboard, "import 'ui/ui-card.js';");
    assert.deepEqual(revealed, []);
  });

  it('checks each import once, until the view is refreshed', async () => {
    await open(files, 'app');
    const checks = () => {
      const project = view.project!;
      const getSetup = project.getSetup.bind(project);
      const checked: string[] = [];
      project.getSetup = (tagName, manifest) => {
        checked.push(tagName);
        return getSetup(tagName, manifest);
      };
      return checked;
    };
    await settle();
    let checked = checks();
    await view.findComponents('');
    await view.findComponents('ui');
    await view.findComponents('ui-card');
    assert.equal(checked.length, new Set(checked).size);

    await view.refresh();
    await settle();
    checked = checks();
    await view.findComponents('ui-card');
    assert.deepEqual(checked, ['ui-card']);
  });

  it("names the manifest when the only one can't be read", async () => {
    await open({ 'app/package.json': { name: 'app' }, 'app/custom-elements.json': '{' }, 'app');
    for (const Command of [FindComponentCommand, LocateManifestsCommand]) {
      state.messages = [];
      state.commands = [];
      state.press = ['Open File'];
      await new Command(project.container).execute();
      await settle();
      assert.equal(state.messages.length, 1);
      assert.match(
        state.messages[0],
        /^No web components found, because .*custom-elements\.json can't be read: .*JSON/,
      );
      assert.equal(state.commands.at(-1)?.command, 'vscode.open');
    }
  });

  it("says why when there's nothing to search", async () => {
    await open({ 'app/package.json': { name: 'app' } }, 'app');
    state.press = ['Learn How to Add Them'];
    await new FindComponentCommand(project.container).execute();
    await settle();
    assert.deepEqual(state.messages, ['No web components found in this project.']);
    assert.match(state.opened[0], /#describe-your-own-components$/);
  });
});

describe('Insert at Cursor', () => {
  it('offers the import once, unless the file has it', async () => {
    const ui = library('app', 'ui', component('ui-card'), component('ui-dialog'));
    await open({ 'app/package.json': { dependencies: { ui: '^3.0.0' } }, ...ui }, 'app');
    const [card, dialog] = await rows((await rows())[0]);
    const insert = new InsertComponentCommand(project.container);
    state.editor = { text: '<script type="module">import "ui/ui-dialog.js"</script>', inserted: [] };
    state.press = ['Copy Import'];

    await insert.execute(dialog as ComponentNode);
    await settle();
    assert.deepEqual(state.messages, []);

    await insert.execute(card as ComponentNode);
    await insert.execute(card as ComponentNode);
    await settle();
    assert.equal(state.messages.length, 1);
    assert.match(state.messages[0], /^<ui-card> needs its import/);
    assert.equal(state.commands.at(-1)?.command, 'wcai.components.copyImport');
    assert.equal(state.editor.inserted.length, 3);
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
