import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';

const cli = fileURLToPath(new URL('../../dist/wcai.mjs', import.meta.url));

const cdn = 'https://cdn.jsdelivr.net/npm/ui@1.0.0/';
const published = {
  [`${cdn}package.json`]: { name: 'ui', version: '1.0.0', customElements: 'custom-elements.json' },
  [`${cdn}ui-card.js`]: {},
  [`${cdn}llms.txt`]: {},
  [`${cdn}custom-elements.json`]: {
    schemaVersion: '1.0.0',
    modules: [
      {
        kind: 'javascript-module',
        path: 'ui-card.js',
        declarations: [{ kind: 'class', name: 'UiCard', tagName: 'ui-card', customElement: true }],
        exports: [],
      },
    ],
  },
};
/** Stands in for jsDelivr in the server's own process. */
const registry = `const files = ${JSON.stringify(published)};
globalThis.fetch = async url => new Response(JSON.stringify(files[url]), { status: files[url] ? 200 : 404 });`;

describe("dependencies that aren't installed", () => {
  let root: string;
  before(async () => {
    root = await mkdtemp(join(tmpdir(), 'wcai-uninstalled-'));
    await writeFile(join(root, 'package.json'), JSON.stringify({ name: 'app', dependencies: { ui: '1.0.0' } }));
    await writeFile(join(root, 'registry.mjs'), registry);
  });
  after(() => rm(root, { recursive: true, force: true }));

  const nodeArgs = (...args: string[]) => [
    '--import',
    pathToFileURL(join(root, 'registry.mjs')).href,
    cli,
    ...args,
    '--root',
    root,
  ];
  const env = { ...process.env, WCAI_OFFLINE: '' };

  async function call(name: string, args: Record<string, unknown>, ...options: string[]) {
    const client = new Client({ name: 'wcai-test', version: '0.0.0' }, { versionNegotiation: { mode: 'auto' } });
    await client.connect(
      new StdioClientTransport({ command: process.execPath, args: nodeArgs('mcp', ...options), env }),
    );
    try {
      return await client.callTool({ name, arguments: args });
    } finally {
      await client.close();
    }
  }
  const run = (...args: string[]) => spawnSync(process.execPath, nodeArgs(...args), { encoding: 'utf8', env });

  it('are given as the reason a component is missing, with offline mode when it is on', async () => {
    for (const name of ['get_component', 'get_setup', 'get_usage']) {
      const result = await call(name, { tagName: 'ui-card' }, '--offline');
      assert.equal(result.isError, true, name);
      assert.match(
        JSON.stringify(result.content),
        /find_components to search.*Not all of this project's dependencies are installed.*offline mode/i,
        name,
      );
    }
    assert.match(
      run('get', 'ui-card', '--offline').stderr,
      /wcai search.*Not all of this project's dependencies are installed.*offline mode/i,
    );

    const online = JSON.stringify((await call('get_component', { tagName: 'ui-other' })).content);
    assert.match(online, /find_components to search.*Not all of this project's dependencies are installed/);
    assert.doesNotMatch(online, /offline mode/i);
  });

  it("aren't looked up when the project's VS Code settings turn on offline mode", async () => {
    const settings = join(root, '.vscode', 'settings.json');
    await mkdir(join(root, '.vscode'));
    try {
      await writeFile(settings, '{ // Private packages\n "wcai.mcp.offline": true, }');
      assert.match(JSON.stringify((await call('get_component', { tagName: 'ui-card' })).content), /offline mode/i);
      assert.match(run('get', 'ui-card').stderr, /offline mode/i);

      await writeFile(settings, '{ "wcai.mcp.offline": false }');
      assert.notEqual((await call('get_component', { tagName: 'ui-card' })).isError, true);
      assert.match(run('get', 'ui-card', '--offline').stderr, /offline mode/i);

      await writeFile(settings, '{ "wcai.mcp.offline": "true" }');
      assert.match(run('get', 'ui-card').stderr, /offline mode/i);
    } finally {
      await rm(join(root, '.vscode'), { recursive: true });
    }
  });

  it("aren't looked up while the project's VS Code settings can't be read", async t => {
    const settings = join(root, '.vscode', 'settings.json');
    const on = '{ "wcai.mcp.offline": true }';
    const client = new Client({ name: 'wcai-test', version: '0.0.0' }, { versionNegotiation: { mode: 'auto' } });
    await client.connect(new StdioClientTransport({ command: process.execPath, args: nodeArgs('mcp'), env }));
    const find = async () =>
      JSON.stringify((await client.callTool({ name: 'get_component', arguments: { tagName: 'ui-card' } })).content);
    const unreadable = /settings\.json couldn't be read, so they weren't looked up on jsDelivr/;
    await mkdir(join(root, '.vscode'));
    try {
      assert.doesNotMatch(await find(), /No component/, 'no settings file');

      await writeFile(settings, '{ "editor.tabSize": 2 "wcai.mcp.offline": true }');
      assert.match(await find(), unreadable, 'missing comma');
      assert.match(run('get', 'ui-card').stderr, unreadable);

      await writeFile(settings, Buffer.from(`\ufeff${on}`, 'utf16le'));
      assert.match(await find(), unreadable, 'UTF-16');

      await writeFile(settings, '{}');
      assert.doesNotMatch(await find(), /No component/, 'fixed');

      if (process.platform === 'win32' || process.getuid?.() === 0) return t.diagnostic('file modes not checked');
      await chmod(settings, 0);
      assert.match(await find(), unreadable, 'no permission');
    } finally {
      await client.close();
      await rm(join(root, '.vscode'), { recursive: true });
    }
  });

  it("are said not to be looked up when package-lock.json doesn't show they're public", async () => {
    const lockfile = join(root, 'package-lock.json');
    const write = (resolved: string) =>
      writeFile(lockfile, JSON.stringify({ packages: { 'node_modules/ui': { version: '1.0.0', resolved } } }));
    const unconfirmed =
      /Not all of this project's dependencies are installed.*`package-lock\.json` doesn't show as public aren't looked up/;
    try {
      await write('https://npm.acme.example/ui/-/ui-1.0.0.tgz');
      assert.match(JSON.stringify((await call('get_component', { tagName: 'ui-card' })).content), unconfirmed);
      assert.match(run('get', 'ui-card').stderr, unconfirmed);
      assert.doesNotMatch(run('get', 'ui-card', '--offline').stderr, /doesn't show as public/);

      await write('https://registry.npmjs.org/ui/-/ui-1.0.0.tgz');
      assert.equal(run('get', 'ui-card').status, 0);
      const other = run('get', 'ui-other').stderr;
      assert.match(other, /Not all of this project's dependencies are installed/);
      assert.doesNotMatch(other, /doesn't show as public/);
    } finally {
      await rm(lockfile);
    }
  });

  it('are given as the reason a search finds nothing', async () => {
    const found = (await call('find_components', { query: 'card' }, '--offline')).structuredContent;
    assert.match(
      (found as { hint: string }).hint,
      /other words.*Not all of this project's dependencies are installed.*offline mode/i,
    );
    assert.match(
      run('search', 'card', '--offline').stdout,
      /other words.*Not all of this project's dependencies are installed.*offline mode/i,
    );
  });

  it('are said to need installing before their import works', async () => {
    const setup = (await call('get_setup', { tagName: 'ui-card' })).structuredContent as Record<string, unknown>;
    assert.equal(setup.import, "import 'ui/ui-card.js';");
    assert.match(String(setup.warnings), /ui wasn't found in this project's `node_modules`/);
  });

  it('are given as the reason for having no examples', async () => {
    const usage = (await call('get_usage', { tagName: 'ui-card' })).structuredContent as Record<string, unknown>;
    assert.deepEqual(usage.examples, []);
    assert.deepEqual(usage.guides, [`${cdn}llms.txt`]);
    assert.match(String(usage.note), /examples and some of its guides are missing/);
    assert.match(run('usage', 'ui-card').stdout, /examples and some of its guides are missing/);
  });
});
