import type { Disposable, StatusBarItem } from 'vscode';
import { MarkdownString, StatusBarAlignment, ThemeColor, window } from 'vscode';
import type { Container } from '../container';
import { configuration } from '../system/configuration';

/**
 * Owns the MCP server status bar item. Visibility is governed by the
 * `wcai.mcp.statusBar.enabled` setting and the corresponding show/hide
 * commands; running state mirrors the MCP provider.
 */
export class McpStatusBar implements Disposable {
  private readonly _disposables: Disposable[] = [];
  private _item: StatusBarItem | undefined;

  constructor(private readonly _container: Container) {
    this._disposables.push(
      configuration.onDidChange(e => {
        if (e.affectsConfiguration('wcai.mcp.statusBar.enabled')) {
          this.applyVisibility();
        }
      }),
      this._container.mcp.onDidChangeHttpServerState(() => this.update()),
    );

    this.applyVisibility();
  }

  private applyVisibility(): void {
    const enabled = configuration.get('mcp.statusBar.enabled');
    if (enabled) {
      this.ensureItem();
      this.update();
    } else if (this._item) {
      this._item.dispose();
      this._item = undefined;
    }
  }

  private ensureItem(): void {
    if (this._item) return;
    // Right-aligned, low priority so it sits near other extension-owned items
    // rather than next to the language/encoding indicators.
    this._item = window.createStatusBarItem('wcai.mcp', StatusBarAlignment.Right, 50);
    this._item.name = 'Web Component AI Tools: MCP Server';
    this._item.command = 'wcai.views.cemList.focus';
  }

  private update(): void {
    const item = this._item;
    if (!item) return;

    const info = this._container.mcp.getServerInfo();
    if (info) {
      item.text = '$(wcai-logo-outline) Running';
      item.tooltip = this.buildTooltip(info.url, info.mcpUrl, info.sseUrl);
      item.backgroundColor = undefined;
    } else {
      item.text = '$(wcai-logo-outline) Stopped';
      item.tooltip = this.buildStoppedTooltip();
      item.backgroundColor = new ThemeColor('statusBarItem.warningBackground');
    }
    item.show();
  }

  private buildTooltip(url: string, mcpUrl: string, sseUrl: string): MarkdownString {
    const md = new MarkdownString(undefined, true);
    md.isTrusted = true;
    md.appendMarkdown(`**Web Component AI Tools**\n\n**MCP Server** — running\n\n`);
    md.appendMarkdown(`- URL: \`${url}\`\n`);
    md.appendMarkdown(`- HTTP: \`${mcpUrl}\`\n`);
    md.appendMarkdown(`- SSE: \`${sseUrl}\`\n\n`);
    md.appendMarkdown(`[Show server info](command:wcai.mcp.showInformation) · `);
    md.appendMarkdown(`[Stop server](command:wcai.mcp.stop) · `);
    md.appendMarkdown(`[Show Manifests](command:wcai.views.cemList.focus)`);
    return md;
  }

  private buildStoppedTooltip(): MarkdownString {
    const md = new MarkdownString(undefined, true);
    md.isTrusted = true;
    md.appendMarkdown(`**Web Component AI Tools**\n\n**MCP Server** — stopped\n\n`);
    md.appendMarkdown(`[Start server](command:wcai.mcp.start) · `);
    md.appendMarkdown(`[Show Manifests](command:wcai.views.cemList.focus)`);
    return md;
  }

  dispose(): void {
    this._item?.dispose();
    this._item = undefined;
    this._disposables.forEach(d => d.dispose());
  }
}
