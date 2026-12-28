import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { Project } from '../src/index.js';
import { nodeHost, writeTree } from './fixtures.js';

const components = {
  'ui-ambiance': 'Adds a glow behind an image or a card.',
  'ui-animated-image': 'Plays and pauses a GIF.',
  'ui-card': 'Groups related content.',
  'ui-callout': 'Callouts display important messages inline.',
  'ui-color-picker': 'Color pickers let users choose a color from a palette.',
  'ui-dialog': 'Appears above the page and needs an answer.',
  'ui-drawer': 'Slides in from the edge of the page.',
  'ui-known-date': 'Lets users enter a date they know in separate fields.',
  'ui-legal-notice': 'Shown in an alert at the end of a form.',
  'ui-checkbox': 'Lets users toggle an option.',
  'ui-switch': 'Lets users toggle a setting.',
  'ui-table': 'Shows rows of data.',
  'ui-tab-group': 'Shows one section at a time.',
};

describe('search', () => {
  let project: Project;
  let remove: () => Promise<void>;

  before(async () => {
    const declarations = Object.entries(components).map(([tagName, description]) => ({
      kind: 'class',
      name: tagName.replaceAll('-', ''),
      tagName,
      customElement: true,
      description,
    }));
    const fixture = await writeTree({
      'custom-elements.json': {
        schemaVersion: '1.0.0',
        modules: [{ kind: 'javascript-module', path: 'ui.js', declarations, exports: [] }],
      },
    });
    remove = fixture.remove;
    project = (await Project.open(nodeHost, [fixture.folder]))!;
  });
  after(() => remove());

  const search = async (query: string) => (await project.findComponents(query)).components.map(c => c.tagName);

  it('finds components by other common names for them', async () => {
    assert.deepEqual(await search('modal'), ['ui-dialog']);
    assert.equal((await search('toggle'))[0], 'ui-switch');
    assert.equal((await search('Sidebar'))[0], 'ui-drawer');
  });

  it('ranks other names below direct matches', async () => {
    const found = await search('alert');
    assert.deepEqual(found.slice(0, 2), ['ui-legal-notice', 'ui-callout']);
  });

  it('ranks a match for every word above a match for one', async () => {
    assert.equal((await search('date picker'))[0], 'ui-known-date');
  });

  it('ranks a component named after one word above a passing mention of every word', async () => {
    assert.deepEqual(await search('image card'), ['ui-animated-image', 'ui-card', 'ui-ambiance']);
  });

  it("doesn't take part of a word for another name", async () => {
    assert.deepEqual(await search('tabs'), ['ui-tab-group']);
  });

  it('finds nothing for words no component or other name matches', async () => {
    assert.deepEqual(await search('constructor'), []);
    assert.deepEqual(await search('xylophone'), []);
  });
});
