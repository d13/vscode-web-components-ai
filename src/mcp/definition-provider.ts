import type { Event, McpServerDefinition, McpServerDefinitionProvider } from 'vscode';
import { Disposable, EventEmitter, lm, McpStdioServerDefinition, workspace } from 'vscode';
import type { Container } from '../container';

const serverLabel = 'Web Component AI Tools';

export class McpDefinitionProvider implements McpServerDefinitionProvider, Disposable {
  private readonly _disposable: Disposable;
  private readonly _onDidChangeMcpServerDefinitions = new EventEmitter<void>();
  get onDidChangeMcpServerDefinitions(): Event<void> {
    return this._onDidChangeMcpServerDefinitions.event;
  }

  constructor(private readonly container: Container) {
    this._disposable = Disposable.from(
      workspace.onDidChangeWorkspaceFolders(() => this._onDidChangeMcpServerDefinitions.fire()),
      lm.registerMcpServerDefinitionProvider('wcai.McpDefinitionProvider', this),
    );
  }

  /**
   * One stdio server per local workspace folder, running the bundled `wcai` CLI on the editor's
   * own Node.js. Each server reads its folder fresh on every tool call.
   */
  provideMcpServerDefinitions(): McpServerDefinition[] {
    const folders = (workspace.workspaceFolders ?? []).filter(f => f.uri.scheme === 'file');
    const script = this.container.context.asAbsolutePath('dist/wcai.mjs');

    return folders.map(
      folder =>
        new McpStdioServerDefinition(
          folders.length > 1 ? `${serverLabel} (${folder.name})` : serverLabel,
          process.execPath,
          [script, 'mcp', '--root', folder.uri.fsPath],
          { ELECTRON_RUN_AS_NODE: '1' },
          this.container.version,
        ),
    );
  }

  dispose(): void {
    this._disposable.dispose();
    this._onDidChangeMcpServerDefinitions.dispose();
  }
}
