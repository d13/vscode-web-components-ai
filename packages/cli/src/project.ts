import { relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { Logger } from '@wcai/core';
import { Project } from '@wcai/core';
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

export async function openProject(root: string): Promise<OpenProject> {
  const project = await Project.open(nodeHost, [pathToFileURL(`${root}/`).href], { logger: stderrLogger });
  if (project == null) throw new Error('Discovery was cancelled');

  return {
    project,
    displayPath: uri => (uri.startsWith('file:') ? relative(root, fileURLToPath(uri)) || '.' : uri),
  };
}
