import type { Terminal, TerminalOptions, Uri } from 'vscode';
import { window } from 'vscode';
import type { Container } from '../container';
import { command } from '../system/decorators/command';
import { InstallNode } from '../views/nodes/installNode';
import { CommandBase } from './base';

/** Opens a terminal in the project folder with the install command typed in, for the user to run. */
@command()
export class InstallDependenciesCommand extends CommandBase {
  constructor(container: Container) {
    super(container, 'wcai.views.cemList.install');
  }

  execute(node: InstallNode) {
    if (!(node instanceof InstallNode)) return;

    const name = `Install: ${node.folder.path.split('/').pop()}`;
    // Two folders can have the same name.
    const open = window.terminals.find(t => t.name === name && t.exitStatus == null && isIn(t, node.folder));
    if (open != null) {
      open.show();
      return;
    }

    const terminal = window.createTerminal({ name, cwd: node.folder });
    terminal.show();
    terminal.sendText(node.installCommand, false);
  }
}

function isIn(terminal: Terminal, folder: Uri): boolean {
  const { cwd } = terminal.creationOptions as TerminalOptions;
  return typeof cwd === 'string' ? cwd === folder.fsPath : cwd?.toString() === folder.toString();
}
