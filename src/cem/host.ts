import { FileSystemError, FileType, RelativePattern, Uri, workspace } from 'vscode';
import { homeOrDisk } from '@wc-ai/cli/folders';
import type { Host, Logger as CoreLogger } from '@wc-ai/core';
import { Logger } from '../system/logger';

const decoder = new TextDecoder();

/** File access for `@wc-ai/core` through `workspace.fs`, so it works on any file system VS Code can open. */
export const vscodeHost: Host = {
  async findFiles(folder, fileName) {
    const files = await workspace.findFiles(
      new RelativePattern(Uri.parse(folder), `**/${fileName}`),
      '**/node_modules/**',
    );
    return files.map(uri => uri.toString());
  },
  async readText(uri) {
    try {
      return decoder.decode(await workspace.fs.readFile(Uri.parse(uri)));
    } catch (error) {
      if (isFileNotFound(error)) return undefined;
      throw error;
    }
  },
  async readDirectory(uri) {
    try {
      const entries = await workspace.fs.readDirectory(Uri.parse(uri));
      return entries.map(([name, type]) => (type & FileType.Directory ? `${name}/` : name));
    } catch (error) {
      if (isFileNotFound(error)) return undefined;
      throw error;
    }
  },
  async stat(uri) {
    try {
      return { mtime: (await workspace.fs.stat(Uri.parse(uri))).mtime };
    } catch (error) {
      if (isFileNotFound(error)) return undefined;
      throw error;
    }
  },
  async canContainProject(folder) {
    const uri = Uri.parse(folder);
    return uri.scheme === 'file' && (await homeOrDisk(uri.fsPath)) == null;
  },
};

export const coreLogger: CoreLogger = {
  warn: message => Logger.warn(message),
  debug: message => {
    if (Logger.enabled('debug')) Logger.debug(message);
  },
};

/** Also true for a URI no file system here can open, which VS Code reports as unavailable. */
function isFileNotFound(error: unknown): boolean {
  return error instanceof FileSystemError && (error.code === 'FileNotFound' || error.code === 'Unavailable');
}
