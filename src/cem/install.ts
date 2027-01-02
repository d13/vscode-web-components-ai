import { Uri } from 'vscode';
import { exists } from '../system/uris';

const lockfiles = {
  'pnpm-lock.yaml': 'pnpm',
  'yarn.lock': 'yarn',
  'bun.lock': 'bun',
  'bun.lockb': 'bun',
  'package-lock.json': 'npm',
  'npm-shrinkwrap.json': 'npm',
};

/** The command that installs a project's dependencies, from the nearest lockfile in `folders`. */
export async function getInstallCommand(folders: readonly string[]): Promise<string> {
  for (const folder of folders) {
    for (const [file, manager] of Object.entries(lockfiles)) {
      if (await exists(Uri.joinPath(Uri.parse(folder), file))) return `${manager} install`;
    }
  }
  return 'npm install';
}
