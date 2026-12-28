import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { Project } from '../src/index.js';
import { exportedSubpath, modulePathCandidates } from '../src/setup.js';
import { nodeHost, writeTree } from './fixtures.js';

describe('exportedSubpath', () => {
  it('allows every file when the package has no exports', () => {
    assert.equal(exportedSubpath(undefined, 'dist/button.js'), './dist/button.js');
  });

  it('matches exact subpaths and conditions', () => {
    const exports = {
      '.': { types: './index.d.ts', import: './index.js' },
      './button': { import: './dist/button.js', require: './dist/button.cjs' },
    };
    assert.equal(exportedSubpath(exports, 'index.js'), '.');
    assert.equal(exportedSubpath(exports, 'dist/button.js'), './button');
    assert.equal(exportedSubpath(exports, 'dist/other.js'), null);
  });

  it('matches patterns and respects null entries', () => {
    const exports = { './components/*': './dist/components/*.js', './components/internal/*': null };
    assert.equal(exportedSubpath(exports, 'dist/components/dialog/dialog.js'), './components/dialog/dialog');
    assert.equal(exportedSubpath(exports, 'dist/components/internal/x.js'), null);
  });

  it('treats a string or condition object as the root export', () => {
    assert.equal(exportedSubpath('./main.js', 'main.js'), '.');
    assert.equal(exportedSubpath({ import: './main.js' }, 'main.js'), '.');
  });
});

describe('modulePathCandidates', () => {
  it('tries the built locations of a source path', () => {
    assert.deepEqual(modulePathCandidates('./src/button.ts').slice(0, 4), [
      'src/button.ts',
      'src/button.js',
      'dist/src/button.ts',
      'dist/src/button.js',
    ]);
    assert.ok(modulePathCandidates('src/button.ts').includes('dist/button.js'));
    assert.ok(modulePathCandidates('components/rating/rating.js').includes('dist/components/rating/rating.js'));
  });
});

const element = (tagName: string, name: string, path: string) => ({
  kind: 'javascript-module',
  path,
  declarations: [{ kind: 'class', name, tagName, customElement: true }],
  exports: [],
});

/** The module that calls `customElements.define`, as analyzers record it. */
const definition = (tagName: string, name: string, path: string, module: string) => ({
  kind: 'javascript-module',
  path,
  declarations: [],
  exports: [{ kind: 'custom-element-definition', name: tagName, declaration: { name, module } }],
});

describe('Project.getSetup', () => {
  let project: Project;
  let remove: () => Promise<void>;

  before(async () => {
    const fixture = await writeTree({
      'package.json': {
        name: 'app',
        dependencies: { plain: '1.0.0', awesome: '3.16.0', sourcey: '2.0.0', closed: '1.0.0' },
      },
      // Paths as published, with no exports field.
      'node_modules/plain/package.json': { name: 'plain', version: '1.0.0', customElements: 'custom-elements.json' },
      'node_modules/plain/custom-elements.json': {
        schemaVersion: '1.0.0',
        modules: [element('p-button', 'PButton', 'button.js')],
      },
      'node_modules/plain/button.js': '',
      // The manifest leaves out dist/, and exports map dist/ files.
      'node_modules/awesome/package.json': {
        name: 'awesome',
        version: '3.16.0',
        customElements: 'dist/custom-elements.json',
        exports: { './dist/*': './dist/*' },
      },
      'node_modules/awesome/dist/custom-elements.json': {
        schemaVersion: '1.0.0',
        modules: [element('wa-rating', 'WaRating', 'components/rating/rating.js')],
      },
      'node_modules/awesome/dist/components/rating/rating.js': '',
      // The manifest names TypeScript source; the package ships dist/*.js behind a pattern export.
      'node_modules/sourcey/package.json': {
        name: 'sourcey',
        version: '2.0.0',
        customElements: 'custom-elements.json',
        exports: { './*': './dist/*.js' },
      },
      'node_modules/sourcey/custom-elements.json': {
        schemaVersion: '1.0.0',
        modules: [
          element('s-card', 'SCard', 'src/card.ts'),
          definition('s-card', 'SCard', 'src/define.ts', 'src/card.ts'),
        ],
      },
      'node_modules/sourcey/dist/define.js': '',
      // The file exists but isn't exported, and another component's file is missing.
      'node_modules/closed/package.json': {
        name: 'closed',
        version: '1.0.0',
        customElements: 'custom-elements.json',
        exports: { '.': './index.js' },
      },
      'node_modules/closed/custom-elements.json': {
        schemaVersion: '1.0.0',
        modules: [element('c-tag', 'CTag', 'tag.js'), element('c-gone', 'CGone', 'gone.js')],
      },
      'node_modules/closed/tag.js': '',
      // The project's own component.
      'src/custom-elements.json': { schemaVersion: '1.0.0', modules: [element('my-app', 'MyApp', 'app.ts')] },
      'src/app.ts': '',
    });
    remove = fixture.remove;
    const opened = await Project.open(nodeHost, [fixture.folder]);
    assert.ok(opened);
    project = opened;
  });
  after(() => remove());

  it('imports a file the manifest names directly', async () => {
    assert.deepEqual(await project.getSetup('p-button'), {
      tagName: 'p-button',
      library: 'plain',
      version: '1.0.0',
      module: 'button.js',
      import: "import 'plain/button.js';",
      warnings: [],
    });
  });

  it('finds the built file when the manifest leaves out dist/', async () => {
    const setup = await project.getSetup('wa-rating');
    assert.equal(setup?.import, "import 'awesome/dist/components/rating/rating.js';");
    assert.equal(setup?.module, 'dist/components/rating/rating.js');
  });

  it('prefers the definition module and maps it through a pattern export', async () => {
    const setup = await project.getSetup('s-card');
    assert.equal(setup?.import, "import 'sourcey/define';");
    assert.deepEqual(setup?.warnings, []);
  });

  it("warns instead of guessing when the file isn't exported or doesn't exist", async () => {
    const tag = await project.getSetup('c-tag');
    assert.equal(tag?.import, undefined);
    assert.match(tag?.warnings[0] ?? '', /doesn't export tag\.js/);

    const gone = await project.getSetup('c-gone');
    assert.equal(gone?.import, undefined);
    assert.equal(gone?.version, '1.0.0');
    assert.match(gone?.warnings[0] ?? '', /names gone\.js, which isn't in the installed closed/);
  });

  it("points to the project's own module without inventing an import", async () => {
    const setup = await project.getSetup('my-app');
    assert.equal(setup?.module, 'src/app.ts');
    assert.equal(setup?.import, undefined);
    assert.match(setup?.warnings[0] ?? '', /project's own components/);
    assert.equal(await project.getSetup('nope'), undefined);
  });
});
