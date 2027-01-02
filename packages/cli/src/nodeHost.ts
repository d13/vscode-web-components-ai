import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { Host } from '@wc-ai/core';
import { homeOrDisk } from './folders.js';

const skippedFolders = new Set(['node_modules', '.git']);

export const nodeHost: Host = {
  async findFiles(folder, fileName) {
    const found: string[] = [];
    const walk = async (dir: string): Promise<void> => {
      let entries;
      try {
        entries = await readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        if (entry.isDirectory()) {
          if (!skippedFolders.has(entry.name)) await walk(join(dir, entry.name));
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
      if (isNotFound(error)) return undefined;
      throw error;
    }
  },
  async readDirectory(uri) {
    try {
      const entries = await readdir(fileURLToPath(uri), { withFileTypes: true });
      return entries.map(e => (e.isDirectory() ? `${e.name}/` : e.name));
    } catch (error) {
      if (isNotFound(error)) return undefined;
      throw error;
    }
  },
  async stat(uri) {
    try {
      return { mtime: (await stat(fileURLToPath(uri))).mtimeMs };
    } catch (error) {
      if (isNotFound(error)) return undefined;
      throw error;
    }
  },
  canContainProject: async folder => (await homeOrDisk(fileURLToPath(folder))) == null,
};

function isNotFound(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException).code;
  return code === 'ENOENT' || code === 'ENOTDIR';
}
