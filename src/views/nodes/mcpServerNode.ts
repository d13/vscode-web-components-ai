import { MarkdownString, ThemeColor, ThemeIcon, TreeItem, TreeItemCollapsibleState } from 'vscode';
import type { HttpTransportInfo } from '../../mcp/utils/transport';

/**
 * Represents the MCP server status in the tree view
 */
export class McpServerNode extends TreeItem {
  public readonly serverInfo: HttpTransportInfo | undefined;
  public readonly isRunning: boolean;

  constructor(serverInfo: HttpTransportInfo | undefined) {
    const isRunning = serverInfo !== undefined;
    super('MCP Server', TreeItemCollapsibleState.None);

    this.serverInfo = serverInfo;
    this.isRunning = isRunning;

    if (isRunning) {
      this.iconPath = new ThemeIcon('mcp', new ThemeColor('debugIcon.startForeground'));
      this.contextValue = 'mcpServerRunning';
      this.description = serverInfo.url;
      this.tooltip = this.createRunningTooltip(serverInfo);
    } else {
      this.iconPath = new ThemeIcon('mcp', new ThemeColor('debugIcon.disconnectForeground'));
      this.contextValue = 'mcpServerStopped';
      this.description = 'Stopped';
      this.tooltip = this.createStoppedTooltip();
    }
  }

  private createRunningTooltip(serverInfo: HttpTransportInfo): MarkdownString {
    const md = new MarkdownString(undefined, true);
    md.isTrusted = true;
    md.appendMarkdown(`**MCP Server** — running\n\n`);
    md.appendMarkdown(`- URL: \`${serverInfo.url}\`\n`);
    md.appendMarkdown(`- HTTP: \`${serverInfo.mcpUrl}\`\n`);
    md.appendMarkdown(`- SSE: \`${serverInfo.sseUrl}\``);
    return md;
  }

  private createStoppedTooltip(): MarkdownString {
    const md = new MarkdownString(undefined, true);
    md.isTrusted = true;
    md.appendMarkdown(`**MCP Server** — stopped\n\n`);
    md.appendMarkdown(`[Start server](command:wcai.mcp.start)`);
    return md;
  }
}
