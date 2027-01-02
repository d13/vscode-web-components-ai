import { env, window, workspace } from 'vscode';
import { serverCommand } from '@wc-ai/cli/init';
import { mcpGuideUrl } from '../constants';
import type { Container } from '../container';
import { executeCommand } from '../system/command';
import { command } from '../system/decorators/command';
import { supportsMcpDefinitionProvider } from '../system/mcp';
import { openUrl } from '../system/uris';
import { CommandBase } from './base';

/** Stands for the project's path in a copied config, when more or fewer than one folder is open. */
export const noRoot = '<project folder>';

@command()
export class McpInformationCommand extends CommandBase {
  constructor(container: Container) {
    super(container, 'wcai.mcp.showInformation');
  }

  async execute() {
    const message = (await supportsMcpDefinitionProvider())
      ? 'The Web Component AI Tools MCP server is registered with your editor, which starts it when a chat first needs it. To use it with other agents, such as Claude Code, Grok Build or Codex, set them up for this project.'
      : "Set up your agents to use the Web Component AI Tools MCP server for this project, or copy its config into your agent's MCP settings.";

    const setUp = { title: 'Set Up Agents…' };
    const copy = { title: 'Copy Config' };
    const guide = { title: 'Open Guide' };
    const choice = await window.showInformationMessage(message, setUp, copy, guide);

    if (choice === setUp) void executeCommand('wcai.mcp.install');
    else if (choice === copy) void copyMcpConfig();
    else if (choice === guide) void openUrl(mcpGuideUrl);
  }
}

/**
 * Copies the config that runs the published `wcai` MCP server, for any agent's MCP settings. An
 * agent's user-level settings need `root`, because it starts their servers outside the project. Says
 * that it did unless it's `silent`.
 */
export async function copyMcpConfig(root?: string, options?: { silent: boolean }): Promise<void> {
  const args = [...serverCommand.args, ...(root != null ? ['--root', root] : [])];
  const config = { mcpServers: { wcai: { command: serverCommand.command, args } } };
  await env.clipboard.writeText(JSON.stringify(config, undefined, 2));
  if (options?.silent) return;
  if (root != null) {
    void window.showInformationMessage(
      root === noRoot
        ? `Copied. Put the project's path in place of ${noRoot}.`
        : 'MCP config copied, with --root for this project.',
    );
    return;
  }

  const withRoot = { title: 'Copy with --root' };
  const choice = await window.showInformationMessage(
    "MCP configuration copied to clipboard, for a project's settings. An agent's settings for all projects also need --root with the project folder.",
    withRoot,
  );
  if (choice === withRoot) await copyMcpConfig(projectRoot());
}

/** The open project's folder for `--root`, or a placeholder when there isn't just one. */
export function projectRoot(): string {
  const folders = (workspace.workspaceFolders ?? []).filter(f => f.uri.scheme === 'file');
  return folders.length === 1 ? folders[0].uri.fsPath : noRoot;
}
