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
  /**
   * Whether a folder above the project can be part of it, as the top of a monorepo is. The user's
   * home folder and the top of a disk can't. Without this, nothing above the project is read.
   */
  canContainProject?(folder: string): Promise<boolean>;
}

export interface Logger {
  warn(message: string): void;
  debug?(message: string): void;
}

/** The URI of the file at `path` in the package whose `package.json` this is, or `undefined` when `path` leads outside it. */
export function resolveInPackage(packageJson: string, path: string): string | undefined {
  const folder = new URL('./', packageJson).href;
  try {
    const uri = new URL(path, folder).href;
    // An encoded slash, or a % that encodes nothing, can't be part of a file's name.
    if (/%2f|%5c/i.test(uri)) return undefined;
    decodeURIComponent(uri);
    return uri.startsWith(folder) ? uri : undefined;
  } catch {
    return undefined;
  }
}

/** Matches `AbortSignal` without depending on DOM or Node types. */
export interface CancellationSignal {
  readonly aborted: boolean;
}
