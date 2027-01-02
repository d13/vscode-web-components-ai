import type { QuickPickItem } from 'vscode';
import { env, QuickPickItemKind, Uri, window } from 'vscode';
import type { AgentId } from '@wc-ai/cli/init';
import type { Commands } from '../constants';
import type { Container } from '../container';
import type { OldItem } from '../mcp/legacy';
import { findOldItems, homeLabel, removeOldItems } from '../mcp/legacy';
import { executeCommand, executeCoreCommand } from '../system/command';
import { command } from '../system/decorators/command';
import { Logger } from '../system/logger';
import { LegacyEntryNode } from '../views/agentsView';
import { CommandBase } from './base';
import { copyMcpConfig, noRoot, projectRoot } from './mcp-information';
import type { InstallCommandArgs } from './mcp-install';

interface OldItemPick extends QuickPickItem {
  item?: OldItem;
}

const title = 'Clean Up Old Setup';

/** Removes what 1.2.1's setup left in agents' configs and VS Code's settings, for the entries the user leaves ticked. */
@command()
export class McpCleanUpCommand extends CommandBase {
  constructor(container: Container, command: Commands = 'wcai.mcp.cleanUp') {
    super(container, command);
  }

  /** Checks everything, whatever it's passed: from the view's menu, VS Code passes the focused row. */
  execute(): Promise<void> {
    return this.cleanUp();
  }

  protected async cleanUp(file?: string): Promise<void> {
    const found = await findOldItems(this.container, file);
    const byHand = found.filter(i => i.manual != null);
    const removable = found.filter(i => i.manual == null);

    if (found.length === 0) {
      void window.showInformationMessage(
        `No old 1.2.1 setup found in your project folders, settings or ${lowerFirst(homeLabel())}.${remoteNote()}`,
      );
      return;
    }

    if (removable.length > 0) {
      const picked = await window.showQuickPick(toPicks(removable), {
        canPickMany: true,
        ignoreFocusOut: true,
        matchOnDescription: true,
        matchOnDetail: true,
        title: env.remoteName != null ? `${title} (on ${env.remoteName})` : title,
        placeHolder: 'Old 1.2.1 entries to remove. A copy of each file is kept.',
      });
      if (picked == null) return;

      const items = picked.map(p => p.item).filter(i => i != null);
      if (items.length > 0) await this.remove(items, byHand);
    }

    if (byHand.length > 0) void showByHand(byHand);
  }

  private async remove(items: OldItem[], byHand: OldItem[]) {
    let result;
    try {
      result = await removeOldItems(this.container, items);
    } catch (error) {
      Logger.error(error, 'McpCleanUpCommand');
      const message = error instanceof Error ? error.message : String(error);
      void window.showErrorMessage(`Nothing was removed, because the files couldn't be backed up: ${message}`);
      return;
    }

    void this.container.agentsView.refresh();
    byHand.push(
      ...result.failed.map(i => ({
        ...i,
        manual:
          i.source.type === 'setting'
            ? `VS Code can edit it only while the ${i.agent} extension is installed`
            : "it couldn't be edited",
      })),
    );
    if (result.removed.length > 0) void offerNextSteps(result.removed, result.backup);
  }
}

/** Cleans up only the file of the row whose trash icon is clicked. */
@command()
export class CleanUpFileCommand extends McpCleanUpCommand {
  constructor(container: Container) {
    super(container, 'wcai.views.agents.cleanUp');
  }

  override async execute(node?: LegacyEntryNode): Promise<void> {
    if (node instanceof LegacyEntryNode) await this.cleanUp(node.configUri.fsPath);
  }
}

function toPicks(items: OldItem[]): OldItemPick[] {
  return [...new Set(items.map(i => i.group))].flatMap(group => [
    { label: group, kind: QuickPickItemKind.Separator },
    ...items
      .filter(i => i.group === group)
      .map(item => ({
        label: item.name,
        description: [item.agent, item.url].filter(Boolean).join(' · '),
        detail: item.source.type === 'file' ? item.source.config.file : item.source.setting.section,
        picked: true,
        item,
      })),
  ]);
}

/** Offers what's left to do after a clean-up, until each step is done or the message is closed. */
async function offerNextSteps(removed: OldItem[], backup: string) {
  const servers = removed.filter(i => i.agent !== 'Old setting');
  const agentIds = [...new Set(servers.map(i => i.agentId).filter((id): id is AgentId => id != null))];
  // VS Code needs no setup: the extension registers the server itself.
  const byConfig = servers.filter(i => i.agentId == null && i.agent !== 'VS Code');
  const others = new Intl.ListFormat('en-GB').format(new Set(byConfig.map(i => i.agent)));
  // An agent starts the servers in its user-level settings outside any project.
  const root = byConfig.some(i => i.folder == null) ? projectRoot() : undefined;

  const setUp = { title: 'Set Up Agents…' };
  const copy = { title: 'Copy Config' };
  // The file manager can't show a folder on a remote machine.
  const isRemote = env.remoteName != null;
  const showBackup = { title: isRemote ? 'Copy Backup Path' : 'Show Backup' };
  const left = new Set([...(agentIds.length > 0 ? [setUp] : []), ...(byConfig.length > 0 ? [copy] : []), showBackup]);

  const isOne = removed.length === 1;
  const kept = isRemote ? `. The ${isOne ? 'original is' : 'originals are'} in ${backup}.` : ', and kept a copy.';
  let done = `Removed ${removed.length} old ${isOne ? 'entry' : 'entries'}${kept}${remoteNote()}`;
  let choice: { title: string } | undefined;
  do {
    const next = [
      left.has(setUp) ? 'set up your agents again' : '',
      left.has(copy) ? `copy the config for ${others}` : '',
    ].filter(Boolean);
    const todo = next.length > 0 ? ` Next, ${next.join(', and ')}.` : '';
    choice = await window.showInformationMessage(done + todo, ...left);
    if (choice == null) return;

    if (choice === setUp) {
      const folders = new Set(servers.map(i => i.folder).filter(f => f != null));
      const args: InstallCommandArgs = { agents: agentIds, folder: folders.size === 1 ? [...folders][0] : undefined };
      // Still offered when the list was closed without setting any up.
      if (await executeCommand<InstallCommandArgs, boolean>('wcai.mcp.install', args)) left.delete(setUp);
      done = 'The old entries are gone.';
    } else if (choice === copy) {
      await copyMcpConfig(root, { silent: true });
      left.delete(copy);
      done = `Copied. Paste it into the MCP settings of ${others}.${root === noRoot ? ` Put the project's path in place of ${noRoot}.` : ''}`;
    } else {
      if (isRemote) await env.clipboard.writeText(backup);
      else void executeCoreCommand('revealFileInOS', Uri.file(backup));
      left.delete(showBackup);
      done = 'The old entries are gone.';
    }
    // After a copy, there's still where to paste it to say.
  } while (left.size > 0 || choice === copy);
}

async function showByHand(items: OldItem[]) {
  const lines = items.map(i => {
    const where = i.source.type === 'file' ? i.source.config.file : `${i.source.setting.section} in ${i.group}`;
    return `${i.name} in ${where} (${i.manual})`;
  });
  const files = [...new Set(items.flatMap(i => (i.source.type === 'file' ? [i.source.config.file] : [])))];

  const open = { title: files.length === 1 ? 'Open File' : 'Open Files' };
  const choice = await window.showWarningMessage(
    `Remove ${items.length === 1 ? 'this old entry' : 'these old entries'} by hand: ${lines.join('; ')}.`,
    ...(files.length > 0 ? [open] : []),
  );
  if (choice === open) {
    for (const file of files) await executeCoreCommand('vscode.open', Uri.file(file), { preview: false });
  }
}

function remoteNote(): string {
  return env.remoteName != null
    ? " Agents on your own computer weren't checked: run this again in a local window for those."
    : '';
}

function lowerFirst(text: string): string {
  return text.charAt(0).toLowerCase() + text.slice(1);
}
