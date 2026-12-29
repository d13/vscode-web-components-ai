import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { Uri } from 'vscode';
import type { Container } from '../../../src/container';
import { reset } from './vscode';

export const oldServer = { url: 'http://127.0.0.1:4321/mcp' };
export const other = { command: 'x' };

/** A temporary folder with `home` as the home folder and `user` as VS Code's user folder. */
export async function scratch(files: Record<string, unknown> = {}) {
  reset();
  const root = await mkdtemp(join(tmpdir(), 'wcai-unit-'));
  const path = (...segments: string[]) => join(root, ...segments);
  for (const [file, content] of Object.entries(files)) {
    await mkdir(dirname(path(file)), { recursive: true });
    await writeFile(
      path(file),
      typeof content === 'string' || Buffer.isBuffer(content) ? content : JSON.stringify(content),
    );
  }
  process.env.WCAI_TEST_HOME = path('home');

  const stored = new Map<string, unknown>();
  const container = {
    context: {
      extensionMode: 3,
      globalStorageUri: Uri.file(path('user', 'globalStorage', 'wcai')),
      asAbsolutePath: (file: string) => path('extension', file),
    },
    storage: {
      get: (key: string) => stored.get(key),
      store: (key: string, value: unknown) => Promise.resolve(void stored.set(key, value)),
      delete: (key: string) => Promise.resolve(void stored.delete(key)),
    },
    version: '1.0.0',
  } as unknown as Container;
  return {
    container,
    path,
    read: async (file: string): Promise<unknown> => JSON.parse(await readFile(path(file), 'utf8')),
    remove: async () => {
      delete process.env.WCAI_TEST_HOME;
      await rm(root, { recursive: true, force: true });
    },
  };
}

export type Scratch = Awaited<ReturnType<typeof scratch>>;
