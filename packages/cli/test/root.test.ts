import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, parse } from 'node:path';
import { after, before, beforeEach, describe, it } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';

const cli = fileURLToPath(new URL('../../dist/wcai.mjs', import.meta.url));

/** Logs each folder read and request. Folders outside the test's own read as empty, so no real one is ever searched. */
const spy = (root: string, log: string) => `import { appendFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
const { readdir } = fs;
fs.readdir = async (folder, ...rest) => {
  appendFileSync(${JSON.stringify(log)}, 'read ' + folder + '\\n');
  return String(folder).startsWith(${JSON.stringify(root)}) ? readdir(folder, ...rest) : [];
};
syncBuiltinESMExports();
globalThis.fetch = async url => {
  appendFileSync(${JSON.stringify(log)}, 'fetch ' + url + '\\n');
  return new Response('', { status: 404 });
};`;

describe('starting outside a project', () => {
  const disk = parse(tmpdir()).root;
  let root: string;
  let home: string;
  let env: Record<string, string>;
  before(async () => {
    root = await realpath(await mkdtemp(join(tmpdir(), 'wcai-root-')));
    home = join(root, 'home');
    await mkdir(join(home, 'secret'), { recursive: true });
    const secret = { name: 'secret', dependencies: { '@private/ui': '1.0.0' } };
    await writeFile(join(home, 'secret', 'package.json'), JSON.stringify(secret));
    await writeFile(join(root, 'spy.mjs'), spy(root, join(root, 'log')));
    await symlink(home, join(root, 'link'), 'junction');
    env = { ...(process.env as Record<string, string>), WCAI_OFFLINE: '', CLAUDE_PROJECT_DIR: '' };
    Object.assign(env, { HOME: home, USERPROFILE: home });
  });
  beforeEach(() => writeFile(join(root, 'log'), ''));
  after(() => rm(root, { recursive: true, force: true }));

  const nodeArgs = (...args: string[]) => ['--import', pathToFileURL(join(root, 'spy.mjs')).href, cli, ...args];
  const run = (cwd: string, more: Record<string, string>, ...args: string[]) =>
    spawnSync(process.execPath, nodeArgs(...args), { cwd, encoding: 'utf8', env: { ...env, ...more } });
  const logged = () => readFile(join(root, 'log'), 'utf8');

  it('answers every MCP tool call with what to do, and searches and sends nothing', async () => {
    for (const [cwd, reason] of [
      [
        home,
        /started in .*home, your home folder\. Start it in your project folder instead\. If it always starts here, add --root with/,
      ],
      [
        disk,
        /started in .*, the top of a disk\. Start it in your project folder instead\. If it always starts here, add --root with/,
      ],
    ] as const) {
      const client = new Client({ name: 'wcai-test', version: '0.0.0' });
      await client.connect(new StdioClientTransport({ command: process.execPath, args: nodeArgs('mcp'), cwd, env }));
      try {
        const { tools } = await client.listTools();
        assert.equal(tools.length, 6);
        for (const { name } of tools) {
          const result = await client.callTool({ name, arguments: { query: 'dialog', tagName: 'wa-dialog' } });
          assert.equal(result.isError, true, name);
          assert.match(JSON.stringify(result.content), reason, name);
        }
      } finally {
        await client.close();
      }
    }
    assert.equal(await logged(), '');
  });

  it('stops the other commands, init included', async () => {
    const reading = [['list'], ['search', 'x'], ['get', 'x-y'], ['setup', 'x-y'], ['usage', 'x-y']];
    // Only the fake home gets init, which would write to a real disk if this failed.
    for (const [cwd, commands] of [
      [home, [...reading, ['init']]],
      [disk, reading],
    ] as const) {
      for (const args of commands) {
        const { status, stdout, stderr } = run(cwd, {}, ...args);
        assert.equal(status, 1, args[0]);
        assert.equal(stdout, '', args[0]);
        assert.match(stderr, /Start it in your project folder instead/, args[0]);
      }
    }
    assert.equal(await logged(), '');
    assert.deepEqual(await readdir(home), ['secret']);
  });

  it('knows the home folder by another path, and when an agent names it as the project', async () => {
    const link = join(root, 'link');
    for (const [cwd, more] of [
      [home, { HOME: link, USERPROFILE: link }],
      [root, { CLAUDE_PROJECT_DIR: link }],
      [root, { CLAUDE_PROJECT_DIR: home }],
    ] as const) {
      assert.match(run(cwd, more, 'list').stderr, /your home folder/);
    }
    assert.match(run(home, {}, 'list', '--root', '').stderr, /your home folder/, 'an empty --root');
    assert.equal(await logged(), '');
  });

  it('still searches a folder given with --root, or inside the home folder', async () => {
    assert.equal(run(home, {}, 'list', '--root', home).status, 0);
    assert.match(await logged(), /^read .*secret[\s\S]*^fetch .*@private/m);

    await writeFile(join(root, 'log'), '');
    assert.equal(run(join(home, 'secret'), {}, 'list', '--offline').status, 0);
    assert.match(await logged(), /^read .*secret/m);
    assert.equal(
      run(root, { HOME: join(root, 'gone'), USERPROFILE: join(root, 'gone') }, 'list', '--offline').status,
      0,
    );
  });
});
