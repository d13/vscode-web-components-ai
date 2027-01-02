import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import os, { tmpdir } from 'node:os';
import { dirname, join, sep } from 'node:path';
import { afterEach, describe, it, mock } from 'node:test';
import { fileURLToPath } from 'node:url';
import { agentStatus, cursorAgentStep, init, nextSteps, serverCommand } from '../src/init.js';

describe('init', () => {
  let root: string;
  afterEach(async () => {
    mock.restoreAll();
    syncBuiltinESMExports();
    await rm(root, { recursive: true, force: true });
  });

  async function project(files: Record<string, string | Buffer> = {}) {
    root = await mkdtemp(join(tmpdir(), 'wcai-init-'));
    for (const [path, text] of Object.entries(files)) {
      await mkdir(dirname(join(root, path)), { recursive: true });
      await writeFile(join(root, path), text);
    }
  }
  const read = (path: string) => readFile(join(root, path), 'utf8');
  const homeIs = (home: () => string) => {
    mock.method(os, 'homedir', home);
    syncBuiltinESMExports();
  };
  const outcomes = (changes: { file: string; outcome: string }[]) =>
    Object.fromEntries(changes.map(c => [c.file.replaceAll('\\', '/'), c.outcome]));

  it('sets up Claude Code and AGENTS.md when no agent is in use', async () => {
    await project();
    const changes = await init(root);

    assert.deepEqual(outcomes(changes), { '.mcp.json': 'added', 'AGENTS.md': 'added' });
    assert.deepEqual(JSON.parse(await read('.mcp.json')), { mcpServers: { wcai: serverCommand } });
    const instructions = await read('AGENTS.md');
    assert.match(instructions, /find_components/);
    assert.match(instructions, /They don't say whether a library also needs a stylesheet or theme, so check its docs/);
  });

  it('configures the agents the project already uses', async () => {
    await project({ '.cursor/rules.md': '', '.codex/config.toml': 'model = "o4"\n' });
    const changes = await init(root);

    assert.deepEqual(outcomes(changes), {
      '.cursor/mcp.json': 'added',
      '.codex/config.toml': 'added',
      'AGENTS.md': 'added',
    });
    assert.equal(
      await read('.codex/config.toml'),
      'model = "o4"\n\n[mcp_servers.wcai]\ncommand = "npx"\nargs = ["-y", "@wc-ai/cli", "mcp"]\n',
    );
  });

  it('tells a config with comments from an invalid one, and gives the entry to add', async () => {
    const files = {
      '.mcp.json': '{\n  // ours\n  "mcpServers": {},\n}\n',
      '.cursor/mcp.json': '{ "mcpServers": ',
      '.gemini/settings.json': '[]',
      '.codex/config.toml': 'mcp_servers = { other = { command = "x" } }\n',
    };
    await project(files);
    const changes = await init(root, ['claude', 'cursor', 'gemini', 'codex']);

    const [claude, cursor, gemini, codex] = changes;
    assert.match(claude.note, /has comments/);
    assert.doesNotMatch(claude.note, /byte order mark/);
    assert.match(cursor.note, /isn't valid JSON/);
    assert.match(gemini.note, /isn't valid JSON/);
    for (const { outcome, entry } of [claude, cursor, gemini]) {
      assert.equal(outcome, 'skipped');
      assert.deepEqual(JSON.parse(`{${entry}}`), { wcai: serverCommand });
    }
    assert.equal(codex.outcome, 'skipped');
    assert.equal(codex.entry, 'wcai = { command = "npx", args = ["-y", "@wc-ai/cli", "mcp"] }');
    for (const [file, text] of Object.entries(files)) assert.equal(await read(file), text, file);
  });

  it("doesn't tell agents to use tools they don't have, when none of them could be set up", async () => {
    await project({ '.mcp.json': '{ "mcpServers": ', '.cursor/mcp.json': '{ // mine\n}', 'CLAUDE.md': '# Rules\n' });
    const changes = await init(root, ['claude', 'cursor']);
    assert.deepEqual(outcomes(changes), { '.mcp.json': 'skipped', '.cursor/mcp.json': 'skipped' });
    assert.equal(await read('CLAUDE.md'), '# Rules\n');
    await assert.rejects(read('AGENTS.md'));
    assert.deepEqual(
      changes.map(c => c.invalid),
      [true, undefined],
    );
    assert.match(nextSteps(changes).join(' '), /No agent was set up, so AGENTS\.md wasn't changed/);

    const some = await init(root, ['claude', 'codex']);
    assert.equal(outcomes(some)['AGENTS.md'], 'added');
    assert.equal(outcomes(some)['CLAUDE.md'], 'added');
    assert.doesNotMatch(nextSteps(some).join(' '), /No agent was set up/);
  });

  it('says which files it created', async () => {
    await project({ '.mcp.json': '{}', 'CLAUDE.md': '# Rules\n' });
    const changes = await init(root, ['claude', 'cursor', 'codex']);
    assert.deepEqual(
      changes.filter(c => c.created).map(c => c.file.replaceAll('\\', '/')),
      ['.cursor/mcp.json', '.codex/config.toml', 'AGENTS.md'],
    );
  });

  it('says where to add the entry when there is nowhere to put it yet', async () => {
    const files = {
      '.mcp.json': '{ // ours\n  "other": 1 }',
      '.cursor/mcp.json': '{ "mcpServers": ["a"] }',
      '.gemini/settings.json': '{ // ours\n  "mcpServers": { "wcai": { "command": "mine" } } }',
    };
    await project(files);
    const [missing, notObject, configured] = await init(root, ['claude', 'cursor', 'gemini']);

    assert.match(missing.note, /has comments.*no "mcpServers" yet/);
    assert.deepEqual(JSON.parse(`{${missing.entry}}`), { mcpServers: { wcai: serverCommand } });
    assert.match(notObject.note, /isn't an object.*replace the value of "mcpServers"/);
    assert.deepEqual(JSON.parse(notObject.entry!), { wcai: serverCommand });
    assert.equal(configured.outcome, 'kept');
    assert.equal(configured.entry, undefined);
    for (const [file, text] of Object.entries(files)) assert.equal(await read(file), text, file);
  });

  it("doesn't take a byte order mark for comments", async () => {
    await project({ '.mcp.json': '\uFEFF{}' });
    const [claude] = await init(root, ['claude']);
    assert.equal(claude.outcome, 'skipped');
    assert.match(claude.note, /byte order mark/);
    assert.doesNotMatch(claude.note, /comments/);
  });

  it('says on the command line what comes next', async () => {
    const cli = fileURLToPath(new URL('../../dist/wcai.mjs', import.meta.url));
    const run = () => spawnSync(process.execPath, [cli, 'init', 'claude', '--root', root], { encoding: 'utf8' });

    await project();
    assert.match(run().stdout, /approve the wcai server.*trust this folder/);
    assert.doesNotMatch(run().stdout, /approve/);

    await writeFile(join(root, '.mcp.json'), '{ // ours\n}');
    const { stdout, status } = run();
    assert.equal(status, 1);
    assert.match(stdout, /"wcai": \{/);
    assert.doesNotMatch(stdout, /approve/);
  });

  it('says what each agent needs before it uses the server', async () => {
    await project({ '.gemini/settings.json': JSON.stringify({ mcpServers: { wcai: serverCommand } }) });
    const steps = nextSteps(await init(root, ['claude', 'cursor', 'codex', 'gemini']));
    assert.equal(steps.length, 2);
    assert.match(steps[0], /^In Grok Build, open Customize > MCPs and turn on wcai\./);
    assert.match(steps[1], /^Claude Code and Codex will ask you to approve/);
    assert.deepEqual(nextSteps(await init(root, ['claude', 'cursor'])), []);
  });

  it('says to turn the server on in Grok Build after adding it by hand', async () => {
    await project({ '.cursor/mcp.json': '{ // ours\n}' });
    const [step, ...others] = nextSteps(await init(root, ['cursor', 'claude']));
    assert.match(step, /^Once you've added wcai to \.cursor\/mcp\.json, turn it on/);
    assert.equal(others.length, 1);
    assert.match(others[0], /^Claude Code will ask you to approve/);
  });

  describe('for cursor-agent, which reads the config only at the root of a git repository', () => {
    it('says where to set it up in a folder below the root', async () => {
      await project({ '.git/HEAD': '', 'packages/a/package.json': '{}', 'packages/b/.git': 'gitdir: elsewhere' });
      await symlink(join(root, 'packages', 'a'), join(root, 'packages', 'b', 'link'), 'junction');

      const expected = `set it up in ${await realpath(root)} too.`;
      assert.ok((await cursorAgentStep(join(root, 'packages/a')))?.endsWith(expected));
      assert.ok((await cursorAgentStep(join(root, 'packages/b/link')))?.endsWith(expected));
      assert.equal(await cursorAgentStep(root), undefined);
      assert.equal(await cursorAgentStep(join(root, 'packages/b')), undefined);
    });

    it("doesn't suggest a home folder that's a git repository", async () => {
      await project({ 'home/.git/HEAD': '', 'home/app/package.json': '{}' });
      await symlink(join(root, 'home'), join(root, 'link'), 'junction');
      homeIs(() => join(root, 'link'));
      assert.match((await cursorAgentStep(join(root, 'home/app')))!, /make this folder its own repository/);
    });

    it('says nothing when the folders cannot be checked', async () => {
      await project({ '.git/HEAD': '', 'app/package.json': '{}' });
      homeIs(() => {
        throw new Error('no home folder');
      });
      assert.equal(await cursorAgentStep(join(root, 'app')), undefined);
    });

    it('is told on the command line, only when Grok Build was set up', async () => {
      await project({ '.git/HEAD': '', 'app/package.json': '{}' });
      const cli = fileURLToPath(new URL('../../dist/wcai.mjs', import.meta.url));
      const run = (agent: string) =>
        spawnSync(process.execPath, [cli, 'init', agent, '--root', join(root, 'app')], { encoding: 'utf8' }).stdout;
      assert.doesNotMatch(run('claude'), /cursor-agent/);
      assert.match(run('cursor'), /open Customize > MCPs and turn on wcai\.\ncursor-agent reads/);
      assert.doesNotMatch(run('cursor'), /cursor-agent/);
    });
  });

  it('merges into an existing config and keeps an existing wcai entry', async () => {
    const other = { command: 'other-server' };
    const custom = { command: 'node', args: ['local/wcai.js', 'mcp'] };
    await project({
      '.mcp.json': JSON.stringify({ mcpServers: { other } }),
      '.kiro/settings/mcp.json': JSON.stringify({ mcpServers: { wcai: custom } }),
    });
    const changes = await init(root, ['claude', 'kiro']);

    assert.deepEqual(outcomes(changes), {
      '.mcp.json': 'added',
      '.kiro/settings/mcp.json': 'kept',
      'AGENTS.md': 'added',
    });
    assert.deepEqual(JSON.parse(await read('.mcp.json')), { mcpServers: { other, wcai: serverCommand } });
    assert.deepEqual(JSON.parse(await read('.kiro/settings/mcp.json')), { mcpServers: { wcai: custom } });
  });

  it('leaves a config it cannot parse alone', async () => {
    const jsonc = '{\n  // comments\n  "mcpServers": {}\n}\n';
    await project({ '.cursor/mcp.json': jsonc });
    const changes = await init(root, ['cursor']);

    assert.equal(outcomes(changes)['.cursor/mcp.json'], 'skipped');
    assert.equal(await read('.cursor/mcp.json'), jsonc);
  });

  it("sees a wcai server in a config with comments, so it doesn't ask for another", async () => {
    const text = '{\n  // mine\n  "mcpServers": { "wcai": { "command": "x" }, },\n}\n';
    await project({ '.cursor/mcp.json': text });
    const changes = await init(root, ['cursor']);

    assert.equal(outcomes(changes)['.cursor/mcp.json'], 'kept');
    assert.equal(await read('.cursor/mcp.json'), text);

    await writeFile(join(root, '.cursor/mcp.json'), '{\n  // "wcai": {}\n  "mcpServers": {}\n}\n');
    assert.equal(outcomes(await init(root, ['cursor']))['.cursor/mcp.json'], 'skipped');
    assert.equal((await agentStatus(root)).find(s => s.id === 'cursor')?.configured, false);
  });

  it('leaves a config whose servers are not an object alone', async () => {
    for (const servers of ['[{ "name": "a" }]', '"text"']) {
      const text = `{ "mcpServers": ${servers} }`;
      await project({ '.mcp.json': text });
      assert.equal(outcomes(await init(root, ['claude']))['.mcp.json'], 'skipped');
      assert.equal(await read('.mcp.json'), text);
      await rm(root, { recursive: true });
    }
  });

  it("keeps a config's indentation", async () => {
    const server = '{\n\t\t\t"command": "x"\n\t\t}';
    await project({ '.mcp.json': `{\n\t"mcpServers": {\n\t\t"a": ${server}\n\t}\n}\n` });
    await init(root, ['claude']);
    assert.ok((await read('.mcp.json')).startsWith(`{\n\t"mcpServers": {\n\t\t"a": ${server},\n\t\t"wcai": {\n`));
  });

  it("leaves files that aren't UTF-8 alone, such as ones PowerShell writes", async () => {
    const files = {
      'AGENTS.md': Buffer.from('\ufeff# Rules\r\n', 'utf16le'),
      'CLAUDE.md': Buffer.from('# Café\n', 'latin1'),
      '.mcp.json': Buffer.from('{ "mcpServers": { "café": {} } }', 'latin1'),
      '.cursor/mcp.json': Buffer.from('{ "mcpServers": { "café": {}, "mcp-wcai-http": {} } }', 'latin1'),
      '.codex/config.toml': Buffer.from('model = "o4"\r\n', 'utf16le'),
    };
    await project(files);
    const changes = await init(root, ['claude', 'cursor', 'codex', 'kiro']);

    for (const [file, original] of Object.entries(files)) {
      assert.equal(outcomes(changes)[file], 'skipped', file);
      assert.deepEqual(await readFile(join(root, file)), original, file);
    }
    assert.equal((await agentStatus(root)).find(s => s.id === 'codex')?.configured, false);
  });

  it('names files in full, whether or not the project folder ends in a slash', async () => {
    await project();
    const changes = await init(`${root}${sep}`, ['cursor']);
    assert.deepEqual(outcomes(changes), { '.cursor/mcp.json': 'added', 'AGENTS.md': 'added' });
  });

  it('keeps what follows a marker that lost its pair in AGENTS.md', async () => {
    for (const marker of ['<!-- wcai:start -->', '<!-- wcai:end -->']) {
      await project({ 'AGENTS.md': `${marker}\n\n# My rules\n\nKeep me.\n` });
      await init(root, ['claude']);
      const text = await read('AGENTS.md');
      const again = await init(root, ['claude']);

      assert.equal(outcomes(again)['AGENTS.md'], 'unchanged', marker);
      assert.equal(await read('AGENTS.md'), text);
      assert.match(text, /# My rules\n\nKeep me\./);
      assert.equal(text.split('## Web components').length, 2);
      await rm(root, { recursive: true });
    }
  });

  it('takes only markers alone on their line, outside code, for its block', async () => {
    const quoted = [
      'The part between `<!-- wcai:start -->` and `<!-- wcai:end -->` is written by wcai.\n',
      '```md\n<!-- wcai:start -->\nexample\n<!-- wcai:end -->\n```\n',
    ];
    for (const text of quoted) {
      await project({ 'AGENTS.md': `${text}\n<!-- wcai:start -->\nold text\n<!-- wcai:end -->\n` });
      assert.equal(outcomes(await init(root, ['claude']))['AGENTS.md'], 'updated');
      const updated = await read('AGENTS.md');
      assert.ok(updated.startsWith(`${text}\n<!-- wcai:start -->\n## Web components`), text);
      assert.doesNotMatch(updated, /old text/);
      await rm(root, { recursive: true });
    }

    await project({ 'AGENTS.md': '```sh\nnever closed\n' });
    await init(root, ['claude']);
    assert.equal(outcomes(await init(root, ['claude']))['AGENTS.md'], 'unchanged');
  });

  it('updates its block below fences it cannot follow, instead of adding another', async () => {
    const above = [
      '1. ```bash\n   npm test\n   ```\n',
      '- ```sh\r\n  npm test\r\n  ```\r\n',
      '```md\n```js\ncode\n```\n```\n',
      '```sh\nnever closed\n',
    ];
    const old = '<!-- wcai:start -->\n## Web components\n\nold text\n<!-- wcai:end -->\n';
    for (const text of above) {
      await project({ 'AGENTS.md': `${text}\n${old}\n\`\`\`sh\nnpm start\n\`\`\`\n` });
      assert.equal(outcomes(await init(root, ['claude']))['AGENTS.md'], 'updated', text);
      const updated = await read('AGENTS.md');
      assert.equal(updated.split('<!-- wcai:start -->').length, 2, text);
      assert.ok(updated.startsWith(text) && updated.endsWith('npm start\n```\n'), text);
      assert.doesNotMatch(updated, /old text/);
      assert.equal(outcomes(await init(root, ['claude']))['AGENTS.md'], 'unchanged', text);
      await rm(root, { recursive: true });
    }

    const quoted = '```sh\nnever closed\n\n<!-- wcai:start -->\nmy example\n<!-- wcai:end -->\n';
    await project({ 'AGENTS.md': quoted });
    await init(root, ['claude']);
    const text = await read('AGENTS.md');
    assert.ok(text.startsWith(quoted));
    assert.equal(outcomes(await init(root, ['claude']))['AGENTS.md'], 'unchanged');
    assert.equal(await read('AGENTS.md'), text);
  });

  it("doesn't say it left a config alone when it removed an old server from it", async () => {
    await project({ '.mcp.json': '{ "mcpServers": [], "servers": { "mcp-wcai-http": {} } }' });
    const [claude] = await init(root, ['claude']);
    assert.equal(claude.outcome, 'skipped');
    assert.deepEqual(claude.removed, ['mcp-wcai-http']);
    assert.match(claude.note, /wcai wasn't added.*removed mcp-wcai-http/);
    assert.doesNotMatch(claude.note, /left alone/);
  });

  it("reports a config that isn't valid JSON as one that can't be read", async () => {
    await project({
      '.mcp.json': '{ "mcpServers": { "wcai": ',
      '.cursor/mcp.json': '[]',
      '.gemini/settings.json': '{ // mine\n}',
    });
    const [claude, cursor, , gemini] = await agentStatus(root);
    assert.match(claude.error ?? '', /JSON/);
    assert.equal(claude.configured, false);
    assert.match(cursor.error ?? '', /JSON/);
    assert.equal(gemini.error, undefined);
  });

  it("reports a config that can't be read, and the other agents", async () => {
    await project({ '.mcp.json': JSON.stringify({ mcpServers: { wcai: serverCommand } }) });
    await mkdir(join(root, '.cursor/mcp.json'), { recursive: true });
    const [claude, cursor] = await agentStatus(root);
    assert.equal(claude.configured, true);
    assert.equal(cursor.configured, false);
    assert.ok(cursor.error);
  });

  it('leaves a config alone when writing it back would lose something', async () => {
    const texts = [
      '{ "mcpServers": { "a": {} }, "mcpServers": { "b": {} } }',
      '{ "mcpServers": { "a": { "x": 1 }, "a": { "y": 1 } } }',
      '{ "id": 12345678901234567890 }',
    ];
    for (const text of texts) {
      await project({ '.mcp.json': text });
      const [claude] = await init(root, ['claude']);
      assert.equal(claude.outcome, 'skipped', text);
      assert.match(claude.note, /repeated keys or numbers/);
      assert.ok(claude.entry);
      assert.equal(await read('.mcp.json'), text);
      await rm(root, { recursive: true });
    }

    await project({ '.mcp.json': '{ "path": "a\\/b", "name": "caf\\u00e9", "n": [1, -2.5, true, null] }' });
    assert.equal(outcomes(await init(root, ['claude']))['.mcp.json'], 'added');
  });

  it('keeps mixed line endings as they are', async () => {
    const text = '# Rules\r\n\nUse tabs.\n';
    await project({ 'AGENTS.md': text });
    await init(root, ['claude']);
    assert.ok((await read('AGENTS.md')).startsWith(text));
  });

  it("goes on when one file can't be written, and says why", async () => {
    await project();
    await mkdir(join(root, 'AGENTS.md'));
    const changes = await init(root, ['claude', 'cursor']);
    assert.deepEqual(outcomes(changes), {
      '.mcp.json': 'added',
      '.cursor/mcp.json': 'added',
      'AGENTS.md': 'skipped',
    });
    assert.match(changes[2].failed ?? '', /EISDIR/);
  });

  it("reports what's in a config that isn't UTF-8", async () => {
    const text = '{ "mcpServers": { "café": {}, "wcai": {}, "mcp-wcai-http": {} } }';
    await project({
      '.mcp.json': Buffer.from(text, 'latin1'),
      '.cursor/mcp.json': Buffer.from(`\ufeff${text}`, 'utf16le'),
    });
    for (const { configured, legacy, unparsed } of (await agentStatus(root)).slice(0, 2)) {
      assert.deepEqual(
        { configured, legacy, unparsed },
        { configured: true, legacy: ['mcp-wcai-http'], unparsed: true },
      );
    }
  });

  it('keeps the rest of AGENTS.md and updates only its own block', async () => {
    await project({
      'AGENTS.md': '# Rules\n\nUse tabs.\n\n<!-- wcai:start -->\nold text\n<!-- wcai:end -->\n\n## Tests\n',
    });
    const first = await init(root, ['claude']);
    const text = await read('AGENTS.md');

    assert.equal(outcomes(first)['AGENTS.md'], 'updated');
    assert.ok(text.startsWith('# Rules\n\nUse tabs.\n\n<!-- wcai:start -->\n## Web components'));
    assert.ok(text.endsWith('<!-- wcai:end -->\n\n## Tests\n'));
    assert.doesNotMatch(text, /old text/);
  });

  it('keeps CRLF line endings, as git checks files out on Windows', async () => {
    await project({
      'AGENTS.md': '# Rules\r\n',
      'CLAUDE.md': '# Project\r\n',
      '.mcp.json': '{\r\n  "mcpServers": {}\r\n}\r\n',
      '.codex/config.toml': 'model = "o4"\r\n',
    });
    await init(root, ['claude', 'codex']);
    for (const file of ['AGENTS.md', 'CLAUDE.md', '.mcp.json', '.codex/config.toml']) {
      const text = await read(file);
      assert.match(text, /wcai|@AGENTS\.md/);
      assert.doesNotMatch(text, /[^\r]\n/, file);
    }

    const second = await init(root, ['claude', 'codex']);
    assert.equal(outcomes(second)['AGENTS.md'], 'unchanged');
  });

  it('points CLAUDE.md at AGENTS.md once', async () => {
    await project({ 'CLAUDE.md': '# Project\n' });
    await init(root);
    const second = await init(root);

    assert.equal(await read('CLAUDE.md'), '# Project\n\n@AGENTS.md\n');
    assert.deepEqual(outcomes(second), { '.mcp.json': 'kept', 'AGENTS.md': 'unchanged', 'CLAUDE.md': 'unchanged' });
  });

  it("replaces 1.2.1's servers by name, and leaves others on the port it used", async () => {
    const figma = { url: 'http://127.0.0.1:4321/mcp' };
    await project({
      '.vscode/settings.json': '{ "wcai.mcp.port": 4321 }',
      '.mcp.json': JSON.stringify({ mcpServers: { figma } }),
      '.cursor/mcp.json': JSON.stringify({ mcpServers: { wcai: serverCommand, 'mcp-wcai-http': figma } }),
      '.codex/config.toml': '[mcp_servers.mcp-wcai-sse]\nurl = "http://127.0.0.1:4321/sse"\n',
    });
    const changes = await init(root, ['claude', 'cursor', 'codex']);

    assert.deepEqual(outcomes(changes), {
      '.mcp.json': 'added',
      '.cursor/mcp.json': 'updated',
      '.codex/config.toml': 'added',
      'AGENTS.md': 'added',
    });
    assert.deepEqual(
      changes.map(c => c.removed),
      [undefined, ['mcp-wcai-http'], ['mcp-wcai-sse'], undefined],
    );
    assert.match(changes[1].note, /removed mcp-wcai-http/);
    assert.deepEqual(JSON.parse(await read('.mcp.json')), { mcpServers: { figma, wcai: serverCommand } });
    assert.deepEqual(JSON.parse(await read('.cursor/mcp.json')), { mcpServers: { wcai: serverCommand } });
    assert.doesNotMatch(await read('.codex/config.toml'), /mcp-wcai/);
  });

  it('leaves a CLAUDE.md that is AGENTS.md, or imports it anywhere, alone', async () => {
    await project({ 'AGENTS.md': '# Rules\n' });
    await symlink('AGENTS.md', join(root, 'CLAUDE.md'));
    assert.equal(outcomes(await init(root, ['claude']))['CLAUDE.md'], 'unchanged');
    assert.doesNotMatch(await read('AGENTS.md'), /@AGENTS\.md/);
    await rm(root, { recursive: true });

    await project({ 'CLAUDE.md': 'x' });
    for (const text of ['See @AGENTS.md for rules\n', '- @./AGENTS.md\n']) {
      await writeFile(join(root, 'CLAUDE.md'), text);
      assert.equal(outcomes(await init(root, ['claude']))['CLAUDE.md'], 'unchanged', text);
      assert.equal(await read('CLAUDE.md'), text);
    }
    for (const text of ['Write to `@AGENTS.md`\n', '@AGENTS.md.bak\n', 'me@AGENTS.md\n']) {
      await writeFile(join(root, 'CLAUDE.md'), text);
      assert.equal(outcomes(await init(root, ['claude']))['CLAUDE.md'], 'added', text);
    }
  });

  it('recognises a Codex server however it is written, and never writes a second one', async () => {
    const kept = [
      '[mcp_servers."wcai"]\ncommand = "x"\n',
      '[ mcp_servers . \'wcai\' ]\ncommand = "x"\n',
      '["mcp_servers".wcai]\ncommand = "x"\n',
      '[mcp_servers]\nwcai = { command = "x" }\n',
      '[mcp_servers]\nwcai.command = "x"\n',
      'mcp_servers.wcai = { command = "x" }\n',
    ];
    await project();
    await mkdir(join(root, '.codex'));
    for (const text of kept) {
      await writeFile(join(root, '.codex/config.toml'), text);
      assert.equal(outcomes(await init(root, ['codex']))['.codex/config.toml'], 'kept', text);
      assert.equal(await read('.codex/config.toml'), text);
      assert.equal((await agentStatus(root)).find(s => s.id === 'codex')?.configured, true, text);
    }

    const inline = 'mcp_servers = { other = { command = "x" } }\n';
    await writeFile(join(root, '.codex/config.toml'), inline);
    assert.equal(outcomes(await init(root, ['codex']))['.codex/config.toml'], 'skipped');
    assert.equal(await read('.codex/config.toml'), inline);

    const others = '[mcp_servers]\nother = { command = "x" }\n\n[tools]\nwcai = true\n';
    await writeFile(join(root, '.codex/config.toml'), others);
    assert.equal(outcomes(await init(root, ['codex']))['.codex/config.toml'], 'added');
    assert.match(await read('.codex/config.toml'), /\[mcp_servers\.wcai\]/);
  });

  it('knows Codex is set up when wcai is in an inline table of servers', async () => {
    await mkdir(join(root, '.codex'), { recursive: true });
    const inline = 'mcp_servers = { other = { command = "}" }, wcai = { command = "npx" } }\n';
    await writeFile(join(root, '.codex/config.toml'), inline);
    const changes = await init(root, ['codex']);
    assert.deepEqual(
      changes.map(c => [c.file, c.outcome]),
      [
        ['.codex/config.toml', 'kept'],
        ['AGENTS.md', 'added'],
      ],
    );
    assert.equal(await read('.codex/config.toml'), inline);
    assert.equal((await agentStatus(root)).find(s => s.id === 'codex')?.configured, true);

    const lines =
      'mcp_servers = {\n  # wcai = off\n  other = { args = ["a", "b"] },\n  # ours\n  "wcai" = { command = "npx" },\n}\n';
    await writeFile(join(root, '.codex/config.toml'), lines);
    assert.equal((await agentStatus(root)).find(s => s.id === 'codex')?.configured, true);

    // The name as a command or an argument, not a server.
    await writeFile(join(root, '.codex/config.toml'), 'mcp_servers = { other = { command = "wcai" } }\n');
    assert.equal((await agentStatus(root)).find(s => s.id === 'codex')?.configured, false);
    assert.equal((await init(root, ['codex']))[0].outcome, 'skipped');
  });

  it("reports each agent's setup and old 1.2.1 servers", async () => {
    await project({
      '.mcp.json': JSON.stringify({ mcpServers: { wcai: serverCommand } }),
      '.cursor/mcp.json': JSON.stringify({ mcpServers: { 'mcp-wcai-http': { url: 'http://127.0.0.1:51234/mcp' } } }),
      '.codex/config.toml': '[mcp_servers.wcai]\ncommand = "npx"\n\n[mcp_servers.mcp-wcai-sse]\nurl = "x"\n',
      '.kiro/settings/mcp.json': '{ // a comment\n "mcpServers": { "wcai": {} } }',
    });
    const status = Object.fromEntries(
      (await agentStatus(root)).map(s => [s.id, { configured: s.configured, legacy: s.legacy, unparsed: s.unparsed }]),
    );

    assert.deepEqual(status, {
      claude: { configured: true, legacy: [], unparsed: false },
      cursor: { configured: false, legacy: ['mcp-wcai-http'], unparsed: false },
      codex: { configured: true, legacy: ['mcp-wcai-sse'], unparsed: false },
      gemini: { configured: false, legacy: [], unparsed: false },
      kiro: { configured: true, legacy: [], unparsed: true },
    });
  });
});

describe('plugin', () => {
  const plugin = (path: string) => readFile(new URL(`../../../plugin/${path}`, import.meta.url), 'utf8');

  it('launches the server the same way wcai init does', async () => {
    const agentPlugins = JSON.parse(await plugin('mcp.json')) as { mcpServers: Record<string, object> };
    const claude = JSON.parse(await plugin('.mcp.json')) as Record<string, object>;

    assert.deepEqual(agentPlugins.mcpServers.wcai, { type: 'stdio', ...serverCommand });
    assert.deepEqual(claude.wcai, serverCommand);
  });

  it('names the skill after its folder, as VS Code requires', async () => {
    const skill = await plugin('skills/web-components/SKILL.md');
    assert.match(skill, /^---\r?\nname: web-components\r?\n/);
  });
});
