import { relative } from 'node:path';
import type { QuickPickItem, TreeItem, WorkspaceFolder } from 'vscode';
import { Uri, window, workspace } from 'vscode';
import type { AgentId, Change } from '@wc-ai/cli/init';
import { agentIds, agents, detectAgents, grokBuildSetup, init, nextSteps } from '@wc-ai/cli/init';
import { mcpGuideUrl } from '../constants';
import type { Container } from '../container';
import type { OldItem } from '../mcp/legacy';
import { findOldItems } from '../mcp/legacy';
import { executeCommand, executeCoreCommand } from '../system/command';
import { command } from '../system/decorators/command';
import { Logger } from '../system/logger';
import { openUrl } from '../system/uris';
import { AgentNode, instructionFiles } from '../views/agentsView';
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
    super(container, 'wcai.mcp.install');
  }

  /** Resolves once the agents are set up, or `false` when nothing was picked. */
  async execute(target?: InstallCommandArgs | TreeItem): Promise<boolean> {
    // From a view's title, VS Code passes the focused row, which isn't a choice of agent.
    const args = target != null && 'agents' in target ? target : undefined;
    const folder = args?.folder ?? (await pickFolder());
    if (folder == null) return false;

    const root = folder.uri.fsPath;
    const detected = args?.agents ?? (await detectAgents(root));
    const picked = await window.showQuickPick<AgentItem>(
      agentIds.map(id => ({ id, label: agents[id].name, description: agents[id].file, picked: detected.includes(id) })),
      {
        canPickMany: true,
        title: `Set Up Agents in ${folder.name}`,
        placeHolder: `Adds the server, and instructions to ${await instructionFiles(folder)}`,
      },
    );
    return picked?.length
      ? setUp(
          this.container,
          folder,
          picked.map(p => p.id),
        )
      : false;
  }
}

/** Sets up the agent whose + is clicked, in its row's folder. */
@command()
export class SetUpAgentCommand extends CommandBase {
  constructor(container: Container) {
    super(container, 'wcai.views.agents.setUp');
  }

  async execute(node: AgentNode): Promise<void> {
    if (node instanceof AgentNode) await setUp(this.container, node.folder, [node.agentId]);
  }
}

async function setUp(container: Container, folder: WorkspaceFolder, ids: AgentId[]): Promise<boolean> {
  const changes = await init(folder.uri.fsPath, ids);
  const left = await findLeft(container, folder);
  // Not waited for, since it can stay open.
  void showResult(folder, ids, changes, left);
  return true;
}

/** The old servers still in the folder's configs. `init` removes only the ones with 1.2.1's own names. */
async function findLeft(container: Container, folder: WorkspaceFolder): Promise<OldItem[]> {
  try {
    return (await findOldItems(container)).filter(i => i.source.type === 'file' && i.folder === folder);
  } catch (error) {
    Logger.error(error, 'Unable to look for old servers');
    return [];
  }
}

async function showResult(folder: WorkspaceFolder, ids: AgentId[], changes: Change[], left: OldItem[]): Promise<void> {
  const list = (changes: Change[]) => new Intl.ListFormat('en-GB').format(changes.map(c => c.file));
  const written = changes.filter(c => c.outcome === 'added' || c.outcome === 'updated');
  const skipped = changes.filter(c => c.outcome === 'skipped');
  const invalid = skipped.filter(c => c.invalid);
  const notUtf8 = skipped.filter(c => c.notUtf8);
  const failed = skipped.filter(c => c.failed != null);
  const byHand = skipped.filter(c => !c.invalid && !c.notUtf8 && c.failed == null);

  // What needs attention, or else what was written. VS Code cuts a message with no buttons to one line.
  const toFix = [...invalid, ...notUtf8, ...byHand];
  const toOpen = toFix.length > 0 ? toFix : written;

  const created = written.filter(c => c.created);
  const updated = written.filter(c => !c.created);
  const removed = [...new Set(changes.flatMap(c => c.removed ?? []))];
  const message = [
    ...describeAgents(ids, changes),
    created.length > 0 ? `Created ${list(created)}.` : '',
    updated.length > 0 ? `Updated ${list(updated)}.` : '',
    invalid.length > 0
      ? `Couldn't update ${list(invalid)}, which ${invalid.length === 1 ? "isn't valid JSON. Fix it" : "aren't valid JSON. Fix them"} first.`
      : '',
    byHand.length > 0
      ? `Couldn't update ${list(byHand)}, which can't be edited safely. Copy the config and add the wcai server by hand.`
      : '',
    notUtf8.length > 0
      ? `Couldn't update ${list(notUtf8)}, which ${notUtf8.length === 1 ? "isn't saved as UTF-8. Save it" : "aren't saved as UTF-8. Save them"} as UTF-8 and run Set Up Agents… again.`
      : '',
    ...failed.map(c => `Couldn't update ${c.file}: ${c.failed}.`),
    removed.length > 0 ? `Removed the old ${removed.join(' and ')}.` : '',
    left.length > 0 ? describeLeft(left, folder.uri.fsPath) : '',
    ...nextSteps(changes),
  ]
    .filter(Boolean)
    .join(' ');

  const open = { title: toOpen.length === 1 ? 'Open File' : 'Open Files' };
  const copy = { title: 'Copy Config' };
  const cleanUp = { title: 'Clean Up Old Setup…' };
  const guide = { title: 'Open Guide' };
  const show = skipped.length > 0 ? window.showWarningMessage : window.showInformationMessage;
  const choice = await show(
    message,
    ...(toOpen.length > 0 ? [open] : []),
    ...(byHand.length > 0 ? [copy] : []),
    ...(left.length > 0 ? [cleanUp] : []),
    ...(grokBuildSetup(changes) != null && left.length === 0 ? [guide] : []),
  );
  if (choice === open) {
    for (const { file } of toOpen) {
      await executeCoreCommand('vscode.open', Uri.joinPath(folder.uri, file), { preview: false });
    }
  } else if (choice === copy) {
    void copyMcpConfig();
  } else if (choice === cleanUp) {
    void executeCommand('wcai.mcp.cleanUp');
  } else if (choice === guide) {
    void openUrl(`${mcpGuideUrl}#grok-build`);
  }
}

/** Which of the agents were set up, and which already were. */
function describeAgents(ids: AgentId[], changes: Change[]): string[] {
  const names = (outcomes: Change['outcome'][]) =>
    ids.filter(id => changes.some(c => c.agent === id && outcomes.includes(c.outcome))).map(id => agents[id].name);
  const list = (names: string[]) => new Intl.ListFormat('en-GB').format(names);

  const setUp = names(['added', 'updated']);
  const already = names(['kept', 'unchanged']);
  return [
    setUp.length > 0 ? `Set up ${list(setUp)}.` : '',
    already.length > 0 ? `${list(already)} ${already.length === 1 ? 'was' : 'were'} already set up.` : '',
  ];
}

function describeLeft(left: OldItem[], root: string): string {
  const files = new Set(left.flatMap(({ source }) => (source.type === 'file' ? [source.config.file] : [])));
  if (files.size > 1) return `Old 1.2.1 entries remain in ${files.size} files.`;

  const [file] = files;
  const names = left.map(i => i.name).join(' and ');
  return `${names} in ${relative(root, file)} still ${left.length === 1 ? 'points' : 'point'} at the old 1.2.1 server.`;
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
