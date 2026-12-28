import { relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { Logger } from '@wc-ai/core';
import { Project, withRegistry } from '@wc-ai/core';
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

export async function openProject(root: string): Promise<OpenProject> {
  const project = await Project.open(host, [pathToFileURL(`${root}/`).href], {
    logger: stderrLogger,
    registry: registry.enabled,
  });
  if (project == null) throw new Error('Discovery was cancelled');

  return {
    project,
    displayPath: uri => (uri.startsWith('file:') ? relative(root, fileURLToPath(uri)) || '.' : uri),
  };
}
