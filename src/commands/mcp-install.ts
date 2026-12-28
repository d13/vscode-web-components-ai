import type { QuickPickItem, WorkspaceFolder } from 'vscode';
import { window, workspace } from 'vscode';
import type { AgentId } from '@wc-ai/cli/init';
import { agentIds, agents, detectAgents, init } from '@wc-ai/cli/init';
import type { Container } from '../container';
import { command } from '../system/decorators/command';
import { AgentNode } from '../views/agentsView';
import { CommandBase } from './base';
import { copyMcpConfig } from './mcp-information';

interface AgentItem extends QuickPickItem {
  id: AgentId;
}

/** Adds the MCP server to the project configs of the agents the user picks, the way `wcai init` does. */
@command()
export class McpInstallCommand extends CommandBase {
  constructor(container: Container) {
    super(container, ['wcai.mcp.install', 'wcai.views.agents.setUp']);
  }

  async execute(node?: AgentNode) {
    const folder = node instanceof AgentNode ? node.folder : await pickFolder();
    if (folder == null) return;

    const root = folder.uri.fsPath;
    const detected = node instanceof AgentNode ? [node.agentId] : await detectAgents(root);
    const picked = await window.showQuickPick<AgentItem>(
      agentIds.map(id => ({ id, label: agents[id].name, description: agents[id].file, picked: detected.includes(id) })),
      {
        canPickMany: true,
        title: 'Set Up Agents',
        placeHolder: `Agents to give the Web Component AI Tools MCP server in ${folder.name}`,
      },
    );
    if (!picked?.length) return;

    const changes = await init(
      root,
      picked.map(p => p.id),
    );
    const skipped = changes.filter(c => c.outcome === 'skipped');
    const written = changes.filter(c => c.outcome === 'added' || c.outcome === 'updated').map(c => c.file);

    if (skipped.length > 0) {
      const copy = { title: 'Copy Config' };
      const choice = await window.showWarningMessage(
        `Couldn't update ${skipped.map(c => c.file).join(', ')}, which isn't plain JSON. Copy the config and add the wcai server by hand.`,
        copy,
      );
      if (choice === copy) void copyMcpConfig();
      return;
    }

    const names = picked.map(p => p.label).join(', ');
    void window.showInformationMessage(
      written.length > 0
        ? `Set up ${names} to use the Web Component AI Tools MCP server. Updated ${written.join(', ')}.`
        : `${names} already use the Web Component AI Tools MCP server.`,
    );
  }
}

async function pickFolder(): Promise<WorkspaceFolder | undefined> {
  const folders = (workspace.workspaceFolders ?? []).filter(f => f.uri.scheme === 'file');
  if (folders.length === 0) {
    void window.showErrorMessage('Open a project folder to set up agents for it.');
    return undefined;
  }
  if (folders.length === 1) return folders[0];
  return window.showWorkspaceFolderPick({ placeHolder: 'Project folder to set up agents for' });
}
