/**
 * The file access the core needs, supplied by each environment (VS Code, Node, the browser).
 * Every location is a URI string. Folder URIs end with `/`.
 */
export interface Host {
  /** Every file with this name under `folder`, skipping `node_modules`. */
  findFiles(folder: string, fileName: string): Promise<string[]>;
  /** The file's text, or `undefined` when it doesn't exist. Other failures throw. */
  readText(uri: string): Promise<string | undefined>;
  /**
   * The names of a folder's entries, with a trailing `/` on folders, or `undefined` when the
   * folder doesn't exist. Entry names are not URI-encoded.
   */
  readDirectory(uri: string): Promise<string[] | undefined>;
  /** The file's modification time in milliseconds, or `undefined` when it doesn't exist. */
  stat(uri: string): Promise<{ mtime: number } | undefined>;
}

export interface Logger {
  warn(message: string): void;
  debug?(message: string): void;
}

/** Matches `AbortSignal` without depending on DOM or Node types. */
export interface CancellationSignal {
  readonly aborted: boolean;
}
