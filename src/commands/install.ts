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
    const open = window.terminals.find(t => t.name === name && t.exitStatus == null);
    if (open != null) {
      open.show();
      return;
    }

    const terminal = window.createTerminal({ name, cwd: node.folder });
    terminal.show();
    terminal.sendText(node.installCommand, false);
  }
}
