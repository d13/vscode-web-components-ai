import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { agentStatus, init, serverCommand } from '../src/init.js';

describe('init', () => {
  let root: string;
  afterEach(() => rm(root, { recursive: true, force: true }));

  async function project(files: Record<string, string> = {}) {
    root = await mkdtemp(join(tmpdir(), 'wcai-init-'));
    for (const [path, text] of Object.entries(files)) {
      await mkdir(dirname(join(root, path)), { recursive: true });
      await writeFile(join(root, path), text);
    }
  }
  const read = (path: string) => readFile(join(root, path), 'utf8');
  const outcomes = (changes: { file: string; outcome: string }[]) =>
    Object.fromEntries(changes.map(c => [c.file, c.outcome]));

  it('sets up Claude Code and AGENTS.md when no agent is in use', async () => {
    await project();
    const changes = await init(root);

    assert.deepEqual(outcomes(changes), { '.mcp.json': 'added', 'AGENTS.md': 'added' });
    assert.deepEqual(JSON.parse(await read('.mcp.json')), { mcpServers: { wcai: serverCommand } });
    assert.match(await read('AGENTS.md'), /find_components/);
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

  it('points CLAUDE.md at AGENTS.md once', async () => {
    await project({ 'CLAUDE.md': '# Project\n' });
    await init(root);
    const second = await init(root);

    assert.equal(await read('CLAUDE.md'), '# Project\n\n@AGENTS.md\n');
    assert.deepEqual(outcomes(second), { '.mcp.json': 'kept', 'AGENTS.md': 'unchanged', 'CLAUDE.md': 'unchanged' });
  });

  it("replaces 1.2.1's servers, by name or by the port it saved to settings", async () => {
    await project({
      '.vscode/settings.json': '{\n  // saved by 1.2.1\n  "wcai.mcp.port": 4321,\n}\n',
      '.mcp.json': JSON.stringify({ mcpServers: { 'sse-server': { url: 'http://127.0.0.1:4321/sse' }, other: {} } }),
      '.cursor/mcp.json': JSON.stringify({ mcpServers: { wcai: serverCommand, 'mcp-wcai-http': {} } }),
      '.codex/config.toml': '[mcp_servers.mcp-wcai-sse]\nurl = "http://127.0.0.1:4321/sse"\n',
    });
    const changes = await init(root, ['claude', 'cursor', 'codex']);

    assert.deepEqual(outcomes(changes), {
      '.mcp.json': 'added',
      '.cursor/mcp.json': 'updated',
      '.codex/config.toml': 'added',
      'AGENTS.md': 'added',
    });
    assert.match(changes[0].note, /removed sse-server/);
    assert.match(changes[1].note, /removed mcp-wcai-http/);
    assert.deepEqual(JSON.parse(await read('.mcp.json')), { mcpServers: { other: {}, wcai: serverCommand } });
    assert.deepEqual(JSON.parse(await read('.cursor/mcp.json')), { mcpServers: { wcai: serverCommand } });
    assert.doesNotMatch(await read('.codex/config.toml'), /mcp-wcai/);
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
    assert.match(skill, /^---\nname: web-components\n/);
  });
});
