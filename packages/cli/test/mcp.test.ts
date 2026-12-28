import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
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
            attributes: [{ name: 'open', type: { text: 'boolean' } }],
            slots: [{ name: 'footer' }],
          },
        ],
        exports: [],
      },
    ],
  },
};

for (const era of ['modern', 'legacy'] as const) {
  describe(`wcai mcp (${era} client)`, () => {
    let root: string;
    let client: Client;

    before(async () => {
      root = await mkdtemp(join(tmpdir(), 'wcai-cli-'));
      for (const [path, content] of Object.entries(files)) {
        await mkdir(dirname(join(root, path)), { recursive: true });
        await writeFile(join(root, path), typeof content === 'string' ? content : JSON.stringify(content));
      }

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

    it('says how to import a component', async () => {
      const result = await client.callTool({ name: 'get_setup', arguments: { tagName: 'wa-dialog' } });
      assert.deepEqual(result.structuredContent, {
        tagName: 'wa-dialog',
        library: '@awesome/ui',
        warnings: [],
        version: '3.0.1',
        module: 'dialog.js',
        import: "import '@awesome/ui/dialog.js';",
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
