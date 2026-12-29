import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';

const cli = fileURLToPath(new URL('../../dist/wcai.mjs', import.meta.url));

const files: Record<string, object | string> = {
  'package.json': { name: 'app', dependencies: { '@awesome/ui': '^3.0.0' } },
  'node_modules/@awesome/ui/package.json': {
    name: '@awesome/ui',
    version: '3.0.1',
    customElements: 'custom-elements.json',
  },
  'node_modules/@awesome/ui/dialog.js': {},
  'index.html': '<wa-dialog label="Hi"></wa-dialog>',
  'node_modules/@awesome/ui/custom-elements.json': {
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
            summary: 'Dialogs appear above the page.',
            // As the analyzer writes an event dispatched under a constant's name, and an unquoted default.
            attributes: [{ name: 'open', type: { text: 'boolean' }, default: false }],
            events: [{ type: { text: 'CustomEvent' } }, { name: 'wa-show' }],
            slots: [{ name: 'footer' }],
          },
        ],
        exports: [],
      },
    ],
  },
};

async function writeProject(prefix = 'wcai-cli-'): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), prefix));
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), typeof content === 'string' ? content : JSON.stringify(content));
  }
  return root;
}

it('sets a project up and serves it from its own folder, as an agent starts it', async () => {
  const root = await writeProject('wcai cli ');
  const client = new Client({ name: 'wcai-test', version: '0.0.0' });
  try {
    const configs = {
      '.mcp.json': '{\r\n  "mcpServers": { "other": { "command": "x" } }\r\n}\r\n',
      '.cursor/mcp.json': '{}',
      '.codex/config.toml': 'model = "o4"\r\n',
    };
    for (const [path, text] of Object.entries(configs)) {
      await mkdir(dirname(join(root, path)), { recursive: true });
      await writeFile(join(root, path), text);
    }
    const env = { ...process.env, CLAUDE_PROJECT_DIR: '' };
    const init = () => spawnSync(process.execPath, [cli, 'init'], { cwd: root, encoding: 'utf8', env });
    const written = () => Promise.all([...Object.keys(configs), 'AGENTS.md'].map(f => readFile(join(root, f), 'utf8')));

    assert.equal(init().status, 0);
    const first = await written();
    for (const text of first) assert.match(text, /wcai/);
    assert.match(first[0], /"other"/);
    assert.equal(init().status, 0);
    assert.deepEqual(await written(), first);

    await client.connect(new StdioClientTransport({ command: process.execPath, args: [cli, 'mcp'], cwd: root }));
    const { structuredContent } = await client.callTool({ name: 'find_components', arguments: { query: 'dialog' } });
    assert.equal((structuredContent as { components: { tagName: string }[] }).components[0].tagName, 'wa-dialog');
  } finally {
    await client.close();
    await rm(root, { recursive: true, force: true });
  }
});

it("completes a wrapper with the API it inherits, and says when it can't", async () => {
  const root = await writeProject();
  const superclass = { name: 'WaDialog', package: '@awesome/ui/dialog.js' };
  const declaration = { kind: 'class', name: 'MyDialog', tagName: 'my-dialog', customElement: true, superclass };
  const manifest = { modules: [{ kind: 'javascript-module', path: 'my-dialog.js', declarations: [declaration] }] };
  await writeFile(join(root, 'custom-elements.json'), JSON.stringify(manifest));

  const client = new Client({ name: 'wcai-test', version: '0.0.0' });
  const args = ['--root', root, '--offline'];
  const get = async () => {
    const { structuredContent } = await client.callTool({ name: 'get_component', arguments: { tagName: 'my-dialog' } });
    const { stdout } = spawnSync(process.execPath, [cli, 'get', 'my-dialog', ...args], { encoding: 'utf8' });
    return { component: structuredContent as { note?: string; slots?: unknown }, stdout };
  };
  try {
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [cli, 'mcp', ...args] }));
    const complete = await get();
    assert.deepEqual(complete.component.slots, [{ name: 'footer' }]);
    assert.equal(complete.component.note, undefined);
    assert.match(complete.stdout, /slots:\n {2}footer/);
    assert.doesNotMatch(complete.stdout, /Note:/);

    await rm(join(root, 'node_modules'), { recursive: true });
    const incomplete = await get();
    assert.equal(incomplete.component.slots, undefined);
    assert.match(incomplete.component.note ?? '', /may be incomplete.*WaDialog in @awesome\/ui/);
    assert.match(incomplete.stdout, /\nNote: This list may be incomplete/);
  } finally {
    await client.close();
    await rm(root, { recursive: true, force: true });
  }
});

it('says nothing about stylesheets when it has no import to give', async () => {
  const root = await writeProject();
  const client = new Client({ name: 'wcai-test', version: '0.0.0' });
  try {
    await rm(join(root, 'node_modules/@awesome/ui/dialog.js'));
    await client.connect(
      new StdioClientTransport({ command: process.execPath, args: [cli, 'mcp', '--root', root, '--offline'] }),
    );
    const { structuredContent } = await client.callTool({ name: 'get_setup', arguments: { tagName: 'wa-dialog' } });
    const setup = structuredContent as Record<string, unknown>;
    assert.equal(setup.tagName, 'wa-dialog');
    assert.equal(setup.import, undefined);
    assert.equal(setup.note, undefined);
  } finally {
    await client.close();
    await rm(root, { recursive: true, force: true });
  }
});

for (const era of ['modern', 'legacy'] as const) {
  describe(`wcai mcp (${era} client)`, () => {
    let root: string;
    let client: Client;

    before(async () => {
      root = await writeProject();

      client = new Client(
        { name: 'wcai-test', version: '0.0.0' },
        era === 'modern' ? { versionNegotiation: { mode: 'auto' } } : undefined,
      );
      const transport = new StdioClientTransport({
        command: process.execPath,
        args: [cli, 'mcp', '--root', root],
        env: { ...process.env, WCAI_OFFLINE: '1' },
      });
      await client.connect(transport, era === 'legacy' ? { prior: { kind: 'legacy' } } : undefined);
    });

    after(async () => {
      await client.close();
      await rm(root, { recursive: true, force: true });
    });

    it(`negotiates the ${era} protocol`, () => {
      const version = client.getNegotiatedProtocolVersion();
      if (era === 'modern') assert.equal(version, '2026-07-28');
      else assert.match(version ?? '', /^2025-/);
    });

    it('offers the six tools', async () => {
      const { tools } = await client.listTools();
      assert.deepEqual(tools.map(t => t.name).sort(), [
        'find_components',
        'find_usages',
        'get_component',
        'get_setup',
        'get_usage',
        'list_libraries',
      ]);
      assert.ok(tools.every(t => t.outputSchema != null));
    });

    it('lists libraries with manifest paths relative to the project', async () => {
      const result = await client.callTool({ name: 'list_libraries', arguments: {} });
      assert.deepEqual(result.structuredContent, {
        libraries: [
          {
            name: '@awesome/ui',
            manifest: join('node_modules', '@awesome', 'ui', 'custom-elements.json'),
            isLocal: false,
            componentCount: 1,
          },
        ],
        uninstalledFolders: [],
      });
    });

    it('finds components and returns the JSON as text too', async () => {
      const result = await client.callTool({ name: 'find_components', arguments: { query: 'dialog' } });
      const expected = {
        total: 1,
        components: [
          {
            tagName: 'wa-dialog',
            name: 'WaDialog',
            description: 'Dialogs appear above the page.',
            library: '@awesome/ui',
          },
        ],
      };
      assert.deepEqual(result.structuredContent, expected);
      assert.deepEqual(result.content, [{ type: 'text', text: JSON.stringify(expected) }]);
    });

    it('suggests what to try when a search finds nothing', async () => {
      const result = await client.callTool({ name: 'find_components', arguments: { query: 'xylophone' } });
      const { total, hint } = result.structuredContent as { total: number; hint: string };
      assert.equal(total, 0);
      assert.match(hint, /other words.*empty query/);
      assert.doesNotMatch(hint, /installed/);
    });

    it('gets only the requested sections of a component', async () => {
      const result = await client.callTool({
        name: 'get_component',
        arguments: { tagName: 'wa-dialog', sections: ['slots'] },
      });
      assert.deepEqual(result.structuredContent, {
        tagName: 'wa-dialog',
        name: 'WaDialog',
        description: 'Dialogs appear above the page.',
        library: '@awesome/ui',
        modulePath: 'dialog.js',
        slots: [{ name: 'footer' }],
      });
    });

    it('gets a component whose manifest has an unnamed event and a default that is not text', async () => {
      const result = await client.callTool({ name: 'get_component', arguments: { tagName: 'wa-dialog' } });
      assert.equal(result.isError, undefined);
      const { attributes, events } = result.structuredContent as Record<string, unknown>;
      assert.deepEqual(attributes, [{ name: 'open', type: 'boolean', default: 'false' }]);
      assert.deepEqual(events, [{ name: 'wa-show' }]);
    });

    it('says how to import a component', async () => {
      const result = await client.callTool({ name: 'get_setup', arguments: { tagName: 'wa-dialog' } });
      assert.deepEqual(result.structuredContent, {
        tagName: 'wa-dialog',
        library: '@awesome/ui',
        warnings: [],
        version: '3.0.1',
        module: 'dialog.js',
        import: "import '@awesome/ui/dialog.js';",
        note: "This doesn't check whether the library also needs a stylesheet or theme; its docs say.",
      });
    });

    it("finds the project's usages of a component", async () => {
      const result = await client.callTool({ name: 'find_usages', arguments: { tagName: 'wa-dialog' } });
      assert.deepEqual(result.structuredContent, {
        total: 1,
        usages: [{ file: 'index.html', line: 1, text: '<wa-dialog label="Hi"></wa-dialog>' }],
      });

      const usage = await client.callTool({ name: 'get_usage', arguments: { tagName: 'wa-dialog' } });
      assert.equal((usage.structuredContent as { projectUsages: { total: number } }).projectUsages.total, 1);
    });

    it('reports an unknown tag name as a tool error', async () => {
      const result = await client.callTool({ name: 'get_component', arguments: { tagName: 'wa-missing' } });
      assert.equal(result.isError, true);
      assert.match(JSON.stringify(result.content), /find_components/);
    });
  });
}

describe('excluded libraries', () => {
  const manifestPath = 'node_modules/@awesome/ui/custom-elements.json';
  let root: string;

  before(async () => {
    root = await writeProject();
  });
  after(() => rm(root, { recursive: true, force: true }));

  async function writeSettings(text: string | undefined) {
    await rm(join(root, '.vscode'), { recursive: true, force: true });
    if (text == null) return;
    await mkdir(join(root, '.vscode'));
    await writeFile(join(root, '.vscode/settings.json'), text);
  }

  function run(...args: string[]) {
    return spawnSync(process.execPath, [cli, ...args, '--root', root, '--offline'], { encoding: 'utf8' });
  }

  function listed(...args: string[]): string[] {
    const { stdout } = run('list', '--json', ...args);
    return (JSON.parse(stdout) as { libraries: { name: string }[] }).libraries.map(l => l.name);
  }

  async function withClient(args: string[], test: (client: Client) => Promise<void>) {
    const client = new Client({ name: 'wcai-test', version: '0.0.0' }, { versionNegotiation: { mode: 'auto' } });
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [cli, 'mcp', '--root', root, ...args],
        env: { ...process.env, WCAI_OFFLINE: '1' },
      }),
    );
    try {
      await test(client);
    } finally {
      await client.close();
    }
  }

  async function assertExcluded(client: Client) {
    const list = await client.callTool({ name: 'list_libraries', arguments: {} });
    assert.deepEqual((list.structuredContent as { libraries: unknown[] }).libraries, []);
    const found = await client.callTool({ name: 'find_components', arguments: { query: '' } });
    assert.deepEqual(found.structuredContent, { total: 0, components: [] });
    for (const name of ['get_component', 'get_setup', 'get_usage', 'find_usages']) {
      const result = await client.callTool({ name, arguments: { tagName: 'wa-dialog' } });
      assert.equal(result.isError, true, name);
    }
  }

  it('leaves --exclude manifests out of every tool', async () => {
    await writeSettings(undefined);
    await withClient(['--exclude', '@awesome/ui'], assertExcluded);
  });

  it('takes a name, path or URI with --exclude, more than once', async () => {
    await writeSettings(undefined);
    const uri = pathToFileURL(join(root, manifestPath)).href;
    assert.deepEqual(listed(), ['@awesome/ui']);
    assert.deepEqual(listed('--exclude', 'other'), ['@awesome/ui']);
    for (const entry of ['@awesome/ui', manifestPath, `./${manifestPath}`, uri, uri.replace('@', '%40')]) {
      assert.deepEqual(listed('--exclude', 'other', '--exclude', entry), [], entry);
    }
    assert.equal(run('get', 'wa-dialog', '--exclude', '@awesome/ui').status, 1);
  });

  it('reads .vscode/settings.json, with comments and trailing commas, fresh on every call', async () => {
    await writeSettings(undefined);
    await withClient([], async client => {
      const before = await client.callTool({ name: 'find_components', arguments: { query: '' } });
      assert.equal((before.structuredContent as { total: number }).total, 1);

      await writeSettings(`{
        // Use the design system's own components
        "editor.rulers": [80, /* wide */ 120,],
        "example": "https://a.example/*,]*/",
        "wcai.manifests.exclude": [
          "file:///home/someone/app/node_modules/%40awesome/ui/custom-elements.json",
        ],
      }`);
      await assertExcluded(client);
    });
  });

  it('only matches a URI from another project when it comes from the settings', async () => {
    await writeSettings(undefined);
    assert.deepEqual(listed('--exclude', `file:///home/someone/app/${manifestPath}`), ['@awesome/ui']);
  });

  it('carries on when .vscode/settings.json is malformed', async () => {
    await writeSettings('{ "wcai.manifests.exclude": [');
    const { stdout, stderr } = run('list');
    assert.match(stdout, /@awesome\/ui/);
    assert.match(stderr, /Unable to read settings/);
  });
});
