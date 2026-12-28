import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { Project } from '../src/index.js';
import { nodeHost, writeTree } from './fixtures.js';

const reference = `# Dialog

\`<aw-dialog>\`

\`\`\`html
<aw-dialog label="Dialog">Hello</aw-dialog>
\`\`\`

\`\`\`js
import 'ui/dialog.js';
\`\`\`

\`\`\`html
<aw-dialog label="Form"><aw-button slot="footer">Save</aw-button></aw-dialog>
\`\`\`

\`\`\`html
<p>third</p>
\`\`\`
`;

describe('usage', () => {
  let project: Project;
  let remove: () => Promise<void>;

  before(async () => {
    const fixture = await writeTree({
      'package.json': { name: 'app', dependencies: { ui: '1.0.0' } },
      'index.html': '<body>\n  <aw-dialog label="Hi">\n  <aw-dialog-panel></aw-dialog-panel>\n</body>\n',
      'src/app.tsx': 'export const App = () => <aw-dialog open />;\n',
      'src/notes.txt': '<aw-dialog> in a text file\n',
      'dist/index.html': '<aw-dialog></aw-dialog>\n',
      'node_modules/ui/package.json': { name: 'ui', version: '1.0.0', customElements: 'custom-elements.json' },
      'node_modules/ui/custom-elements.json': {
        schemaVersion: '1.0.0',
        modules: [
          {
            kind: 'javascript-module',
            path: 'dialog.js',
            declarations: [
              {
                kind: 'class',
                name: 'AwDialog',
                tagName: 'aw-dialog',
                customElement: true,
                documentation: 'https://ui.example/docs/dialog',
                dependencies: ['aw-button'],
              },
              { kind: 'class', name: 'AwButton', tagName: 'aw-button', customElement: true },
            ],
            exports: [],
          },
        ],
      },
      'node_modules/ui/index.html': '<aw-dialog></aw-dialog>\n',
      'node_modules/ui/llms.txt': '# UI\n',
      'node_modules/ui/dist/skills/ui/SKILL.md': '---\nname: ui\n---\n',
      'node_modules/ui/dist/skills/ui/references/components/dialog.md': reference,
      'node_modules/ui/dist/skills/ui-design/SKILL.md': '---\nname: ui-design\n---\n',
    });
    remove = fixture.remove;
    const opened = await Project.open(nodeHost, [fixture.folder]);
    assert.ok(opened);
    project = opened;
  });
  after(() => remove());

  it("finds the project's usages, skipping dependencies, build output and other files", async () => {
    assert.deepEqual(await project.findUsages('aw-dialog'), {
      total: 2,
      usages: [
        { file: 'index.html', line: 2, text: '<aw-dialog label="Hi">' },
        { file: 'src/app.tsx', line: 1, text: 'export const App = () => <aw-dialog open />;' },
      ],
    });
  });

  it('keeps counting past the limit', async () => {
    const found = await project.findUsages('aw-dialog', 1);
    assert.equal(found.total, 2);
    assert.equal(found.usages.length, 1);
  });

  it("combines the library's guidance with the project's usages", async () => {
    const usage = await project.getUsage('aw-dialog');
    assert.deepEqual(usage, {
      tagName: 'aw-dialog',
      library: 'ui',
      documentation: 'https://ui.example/docs/dialog',
      uses: ['aw-button'],
      examples: [
        '<aw-dialog label="Dialog">Hello</aw-dialog>',
        '<aw-dialog label="Form"><aw-button slot="footer">Save</aw-button></aw-dialog>',
      ],
      reference: 'node_modules/ui/dist/skills/ui/references/components/dialog.md',
      guides: [
        'node_modules/ui/llms.txt',
        'node_modules/ui/dist/skills/ui/SKILL.md',
        'node_modules/ui/dist/skills/ui-design/SKILL.md',
      ],
      projectUsages: await project.findUsages('aw-dialog', 5),
    });
  });

  it('returns no examples when the library ships none', async () => {
    const usage = await project.getUsage('aw-button');
    assert.deepEqual(usage?.examples, []);
    assert.equal(usage?.reference, undefined);
    assert.equal(usage?.projectUsages.total, 0);
    assert.equal(await project.getUsage('nope'), undefined);
  });
});
