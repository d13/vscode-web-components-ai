import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** What tests set up and look at: an in-memory stand-in for the parts of VS Code the extension uses. */
export const state = {
  folders: [] as { name: string; uri: Uri; index: number }[],
  workspaceFile: undefined as Uri | undefined,
  remoteName: undefined as string | undefined,
  opened: [] as string[],
  commands: [] as { command: string; args: unknown[] }[],
  /** Settings by their full name, at each level. */
  global: {} as Record<string, unknown>,
  workspace: {} as Record<string, unknown>,
  /** Keyed by the folder's URI. */
  folder: {} as Record<string, Record<string, unknown>>,
  /** Settings VS Code refuses to write, because no installed extension declares them. */
  undeclared: [] as string[],
  messages: [] as string[],
  /** The button to press on the next messages, by title. */
  press: [] as string[],
  clipboard: '',
};

export function reset(): void {
  Object.assign(state, {
    folders: [],
    workspaceFile: undefined,
    remoteName: undefined,
    global: {},
    workspace: {},
    folder: {},
    undeclared: [],
    messages: [],
    press: [],
    clipboard: '',
    opened: [],
    commands: [],
  });
}

/** Opens folders the way VS Code does: several make a multi-root workspace. */
export function openFolders(...paths: string[]): void {
  state.folders = paths.map((path, index) => ({ name: path.split(/[\\/]/).pop()!, uri: Uri.file(path), index }));
  state.workspaceFile = paths.length > 1 ? Uri.file(join(paths[0], '..', 'all.code-workspace')) : undefined;
}

class Uri {
  private constructor(private readonly url: URL) {}
  static file(path: string): Uri {
    return new Uri(pathToFileURL(path));
  }
  static parse(uri: string): Uri {
    return new Uri(new URL(uri));
  }
  static joinPath(uri: Uri, ...segments: string[]): Uri {
    return new Uri(new URL(segments.join('/'), `${uri.toString().replace(/\/$/, '')}/`));
  }
  get scheme(): string {
    return this.url.protocol.slice(0, -1);
  }
  get path(): string {
    return decodeURIComponent(this.url.pathname);
  }
  get fsPath(): string {
    // VS Code gives Windows drives in lower case, unlike Node.
    return fileURLToPath(this.url).replace(/^[A-Z]:/, drive => drive.toLowerCase());
  }
  toString(): string {
    return this.url.href;
  }
}

class EventEmitter<T> {
  private readonly listeners = new Set<(e: T) => void>();
  readonly event = (listener: (e: T) => void, thisArg?: unknown) => {
    const bound = listener.bind(thisArg);
    this.listeners.add(bound);
    return { dispose: () => this.listeners.delete(bound) };
  };
  fire(e: T): void {
    for (const listener of [...this.listeners]) listener(e);
  }
  dispose(): void {
    this.listeners.clear();
  }
}

class Disposable {
  constructor(readonly dispose: () => void) {}
  static from(...items: { dispose(): unknown }[]): Disposable {
    return new Disposable(() => items.forEach(i => i.dispose()));
  }
}

class TreeItem {
  constructor(
    readonly label: string,
    readonly collapsibleState = 0,
  ) {}
}

class ThemeIcon {
  static readonly Folder = new ThemeIcon('folder');
  constructor(
    readonly id: string,
    readonly color?: unknown,
  ) {}
}

class McpStdioServerDefinition {
  constructor(
    readonly label: string,
    readonly command: string,
    readonly args: string[],
    readonly env: Record<string, string>,
    readonly version: string,
  ) {}
}

const ConfigurationTarget = { Global: 1, Workspace: 2, WorkspaceFolder: 3 };
const configurationChanged = new EventEmitter<{ affectsConfiguration(section: string): boolean }>();

function getConfiguration(prefix?: string, scope?: Uri | { uri: Uri }) {
  const uri = scope instanceof Uri ? scope : scope?.uri;
  const inFolder = (uri != null ? state.folder[uri.toString()] : undefined) ?? {};
  const full = (section: string) => (prefix ? `${prefix}.${section}` : section);
  return {
    get(section: string, fallback?: unknown) {
      const key = full(section);
      return inFolder[key] ?? state.workspace[key] ?? state.global[key] ?? fallback;
    },
    inspect(section: string) {
      const key = full(section);
      return {
        key,
        globalValue: state.global[key],
        workspaceValue: state.workspace[key],
        workspaceFolderValue: inFolder[key],
      };
    },
    update(section: string, value: unknown, target: number) {
      const key = full(section);
      if (state.undeclared.includes(key)) return Promise.reject(new Error(`${key} is not a registered configuration`));

      let level = target === ConfigurationTarget.Global ? state.global : state.workspace;
      if (target === ConfigurationTarget.WorkspaceFolder) level = state.folder[uri!.toString()] ??= {};
      if (value === undefined) delete level[key];
      else level[key] = value;
      configurationChanged.fire({ affectsConfiguration: s => key === s || key.startsWith(`${s}.`) });
      return Promise.resolve();
    },
  };
}

const noEvent = () => ({ dispose: () => {} });

function showMessage(message: string, ...items: (string | { title: string })[]) {
  state.messages.push(message);
  const pressed = items.find(i => typeof i === 'object' && i.title === state.press[0]);
  if (pressed != null) state.press.shift();
  return Promise.resolve(pressed);
}

export const vscode = {
  ConfigurationTarget,
  Disposable,
  EventEmitter,
  ExtensionMode: { Production: 1, Development: 2, Test: 3 },
  McpStdioServerDefinition,
  QuickPickItemKind: { Separator: -1, Default: 0 },
  RelativePattern: class {},
  ThemeColor: class {},
  ThemeIcon,
  TreeItem,
  TreeItemCollapsibleState: { None: 0, Collapsed: 1, Expanded: 2 },
  Uri,
  commands: {
    executeCommand: (command: string, ...args: unknown[]) => {
      state.commands.push({ command, args });
      return Promise.resolve();
    },
    registerCommand: noEvent,
  },
  env: {
    appName: 'Code',
    get remoteName() {
      return state.remoteName;
    },
    openExternal: (url: string) => {
      state.opened.push(url);
      return Promise.resolve(true);
    },
    clipboard: {
      writeText: (text: string) => {
        state.clipboard = text;
        return Promise.resolve();
      },
    },
  },
  lm: { registerMcpServerDefinitionProvider: noEvent },
  window: {
    createOutputChannel: () => ({ appendLine: () => {}, dispose: () => {} }),
    showErrorMessage: showMessage,
    showInformationMessage: showMessage,
    /** Accepts what's ticked to start with. */
    showQuickPick: (items: { picked?: boolean }[]) => Promise.resolve(items.filter(i => i.picked)),
    showWarningMessage: showMessage,
    state: { focused: true },
  },
  workspace: {
    get workspaceFolders() {
      return state.folders.length > 0 ? state.folders : undefined;
    },
    get workspaceFile() {
      return state.workspaceFile;
    },
    createFileSystemWatcher: () => ({
      onDidCreate: noEvent,
      onDidChange: noEvent,
      onDidDelete: noEvent,
      dispose: () => {},
    }),
    fs: { readFile: (uri: Uri) => readFile(uri.fsPath), stat: (uri: Uri) => stat(uri.fsPath) },
    getConfiguration,
    onDidChangeConfiguration: configurationChanged.event,
    onDidChangeWorkspaceFolders: noEvent,
  },
};
