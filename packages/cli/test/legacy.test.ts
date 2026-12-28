import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import type { OldAddress } from '../src/legacy.js';
import { findInFile, findLegacyEntries, legacyHomeConfigs, removeEntries, removeFromFile } from '../src/legacy.js';

const none = { ports: [] };
const names = (entries: { name: string }[]) => entries.map(e => e.name);

/** Removes every old entry found, as the clean-up does when all are left ticked. */
const removeAll = (text: string, format: 'json' | 'toml', old: OldAddress = none) =>
  removeEntries(text, format, findLegacyEntries(text, format, old), old);

describe('findLegacyEntries', () => {
  it('finds the names Copy Config gave, whatever they point at', () => {
    const text = JSON.stringify({
      mcpServers: { 'mcp-wcai-http': { url: 'http://127.0.0.1:51234/mcp' }, 'mcp-wcai-sse': {}, other: {} },
    });
    assert.deepEqual(findLegacyEntries(text, 'json', none), [
      { name: 'mcp-wcai-http', path: ['mcpServers', 'mcp-wcai-http'], url: 'http://127.0.0.1:51234/mcp' },
      { name: 'mcp-wcai-sse', path: ['mcpServers', 'mcp-wcai-sse'] },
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
    assert.equal(removeAll(text, 'json'), undefined);
  });

  it('copes with empty and broken files', () => {
    for (const text of ['', '{', '[]', 'null', '{"mcpServers": []}']) {
      assert.deepEqual(findLegacyEntries(text, 'json', none), []);
    }
  });
});

describe('removeEntries', () => {
  it('leaves a working server that shares a name with an old one', () => {
    const old = { ports: [4321] };
    const working = { command: 'npx', args: ['-y', '@wc-ai/cli', 'mcp'] };
    const text = JSON.stringify({
      mcpServers: { wcai: { url: 'http://127.0.0.1:4321/mcp' } },
      servers: { wcai: working },
    });
    assert.equal(removeAll(text, 'json', old), JSON.stringify({ mcpServers: {}, servers: { wcai: working } }));
  });

  it('leaves an entry that was replaced after it was listed', () => {
    const old = { ports: [4321] };
    const json = (url: string) => JSON.stringify({ mcpServers: { wcai: { url } } });
    const toml = (url: string) => `[mcp_servers.wcai]\nurl = "${url}"\n`;
    for (const [format, write] of [
      ['json', json],
      ['toml', toml],
    ] as const) {
      const listed = findLegacyEntries(write('http://127.0.0.1:4321/mcp'), format, old);
      assert.equal(listed.length, 1);
      assert.equal(removeEntries(write('https://example.com/mcp'), format, listed, old), undefined);
    }
  });

  it('removes only the named servers and keeps the formatting', () => {
    const config = { theme: 'dark', mcpServers: { 'mcp-wcai-http': { url: 'x' }, other: { command: 'x' } } };
    const { 'mcp-wcai-http': _, ...rest } = config.mcpServers;
    const expected = { ...config, mcpServers: rest };

    assert.equal(removeAll(`${JSON.stringify(config, null, 4)}\n`, 'json'), `${JSON.stringify(expected, null, 4)}\n`);
    assert.equal(
      removeAll(JSON.stringify(config, null, '\t').replaceAll('\n', '\r\n'), 'json'),
      JSON.stringify(expected, null, '\t').replaceAll('\n', '\r\n'),
    );
    assert.equal(removeAll(JSON.stringify(config), 'json'), JSON.stringify(expected));
  });

  it('leaves JSON that writing back would change to a person', () => {
    const text = '{ "id": 12345678901234567890, "mcpServers": { "mcp-wcai-http": {} } }';
    assert.match(findLegacyEntries(text, 'json', none)[0].manual ?? '', /repeated keys or numbers/);
    assert.equal(removeAll(text, 'json'), undefined);
  });

  it('changes nothing when there is nothing to remove', () => {
    assert.equal(removeAll('{"mcpServers":{"other":{}}}', 'json'), undefined);
    assert.equal(removeAll('[mcp_servers.other]\nurl = "x"\n', 'toml'), undefined);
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
      { name: 'mcp-wcai-http', path: ['mcp_servers', 'mcp-wcai-http'], url: 'http://127.0.0.1:51234/mcp' },
    ]);
    assert.equal(removeAll(text, 'toml'), 'model = "o4"\n\n# my other server\n[mcp_servers."other"]\ncommand = "x"\n');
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
      assert.equal(removeAll(text, 'toml'), undefined, text);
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
      const entries = await findInFile(config, none);
      const owned = { ...config, manual: 'owned' };

      assert.equal((await findInFile(owned, none))[0].manual, 'owned');
      assert.equal(await removeFromFile(owned, entries, none), false);
      assert.equal(await readFile(file, 'utf8'), text);

      assert.equal(await removeFromFile(config, entries, none), true);
      assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), { mcpServers: {} });
      assert.deepEqual(await findInFile({ ...config, file: join(dir, 'missing.json') }, none), []);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("lists what's in a file that isn't UTF-8, to remove by hand", async () => {
    const folder = await mkdtemp(join(tmpdir(), 'wcai-legacy-'));
    try {
      const text = '{ "mcpServers": { "café": {}, "mcp-wcai-http": {} } }';
      const encodings = {
        latin1: Buffer.from(text, 'latin1'),
        utf16le: Buffer.from(`\ufeff${text}`, 'utf16le'),
        utf16be: Buffer.from(`\ufeff${text}`, 'utf16le').swap16(),
        utf16beWithoutMark: Buffer.from(text, 'utf16le').swap16(),
      };
      for (const [encoding, original] of Object.entries(encodings)) {
        const config = { agent: 'Cursor', file: join(folder, encoding), format: 'json' } as const;
        await writeFile(config.file, original);

        const entries = await findInFile(config, none);
        assert.deepEqual(names(entries), ['mcp-wcai-http'], encoding);
        assert.match(entries[0].manual ?? '', /UTF-8/);
        assert.equal(await removeFromFile(config, entries, none), false);
        assert.deepEqual(await readFile(config.file), original);
      }
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  });

  it("looks in both of Devin Desktop's configs, old and new", () => {
    const files = (platform: NodeJS.Platform) => legacyHomeConfigs('/fake-home', platform).map(c => c.file);
    for (const platform of ['darwin', 'linux'] as const) {
      assert.ok(files(platform).includes(join('/fake-home', '.config', 'devin', 'mcp_config.json')), platform);
    }
    assert.ok(files('win32').includes(join('/fake-home', 'AppData', 'Roaming', 'devin', 'mcp_config.json')));
    assert.ok(files('darwin').includes(join('/fake-home', '.codeium', 'windsurf', 'mcp_config.json')));
  });

  it('keeps every home config inside the given home folder', () => {
    for (const platform of ['darwin', 'win32', 'linux'] as const) {
      for (const { file } of legacyHomeConfigs('/fake-home', platform))
        assert.ok(file.startsWith(join('/fake-home')), file);
    }
  });
});
