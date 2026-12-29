import type { QuickPickItem, WorkspaceFolder } from 'vscode';
import { Uri, window, workspace } from 'vscode';
import type { AgentId, Change } from '@wc-ai/cli/init';
import { agentIds, agents, detectAgents, grokBuildSetup, init, nextSteps } from '@wc-ai/cli/init';
import { mcpGuideUrl } from '../constants';
import type { Container } from '../container';
import { executeCoreCommand } from '../system/command';
import { command } from '../system/decorators/command';
import { openUrl } from '../system/uris';
import { AgentNode } from '../views/agentsView';
import { CommandBase } from './base';
import { copyMcpConfig } from './mcp-information';

interface AgentItem extends QuickPickItem {
  id: AgentId;
}

/** Agents to tick to start with, and the folder to set them up in when it's known. */
export interface InstallCommandArgs {
  agents: AgentId[];
  folder?: WorkspaceFolder;
}

/** Adds the MCP server to the project configs of the agents the user picks, the way `wcai init` does. */
@command()
export class McpInstallCommand extends CommandBase {
  constructor(container: Container) {
    super(container, ['wcai.mcp.install', 'wcai.views.agents.setUp']);
  }

  async execute(target?: AgentNode | InstallCommandArgs) {
    // From the view's title, VS Code passes whatever row is selected.
    const args: InstallCommandArgs | undefined =
      target instanceof AgentNode
        ? { agents: [target.agentId], folder: target.folder }
        : target != null && 'agents' in target
          ? target
          : undefined;
    const folder = args?.folder ?? (await pickFolder());
    if (folder == null) return;

    const root = folder.uri.fsPath;
    const detected = args?.agents ?? (await detectAgents(root));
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

    const removed = [...new Set(changes.flatMap(c => c.removed ?? []))];
    const removedNote = removed.length > 0 ? ` Removed the old ${removed.join(' and ')}.` : '';

    const names = picked.map(p => p.label).join(', ');
    const stepsNote = nextSteps(changes)
      .map(step => ` ${step}`)
      .join('');
    const guide = { title: 'Open Guide' };
    const guideButton = grokBuildSetup(changes) != null ? [guide] : [];

    if (skipped.length > 0) {
      const list = (changes: Change[]) => changes.map(c => c.file).join(', ');
      const byHand = skipped.filter(c => !c.notUtf8 && c.failed == null);
      const notUtf8 = skipped.filter(c => c.notUtf8);
      const failed = skipped.filter(c => c.failed != null);
      const message = [
        written.length > 0 ? `Updated ${written.join(', ')}.` : '',
        byHand.length > 0
          ? `Couldn't update ${list(byHand)}, which can't be edited safely. Copy the config and add the wcai server by hand.`
          : '',
        notUtf8.length > 0
          ? `Couldn't update ${list(notUtf8)}, which ${notUtf8.length === 1 ? "isn't saved as UTF-8. Save it" : "aren't saved as UTF-8. Save them"} as UTF-8 and run Set Up Agents… again.`
          : '',
        ...failed.map(c => `Couldn't update ${c.file}: ${c.failed}.`),
      ]
        .filter(Boolean)
        .join(' ');
      const copy = { title: 'Copy Config' };
      const open = { title: notUtf8.length === 1 ? 'Open File' : 'Open Files' };
      const choice = await window.showWarningMessage(
        message + removedNote + stepsNote,
        ...(byHand.length > 0 ? [copy] : []),
        ...(notUtf8.length > 0 ? [open] : []),
        ...guideButton,
      );
      if (choice === copy) {
        void copyMcpConfig();
      } else if (choice === guide) {
        openGrokBuildGuide();
      } else if (choice === open) {
        for (const { file } of notUtf8) {
          await executeCoreCommand('vscode.open', Uri.joinPath(folder.uri, file), { preview: false });
        }
      }
      return;
    }

    const choice = await window.showInformationMessage(
      written.length > 0
        ? `Set up ${names} to use the Web Component AI Tools MCP server. Updated ${written.join(', ')}.${removedNote}${stepsNote}`
        : `${names} already ${picked.length === 1 ? 'uses' : 'use'} the Web Component AI Tools MCP server.`,
      ...guideButton,
    );
    if (choice === guide) openGrokBuildGuide();
  }
}

function openGrokBuildGuide() {
  void openUrl(`${mcpGuideUrl}#grok-build`);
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
