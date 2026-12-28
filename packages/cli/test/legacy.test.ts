import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import {
  findInFile,
  findLegacyEntries,
  legacyHomeConfigs,
  legacyServerNames,
  removeEntries,
  removeFromFile,
} from '../src/legacy.js';

const none = { ports: [] };
const names = (entries: { name: string }[]) => entries.map(e => e.name);

describe('findLegacyEntries', () => {
  it('finds the names Copy Config gave, whatever they point at', () => {
    const text = JSON.stringify({
      mcpServers: { 'mcp-wcai-http': { url: 'http://127.0.0.1:51234/mcp' }, 'mcp-wcai-sse': {}, other: {} },
    });
    assert.deepEqual(findLegacyEntries(text, 'json', none), [
      { name: 'mcp-wcai-http', url: 'http://127.0.0.1:51234/mcp' },
      { name: 'mcp-wcai-sse' },
    ]);
  });

  it('finds other names by the port and host the old server used', () => {
    const text = JSON.stringify({
      servers: {
        'sse-server': { url: 'http://localhost:4321/sse' },
        windsurf: { serverUrl: 'http://127.0.0.1:4321/mcp' },
        gemini: { httpUrl: 'http://wcai.test:4321/mcp' },
        bridge: { command: 'npx', args: ['mcp-remote', 'http://127.0.0.1:4321/sse'] },
        otherPort: { url: 'http://localhost:9999/sse' },
        otherPath: { url: 'http://localhost:4321/api' },
        otherHost: { url: 'https://example.com:4321/mcp' },
      },
    });
    assert.deepEqual(names(findLegacyEntries(text, 'json', { ports: [4321], hosts: ['wcai.test'] })), [
      'sse-server',
      'windsurf',
      'gemini',
      'bridge',
    ]);
    assert.deepEqual(findLegacyEntries(text, 'json', none), []);
  });

  it("looks in Amp's settings key and Claude Code's projects", () => {
    const amp = JSON.stringify({ 'amp.mcpServers': { 'mcp-wcai-sse': {} } });
    const claude = JSON.stringify({ projects: { '/app': { mcpServers: { 'mcp-wcai-http': {} } } } });
    assert.deepEqual(names(findLegacyEntries(amp, 'json', none)), ['mcp-wcai-sse']);
    assert.deepEqual(names(findLegacyEntries(claude, 'json', none)), ['mcp-wcai-http']);
  });

  it('finds entries in JSON with comments, to remove by hand', () => {
    const text = '{\n  // mine\n  "mcpServers": { "mcp-wcai-http": {}, },\n}\n';
    const [entry] = findLegacyEntries(text, 'json', none);
    assert.equal(entry.name, 'mcp-wcai-http');
    assert.ok(entry.manual);
    assert.equal(removeEntries(text, 'json', ['mcp-wcai-http']), undefined);
  });

  it('copes with empty and broken files', () => {
    for (const text of ['', '{', '[]', 'null', '{"mcpServers": []}']) {
      assert.deepEqual(findLegacyEntries(text, 'json', none), []);
    }
  });
});

describe('removeEntries', () => {
  it('removes only the named servers and keeps the formatting', () => {
    const config = { theme: 'dark', mcpServers: { 'mcp-wcai-http': { url: 'x' }, other: { command: 'x' } } };
    const { 'mcp-wcai-http': _, ...rest } = config.mcpServers;
    const expected = { ...config, mcpServers: rest };

    assert.equal(
      removeEntries(`${JSON.stringify(config, null, 4)}\n`, 'json', legacyServerNames),
      `${JSON.stringify(expected, null, 4)}\n`,
    );
    assert.equal(
      removeEntries(JSON.stringify(config, null, '\t').replaceAll('\n', '\r\n'), 'json', legacyServerNames),
      JSON.stringify(expected, null, '\t').replaceAll('\n', '\r\n'),
    );
    assert.equal(removeEntries(JSON.stringify(config), 'json', legacyServerNames), JSON.stringify(expected));
  });

  it('changes nothing when there is nothing to remove', () => {
    assert.equal(removeEntries('{"mcpServers":{"other":{}}}', 'json', legacyServerNames), undefined);
    assert.equal(removeEntries('[mcp_servers.other]\nurl = "x"\n', 'toml', legacyServerNames), undefined);
  });

  it('removes TOML sections with their sub-sections and keeps the rest', () => {
    const text = [
      'model = "o4"',
      '',
      '[mcp_servers.mcp-wcai-http]',
      'url = "http://127.0.0.1:51234/mcp" # old',
      '',
      '[mcp_servers.mcp-wcai-http.env]',
      'A = "1"',
      '',
      '# my other server',
      '[mcp_servers."other"]',
      'command = "x"',
      '',
    ].join('\n');

    assert.deepEqual(findLegacyEntries(text, 'toml', none), [
      { name: 'mcp-wcai-http', url: 'http://127.0.0.1:51234/mcp' },
    ]);
    assert.equal(
      removeEntries(text, 'toml', ['mcp-wcai-http']),
      'model = "o4"\n\n# my other server\n[mcp_servers."other"]\ncommand = "x"\n',
    );
  });

  it('finds TOML servers by port', () => {
    const text = '[mcp_servers.sse]\nurl = "http://localhost:4321/sse"\n';
    assert.deepEqual(names(findLegacyEntries(text, 'toml', { ports: [4321] })), ['sse']);
    assert.deepEqual(findLegacyEntries(text, 'toml', none), []);
  });

  it('leaves TOML it cannot edit safely alone', () => {
    const multiLine = '[mcp_servers.mcp-wcai-http]\nargs = [\n  "a",\n]\n';
    const inline = '[mcp_servers]\nmcp-wcai-http = { url = "x" }\n';
    const string = 'note = """\n[mcp_servers.mcp-wcai-http]\n"""\n';
    for (const text of [multiLine, inline, string]) {
      assert.ok(findLegacyEntries(text, 'toml', none)[0].manual, text);
      assert.equal(removeEntries(text, 'toml', legacyServerNames), undefined, text);
    }
  });
});

describe('config files', () => {
  it('edits a file, and never one another program owns', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'wcai-legacy-'));
    try {
      const file = join(dir, 'mcp.json');
      const text = JSON.stringify({ mcpServers: { 'mcp-wcai-http': {} } });
      await writeFile(file, text);
      const config = { agent: 'Test', file, format: 'json' as const };
      const owned = { ...config, manual: 'owned' };

      assert.equal((await findInFile(owned, none))[0].manual, 'owned');
      assert.equal(await removeFromFile(owned, legacyServerNames), false);
      assert.equal(await readFile(file, 'utf8'), text);

      assert.equal(await removeFromFile(config, legacyServerNames), true);
      assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), { mcpServers: {} });
      assert.deepEqual(await findInFile({ ...config, file: join(dir, 'missing.json') }, none), []);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('keeps every home config inside the given home folder', () => {
    for (const platform of ['darwin', 'win32', 'linux'] as const) {
      for (const { file } of legacyHomeConfigs('/fake-home', platform)) assert.ok(file.startsWith('/fake-home'), file);
    }
  });
});
