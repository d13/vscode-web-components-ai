import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { Host } from '../src/index.js';

export type Tree = Record<string, string | object>;

/** Writes `tree` into a new temporary folder and returns its URI, ending with `/`. */
export async function writeTree(tree: Tree): Promise<{ folder: string; remove: () => Promise<void> }> {
  const root = await mkdtemp(join(tmpdir(), 'wcai-core-'));
  for (const [path, content] of Object.entries(tree)) {
    const file = join(root, path);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, typeof content === 'string' ? content : JSON.stringify(content));
  }
  return { folder: pathToFileURL(`${root}/`).href, remove: () => rm(root, { recursive: true, force: true }) };
}

export const nodeHost: Host = {
  async findFiles(folder, fileName) {
    const found: string[] = [];
    const walk = async (dir: string): Promise<void> => {
      for (const entry of await readdir(dir, { withFileTypes: true })) {
        if (entry.isDirectory()) {
          if (entry.name !== 'node_modules') await walk(join(dir, entry.name));
        } else if (entry.name === fileName) {
          found.push(pathToFileURL(join(dir, entry.name)).href);
        }
      }
    };
    await walk(fileURLToPath(folder));
    return found.sort();
  },
  async readText(uri) {
    try {
      return await readFile(fileURLToPath(uri), 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
      throw error;
    }
  },
  async readDirectory(uri) {
    try {
      const entries = await readdir(fileURLToPath(uri), { withFileTypes: true });
      return entries.map(e => (e.isDirectory() ? `${e.name}/` : e.name));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
      throw error;
    }
  },
  async stat(uri) {
    try {
      return { mtime: (await stat(fileURLToPath(uri))).mtimeMs };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
      throw error;
    }
  },
};

export function manifest(tagName: string, className: string, description = ''): object {
  return {
    schemaVersion: '1.0.0',
    modules: [
      {
        kind: 'javascript-module',
        path: `${tagName}.js`,
        declarations: [
          {
            kind: 'class',
            name: className,
            tagName,
            customElement: true,
            description,
            attributes: [{ name: 'open', type: { text: 'boolean' } }],
            members: [
              { kind: 'field', name: 'open', type: { text: 'boolean' } },
              { kind: 'field', name: '_internal', privacy: 'private' },
              { kind: 'method', name: 'show' },
            ],
          },
        ],
        exports: [{ kind: 'custom-element-definition', name: tagName, declaration: { name: className } }],
      },
    ],
  };
}
