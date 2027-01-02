import { realpath } from 'node:fs/promises';
import { homedir, userInfo } from 'node:os';
import { parse } from 'node:path';

/** What the folder is when it holds unrelated projects and so can't be one itself. */
export async function homeOrDisk(path: string): Promise<'your home folder' | 'the top of a disk' | undefined> {
  // A drive letter can stand for a project's folder, so its real path decides.
  const folder = (await realPath(() => path)) ?? path;
  if (parse(folder).root === folder) return 'the top of a disk';
  // HOME can point elsewhere.
  const homes = await Promise.all([realPath(homedir), realPath(() => userInfo().homedir)]);
  return homes.includes(folder) ? 'your home folder' : undefined;
}

/** The path without links, or `undefined` when there's no such folder. Not every system has a home folder. */
async function realPath(path: () => string): Promise<string | undefined> {
  try {
    return await realpath(path());
  } catch {
    return undefined;
  }
}
