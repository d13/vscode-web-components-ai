import { window, workspace } from 'vscode';
import { manifestGuideUrl } from '../constants';
import type { Container } from '../container';
import { executeCoreCommand } from '../system/command';
import { command } from '../system/decorators/command';
import { Logger } from '../system/logger';
import { openUrl } from '../system/uris';
import { CommandBase } from './base';

/** Looks for the project's component libraries again, and says what it found. */
@command()
export class LocateManifestsCommand extends CommandBase {
  constructor(container: Container) {
    super(container, 'wcai.manifests.locate');
  }

  async execute() {
    const { componentsView } = this.container;
    try {
      await window.withProgress({ location: { viewId: 'wcai.views.cemList' } }, () => componentsView.forceRefresh());
    } catch (error) {
      Logger.error(error, 'Failed to locate manifests');
      const message = error instanceof Error ? error.message : String(error);
      void window.showErrorMessage(`Couldn't look for components: ${message}`);
      return;
    }

    const { libraries, components } = componentsView.totals;
    if (components === 0) {
      void showNoComponents(this.container);
      return;
    }
    const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
    void window.showInformationMessage(
      `Found ${count(components, 'web component', 'web components')} in ${count(libraries, 'library', 'libraries')}.`,
    );
  }
}

/** Says why there are no components to show, and what to do about it. */
export async function showNoComponents(container: Container): Promise<void> {
  if (!workspace.workspaceFolders?.length) {
    const open = { title: 'Open Folder' };
    const choice = await window.showInformationMessage('Open a project folder to see its web components.', open);
    if (choice === open) void executeCoreCommand('workbench.action.files.openFolder');
    return;
  }

  const [unreadable] = container.componentsView.unreadable;
  if (unreadable != null) {
    const open = { title: 'Open File' };
    const file = workspace.asRelativePath(unreadable.manifest);
    const choice = await window.showWarningMessage(
      `No web components found, because ${file} can't be read: ${unreadable.error}`,
      open,
    );
    if (choice === open) void executeCoreCommand('vscode.open', unreadable.manifest);
    return;
  }

  if (container.locator.getUninstalledDependencyFolders().length > 0) {
    void window.showInformationMessage("Install the project's dependencies to see their components.");
    return;
  }

  const learn = { title: 'Learn How to Add Them' };
  const choice = await window.showInformationMessage('No web components found in this project.', learn);
  if (choice === learn) void openUrl(manifestGuideUrl);
}
