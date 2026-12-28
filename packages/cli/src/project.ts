import { join, relative, resolve } from 'node:path';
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

export interface OpenProject {
  project: Project;
  /** A manifest URI as a path relative to the project folder. */
  displayPath(uri: string): string;
}

/**
 * Whether to fetch the manifests of dependencies that aren't installed from the registry CDN.
 * On unless `--offline` or `WCAI_OFFLINE=1` turns it off.
 */
export const registry = { enabled: process.env.WCAI_OFFLINE !== '1' };

/** One host for the process, so registry responses are fetched once however many calls need them. */
const host = withRegistry(nodeHost);

/** Opens the project at `root` without the manifests in `exclude` or in the project's VS Code settings. */
export async function openProject(root: string, exclude: readonly string[] = []): Promise<OpenProject> {
  const folder = pathToFileURL(`${root}/`).href;
  const project = await Project.open(host, [folder], {
    exclude: [...exclude, ...portableExcludes(await vscodeExcludes(root), [folder])],
    logger: stderrLogger,
    registry: registry.enabled,
  });
  if (project == null) throw new Error('Discovery was cancelled');

  return {
    project,
    displayPath: uri => (uri.startsWith('file:') ? relative(root, fileURLToPath(uri)) || '.' : uri),
  };
}

/** `advice`, and why a component might be missing when the project has no `node_modules`. */
export function withMissingNote(advice: string, project: Project): string {
  if (project.discovery.uninstalledFolders.length === 0) return advice;

  const note = `${advice} This project has no \`node_modules\` folder, so some libraries may be missing.`;
  return registry.enabled
    ? note
    : `${note} Offline mode (--offline, WCAI_OFFLINE=1 or the wcai.mcp.offline setting) stops them being looked up on jsDelivr.`;
}

/** `wcai.manifests.exclude` from the project's `.vscode/settings.json`, where excludes made in VS Code are shared. */
async function vscodeExcludes(root: string): Promise<string[]> {
  const file = join(root, '.vscode', 'settings.json');
  try {
    const text = await nodeHost.readText(pathToFileURL(file).href);
    if (text == null) return [];

    const exclude = (parseJsonc(text) as Record<string, unknown> | null)?.['wcai.manifests.exclude'];
    return Array.isArray(exclude) ? exclude.filter((e): e is string => typeof e === 'string') : [];
  } catch (error) {
    stderrLogger.warn(
      `Unable to read excludes from ${file}: ${error instanceof Error ? error.message : String(error)}`,
    );
    return [];
  }
}
