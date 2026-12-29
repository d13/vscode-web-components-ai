import { realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, parse, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { Logger } from '@wc-ai/core';
import { portableExcludes, Project, withRegistry } from '@wc-ai/core';
import { parseJsonc } from './jsonc.js';
import { nodeHost } from './nodeHost.js';

/** Warnings go to stderr: over MCP, stdout carries the protocol. */
export const stderrLogger: Logger = { warn: message => console.error(`wcai: ${message}`) };

/** The project folder: `--root`, then `CLAUDE_PROJECT_DIR`, then the working directory. */
export function resolveRoot(root?: string): string {
  return resolve(root ?? process.env.CLAUDE_PROJECT_DIR ?? process.cwd());
}

/**
 * Why `root` can't be the project when `--root` didn't name it: searching the home folder or a whole
 * disk reads everything on it, and sends the names of unrelated projects' dependencies to jsDelivr.
 */
export async function notAProject(root: string): Promise<string | undefined> {
  // A drive letter can stand for a project's folder, so its real path decides.
  const folder = (await realPath(() => root)) ?? root;
  const reason =
    parse(folder).root === folder
      ? 'the top of a disk'
      : folder === (await realPath(homedir))
        ? 'your home folder'
        : undefined;
  if (reason == null) return undefined;

  return `wcai needs a project folder, but it started in ${root}, ${reason}. Start it in your project folder instead. If it always starts here, add --root with the project's full path.`;
}

/** The path without links, or `undefined` when there's no such folder. Not every system has a home folder. */
async function realPath(path: () => string): Promise<string | undefined> {
  try {
    return await realpath(path());
  } catch {
    return undefined;
  }
}

export interface OpenProject {
  project: Project;
  /** A manifest URI as a path relative to the project folder. */
  displayPath(uri: string): string;
  /** `advice`, and why a component might be missing when the project has no `node_modules`. */
  withMissingNote(advice: string): string;
}

/**
 * Whether to fetch the manifests of dependencies that aren't installed from the registry CDN.
 * On unless `--offline` or `WCAI_OFFLINE=1` turns it off. A project's `wcai.mcp.offline` turns it off for that project.
 */
export const registry = { enabled: process.env.WCAI_OFFLINE !== '1' };

/** One host for the process, so registry responses are fetched once however many calls need them. */
const host = withRegistry(nodeHost);

/** Opens the project at `root` with its VS Code settings, without the manifests in `exclude`. */
export async function openProject(root: string, exclude: readonly string[] = []): Promise<OpenProject> {
  const folder = pathToFileURL(`${root}/`).href;
  const settings = await vscodeSettings(root);
  const online = registry.enabled && !settings.offline;
  const project = await Project.open(host, [folder], {
    exclude: [...exclude, ...portableExcludes(settings.exclude, [folder])],
    logger: stderrLogger,
    registry: online,
  });
  if (project == null) throw new Error('Discovery was cancelled');

  return {
    project,
    displayPath: uri => (uri.startsWith('file:') ? relative(root, fileURLToPath(uri)) || '.' : uri),
    withMissingNote: advice => {
      if (project.discovery.uninstalledFolders.length === 0) return advice;

      const note = `${advice} This project has no \`node_modules\` folder, so some libraries may be missing.`;
      if (online) {
        return project.discovery.hasUnconfirmed
          ? `${note} Libraries that \`package-lock.json\` doesn't show as public aren't looked up. Install the dependencies to see them.`
          : note;
      }
      return registry.enabled && settings.unreadable
        ? `${note} The project's .vscode/settings.json couldn't be read, so they weren't looked up on jsDelivr, in case it turns on offline mode.`
        : `${note} Offline mode (--offline, WCAI_OFFLINE=1 or the wcai.mcp.offline setting) stops them being looked up on jsDelivr.`;
    },
  };
}

interface VSCodeSettings {
  exclude: string[];
  offline: boolean;
  /** The file exists but couldn't be read, so it might have turned on offline mode. */
  unreadable?: boolean;
}

/** The settings in the project's `.vscode/settings.json`, which everyone on the project shares. */
async function vscodeSettings(root: string): Promise<VSCodeSettings> {
  const file = join(root, '.vscode', 'settings.json');
  try {
    const text = await nodeHost.readText(pathToFileURL(file).href);
    const settings = text != null ? (parseJsonc(text) as Record<string, unknown> | null) : undefined;
    const exclude = settings?.['wcai.manifests.exclude'];
    return {
      exclude: Array.isArray(exclude) ? exclude.filter((e): e is string => typeof e === 'string') : [],
      offline: Boolean(settings?.['wcai.mcp.offline']),
    };
  } catch (error) {
    stderrLogger.warn(
      `Unable to read settings from ${file}: ${error instanceof Error ? error.message : String(error)}`,
    );
    return { exclude: [], offline: true, unreadable: true };
  }
}
