import { relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { Logger } from '@wc-ai/core';
import { findInstallFolders, portableExcludes, Project, withRegistry } from '@wc-ai/core';
import { homeOrDisk } from './folders.js';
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
  const reason = await homeOrDisk(root);
  if (reason == null) return undefined;

  return `wcai needs a project folder, but it started in ${root}, ${reason}. Start it in your project folder instead. If it always starts here, add --root with the project's full path.`;
}

export interface OpenProject {
  project: Project;
  /** A manifest URI as a path relative to the project folder. */
  displayPath(uri: string): string;
  /** `advice`, and why a component might be missing when dependencies aren't all installed. */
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
  const settings = await vscodeSettings(folder);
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

      const note = `${advice} Not all of this project's dependencies are installed, so some libraries may be missing.`;
      if (online) {
        return project.discovery.hasUnconfirmed
          ? `${note} Libraries that \`package-lock.json\` doesn't show as public aren't looked up. Install the dependencies to see them.`
          : note;
      }
      return registry.enabled && settings.unreadable
        ? `${note} The project's ${relative(root, settings.unreadable)} couldn't be read, so they weren't looked up on jsDelivr, in case it turns on offline mode.`
        : `${note} Offline mode (--offline, WCAI_OFFLINE=1 or the wcai.mcp.offline setting) stops them being looked up on jsDelivr.`;
    },
  };
}

interface VSCodeSettings {
  exclude: string[];
  /** `undefined` when the file doesn't say. */
  offline?: boolean;
  /** The file, when it exists but couldn't be read, so it might have turned on offline mode. */
  unreadable?: string;
}

/**
 * The settings in the project's `.vscode/settings.json`, which everyone on the project shares.
 * Offline mode is the nearest value from there up to the top of the repository. Excludes are only
 * the project folder's, as in the Components view.
 */
async function vscodeSettings(folder: string): Promise<VSCodeSettings> {
  const settings = await readSettings(folder);
  const [, ...above] = await findInstallFolders(nodeHost, folder);
  for (const parent of above) {
    if (settings.offline != null) break;
    const { offline, unreadable } = await readSettings(parent);
    Object.assign(settings, { offline, unreadable });
  }
  return settings;
}

async function readSettings(folder: string): Promise<VSCodeSettings> {
  const uri = new URL('.vscode/settings.json', folder).href;
  try {
    const text = await nodeHost.readText(uri);
    const settings = text != null ? (parseJsonc(text) as Record<string, unknown> | null) : undefined;
    const exclude = settings?.['wcai.manifests.exclude'];
    const offline = settings?.['wcai.mcp.offline'];
    return {
      exclude: Array.isArray(exclude) ? exclude.filter((e): e is string => typeof e === 'string') : [],
      offline: offline != null ? Boolean(offline) : undefined,
    };
  } catch (error) {
    const file = fileURLToPath(uri);
    stderrLogger.warn(
      `Unable to read settings from ${file}: ${error instanceof Error ? error.message : String(error)}`,
    );
    return { exclude: [], offline: true, unreadable: file };
  }
}
