import { window } from 'vscode';
import type { ExcludeScope } from '../cem/excludes';
import { excludeLibrary, includeLibrary } from '../cem/excludes';
import type { Container } from '../container';
import { executeCoreCommand } from '../system/command';
import { command } from '../system/decorators/command';
import { Logger } from '../system/logger';
import { LibraryNode } from '../views/nodes/libraryNode';
import { CommandBase } from './base';

@command()
export class RefreshManifestTreeCommand extends CommandBase {
  constructor(container: Container) {
    super(container, 'wcai.views.cemList.refresh');
  }

  async execute() {
    const treeProvider = this.container.componentsView;
    if (treeProvider) {
      await treeProvider.forceRefresh();
    }
  }
}

@command()
export class IncludeManifestCommand extends CommandBase {
  constructor(container: Container) {
    super(container, 'wcai.views.cemList.include');
  }

  async execute(item: LibraryNode) {
    if (!(item instanceof LibraryNode)) return;

    const { discovery } = this.container.locator;
    if (discovery == null) return;

    await withRetry(
      'include',
      () => includeLibrary(discovery, item.library.coreUri),
      () => this.execute(item),
    );
  }
}

/** Excludes a library for the whole project, in its `.vscode/settings.json`. */
@command()
export class ExcludeManifestCommand extends CommandBase {
  constructor(container: Container) {
    super(container, 'wcai.views.cemList.exclude');
  }

  execute(item: LibraryNode): Promise<void> {
    return exclude(this.container, item, 'project', () => this.execute(item));
  }
}

/** Excludes a library only for this user, in user settings, which agents outside VS Code don't read. */
@command()
export class ExcludeManifestForMeCommand extends CommandBase {
  constructor(container: Container) {
    super(container, 'wcai.views.cemList.excludeForMe');
  }

  execute(item: LibraryNode): Promise<void> {
    return exclude(this.container, item, 'user', () => this.execute(item));
  }
}

async function exclude(
  container: Container,
  item: LibraryNode,
  scope: ExcludeScope,
  retry: () => unknown,
): Promise<void> {
  if (!(item instanceof LibraryNode)) return;

  const { discovery } = container.locator;
  if (discovery == null) return;

  await withRetry('exclude', () => excludeLibrary(discovery, item.library.coreUri, scope), retry);
}

async function withRetry(action: 'include' | 'exclude', run: () => Promise<void>, retry: () => unknown) {
  try {
    await run();
  } catch (error) {
    Logger.error(error, `${action} library`);
    const message = error instanceof Error ? error.message : String(error);
    const again = { title: 'Retry' };
    const openSettings = { title: 'Open Settings' };
    const cancel = { title: 'Cancel', isCloseAffordance: true };
    const choice = await window.showErrorMessage(
      `Couldn't ${action} the library: ${message}`,
      again,
      openSettings,
      cancel,
    );
    if (choice === again) void retry();
    else if (choice === openSettings)
      void executeCoreCommand('workbench.action.openSettings', 'wcai.manifests.exclude');
  }
}
