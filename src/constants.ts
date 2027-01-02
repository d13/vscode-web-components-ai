/* eslint-disable @typescript-eslint/no-empty-object-type */
export const extensionPrefix = 'wcai';

export const mcpGuideUrl = 'https://github.com/d13/vscode-web-components-ai/blob/main/docs/configure-mcp.md';
export const manifestGuideUrl = `${mcpGuideUrl}#describe-your-own-components`;

export type SecretKeys = string;

export type DeprecatedGlobalStorage = {
  /** Set by 1.2.1 once its MCP server had started. */
  firstMcpStartRan: boolean;
};

export type GlobalStorage = {
  /** The versions last run on this machine. */
  version: string;
  preVersion: string;
  /** The newest versions run on any machine, through Settings Sync. */
  'synced:version': string;
  'synced:preVersion': string;
  /** Messages waiting for a window to have focus. */
  'pending:cleanUp': boolean;
  'pending:whatsNew': boolean;
  /** Where 1.2.1's server listened, kept after its settings are removed. */
  oldServer: { ports: number[]; hosts: string[] };
};

export type DeprecatedWorkspaceStorage = {};

export type WorkspaceStorage = {};

export type Commands = `wcai.${string}`;

export type CoreCommands =
  | 'vscode.open'
  | 'setContext'
  | 'workbench.action.openSettings'
  | 'workbench.action.findInFiles'
  | 'workbench.action.chat.open'
  | 'workbench.action.files.openFolder'
  | 'markdown.showPreview'
  | 'revealFileInOS';
