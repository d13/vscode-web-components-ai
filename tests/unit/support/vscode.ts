import { glob, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const noEvent = () => ({ dispose: () => {} });

/** What tests set up and look at: an in-memory stand-in for the parts of VS Code the extension uses. */
export const state = {
  folders: [] as { name: string; uri: Uri; index: number }[],
  workspaceFile: undefined as Uri | undefined,
  remoteName: undefined as string | undefined,
  opened: [] as string[],
  commands: [] as { command: string; args: unknown[] }[],
  /** The `node_modules` being watched, by their folder's URI, with what reports that one appeared. */
  installWatchers: new Map<string, () => void>(),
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
  /** The options of each list shown. */
  picks: [] as { title?: string; placeHolder?: string }[],
  terminals: [] as { name: string; cwd: string; typed: string; ran: boolean }[],
  shownTerminal: undefined as number | undefined,
  quickPick: undefined as QuickPick | undefined,
  editor: undefined as { text: string; inserted: string[] } | undefined,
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
    picks: [],
    terminals: [],
    shownTerminal: undefined,
    quickPick: undefined,
    editor: undefined,
    opened: [],
    commands: [],
    installWatchers: new Map(),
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
    // VS Code writes a Windows drive as c%3A, however the URI was made.
    return this.url.href.replace(
      /^(file:\/\/\/)([a-z])(?::|%3A)/i,
      (_, start, drive: string) => `${start}${drive.toLowerCase()}%3A`,
    );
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

class RelativePattern {
  constructor(
    readonly baseUri: Uri,
    readonly pattern: string,
  ) {}
}

class FileSystemError extends Error {
  code = 'FileNotFound';
}

const orNotFound = (error: unknown) => {
  throw (error as NodeJS.ErrnoException).code === 'ENOENT' ? new FileSystemError() : error;
};

async function findFiles({ baseUri, pattern }: RelativePattern): Promise<Uri[]> {
  const found: Uri[] = [];
  const exclude = (name: string) => name === 'node_modules';
  for await (const file of glob(pattern, { cwd: baseUri.fsPath, exclude })) {
    found.push(Uri.file(join(baseUri.fsPath, file)));
  }
  return found;
}

function createFileSystemWatcher(pattern: string | RelativePattern) {
  const base = pattern instanceof RelativePattern ? pattern.baseUri.toString() : undefined;
  return {
    onDidCreate: (listener: () => void) => {
      if (base != null) state.installWatchers.set(base, listener);
      return { dispose: () => {} };
    },
    onDidChange: noEvent,
    onDidDelete: noEvent,
    dispose: () => base != null && state.installWatchers.delete(base),
  };
}

class Disposable {
  constructor(readonly dispose: () => void) {}
  static from(...items: { dispose(): unknown }[]): Disposable {
    return new Disposable(() => items.forEach(i => i.dispose()));
  }
}

class CancellationTokenSource {
  readonly token = { isCancellationRequested: false };
  cancel(): void {
    this.token.isCancellationRequested = true;
  }
  dispose(): void {}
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

class MarkdownString {
  constructor(public value = '') {}
  appendMarkdown(text: string): void {
    this.value += text;
  }
  appendCodeblock(text: string): void {
    this.value += text;
  }
}

class Range {
  constructor(readonly start: number) {}
}

/** A list that searches as the user types, which tests type into and choose from. */
class QuickPick {
  value = '';
  items: { label: string; buttons?: { tooltip: string }[] }[] = [];
  selectedItems: unknown[] = [];
  private readonly events = {
    value: new EventEmitter<void>(),
    accept: new EventEmitter<void>(),
    button: new EventEmitter<unknown>(),
    hide: new EventEmitter<void>(),
  };
  readonly onDidChangeValue = this.events.value.event;
  readonly onDidAccept = this.events.accept.event;
  readonly onDidTriggerItemButton = this.events.button.event;
  readonly onDidHide = this.events.hide.event;
  show(): void {
    state.quickPick = this;
  }
  hide(): void {
    this.events.hide.fire();
  }
  dispose(): void {}
  type(value: string): void {
    this.value = value;
    this.events.value.fire();
  }
  choose(label: string, button?: string): void {
    const item = this.items.find(i => i.label === label)!;
    this.selectedItems = [item];
    if (button == null) this.events.accept.fire();
    else this.events.button.fire({ item, button: item.buttons?.find(b => b.tooltip === button) });
  }
}

class SnippetString {
  constructor(readonly value: string) {}
}

function createTerminal({ name, cwd }: { name: string; cwd: Uri }) {
  const terminal = { name, cwd: cwd.toString(), typed: '', ran: false };
  state.terminals.push(terminal);
  return {
    show: () => {},
    sendText: (text: string, run = true) => Object.assign(terminal, { typed: text, ran: run }),
  };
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

const registered = new Map<string, (...args: unknown[]) => unknown>();

/** Runs a command as VS Code does, by its ID, and waits for what the button pressed on its message does. */
export async function run(command: string, ...args: unknown[]): Promise<unknown> {
  const result = await registered.get(command)!(...args);
  await new Promise(resolve => setTimeout(resolve, 20));
  return result;
}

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
  MarkdownString,
  McpStdioServerDefinition,
  Range,
  SnippetString,
  QuickPickItemKind: { Separator: -1, Default: 0 },
  CancellationTokenSource,
  FileSystemError,
  RelativePattern,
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
    registerCommand: (command: string, run: (...args: unknown[]) => unknown) => {
      registered.set(command, run);
      return { dispose: () => registered.delete(command) };
    },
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
    showQuickPick: (items: { picked?: boolean }[], options: (typeof state.picks)[number]) => {
      state.picks.push(options);
      return Promise.resolve(items.filter(i => i.picked));
    },
    createQuickPick: () => new QuickPick(),
    createTerminal,
    get terminals() {
      return state.terminals.map((t, index) => ({
        name: t.name,
        creationOptions: { name: t.name, cwd: Uri.parse(t.cwd) },
        show: () => void (state.shownTerminal = index),
      }));
    },
    get activeTextEditor() {
      const { editor } = state;
      if (editor == null) return undefined;
      return {
        document: { getText: () => editor.text },
        insertSnippet: ({ value }: SnippetString) => Promise.resolve(void editor.inserted.push(value)),
      };
    },
    setStatusBarMessage: () => {},
    showTextDocument: () => Promise.resolve(),
    withProgress: (_: unknown, task: () => Promise<unknown>) => task(),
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
    createFileSystemWatcher,
    findFiles,
    fs: {
      readFile: (uri: Uri) => readFile(uri.fsPath).catch(orNotFound),
      stat: (uri: Uri) => stat(uri.fsPath).catch(orNotFound),
    },
    getWorkspaceFolder: () => undefined,
    getConfiguration,
    asRelativePath: (uri: Uri) => uri.fsPath,
    onDidChangeConfiguration: configurationChanged.event,
    onDidChangeWorkspaceFolders: noEvent,
  },
};
