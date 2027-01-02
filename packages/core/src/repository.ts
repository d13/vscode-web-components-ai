import type { Host } from './host.js';

/**
 * The folder and those above it that its dependencies can be installed in, nearest first. The last
 * is the top of its git repository or, when it's outside git or is a repository itself, as a
 * submodule is, of the workspace that lists it. Only the folder itself when there's neither.
 */
export async function findInstallFolders(host: Host, folder: string): Promise<string[]> {
  // A worktree's or submodule's .git is a file.
  const isRepository = (dir: string) => exists(host, `${dir}.git`);
  const folders = [folder];
  for (let dir = folder; ; ) {
    const parent = new URL('../', dir).href;
    if (parent === dir || !(await host.canContainProject?.(parent))) break;

    folders.push(parent);
    dir = parent;
    if (await isRepository(dir)) {
      if (!(await isRepository(folder))) return folders;
      break;
    }
  }

  for (const [index, parent] of folders.entries()) {
    if (index > 0 && (await includesPackage(host, parent, folder))) return folders.slice(0, index + 1);
  }
  return [folder];
}

export async function exists(host: Host, uri: string): Promise<boolean> {
  try {
    return (await host.stat(uri)) != null;
  } catch {
    return false;
  }
}

/**
 * `uri` as a path from `folder`, with `../` for each folder up to one they share. Both are
 * encoded, or neither is.
 */
export function pathFrom(folder: string, uri: string): string {
  let shared = folder;
  let up = '';
  while (!uri.startsWith(shared)) {
    shared = shared.slice(0, shared.lastIndexOf('/', shared.length - 2) + 1);
    up += '../';
  }
  return up + uri.slice(shared.length);
}

/** Whether the workspace at `top`, if there is one, lists the package in `folder`. */
async function includesPackage(host: Host, top: string, folder: string): Promise<boolean> {
  const path = decodeURIComponent(folder.slice(top.length, -1));
  const patterns = [...(await npmWorkspaces(host, top)), ...(await pnpmWorkspaces(host, top))];
  return (
    patterns.some(p => globToRegExp(p).test(path)) &&
    !patterns.some(p => p.startsWith('!') && globToRegExp(p.slice(1)).test(path))
  );
}

async function npmWorkspaces(host: Host, top: string): Promise<string[]> {
  try {
    const { workspaces } = JSON.parse((await host.readText(`${top}package.json`)) ?? '{}') as { workspaces?: unknown };
    const patterns = Array.isArray(workspaces) ? workspaces : (workspaces as { packages?: unknown } | null)?.packages;
    return Array.isArray(patterns) ? patterns.filter((p): p is string => typeof p === 'string') : [];
  } catch {
    return [];
  }
}

/** The items of the file's `packages` list, one to a line or all on one. */
async function pnpmWorkspaces(host: Host, top: string): Promise<string[]> {
  let text;
  try {
    text = await host.readText(`${top}pnpm-workspace.yaml`);
  } catch {
    return [];
  }
  const inline = /^packages:\s*\[(.*)\]/m.exec(text ?? '')?.[1];
  if (inline != null) return [...inline.matchAll(/'([^']*)'|"([^"]*)"|[^\s,]+/g)].map(m => m[1] ?? m[2] ?? m[0]);

  const lines = (text ?? '').split(/\r?\n/).filter(line => !/^\s*(#.*)?$/.test(line));
  const start = lines.findIndex(line => /^packages:\s*(#.*)?$/.test(line));
  const patterns: string[] = [];
  for (const line of start === -1 ? [] : lines.slice(start + 1)) {
    const item = /^\s*-\s+(['"]?)(.+?)\1\s*(#.*)?$/.exec(line);
    if (item == null) break;
    patterns.push(item[2]);
  }
  return patterns;
}

function globToRegExp(pattern: string): RegExp {
  const source = pattern
    .replace(/^\.?\/|\/$/g, '')
    .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
    .replace(/\\\{([^{}]*)\\\}/g, (_, options: string) => `(?:${options.replaceAll(',', '|')})`)
    .replace(/\*{3,}/g, '**')
    .replace(/\*\*\/|\*\*|\*/g, glob => ({ '**/': '(?:.*/)?', '**': '.*' })[glob] ?? '[^/]*');
  return new RegExp(`^${source}$`);
}
