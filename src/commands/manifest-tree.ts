import { window } from 'vscode';
import { findExcluded } from '@wc-ai/core';
import { toEffectiveExcludes } from '../cem/excludes';
import type { Container } from '../container';
import { executeCoreCommand } from '../system/command';
import { configuration } from '../system/configuration';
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
    if (!item || !(item instanceof LibraryNode)) {
      return;
    }

    try {
      const excludeConfig = configuration.get('manifests.exclude');
      const { discovery } = this.container.locator;
      if (discovery == null) return;

      const updatedConfig = excludeConfig.filter(
        entry => !findExcluded(discovery, toEffectiveExcludes([entry])).has(item.library.coreUri),
      );
      if (updatedConfig.length === excludeConfig.length) return;

      await configuration.updateEffective('manifests.exclude', updatedConfig);
    } catch (error) {
      Logger.error(error, 'IncludeManifestCommand');
      const message = error instanceof Error ? error.message : String(error);
      const retry = { title: 'Retry' };
      const openSettings = { title: 'Open Settings' };
      const cancel = { title: 'Cancel', isCloseAffordance: true };
      const choice = await window.showErrorMessage(
        `Couldn't include the library: ${message}`,
        retry,
        openSettings,
        cancel,
      );
      if (choice === retry) {
        void this.execute(item);
      } else if (choice === openSettings) {
        void executeCoreCommand('workbench.action.openSettings', 'wcai.manifests.exclude');
      }
    }
  }
}

@command()
export class ExcludeManifestCommand extends CommandBase {
  constructor(container: Container) {
    super(container, 'wcai.views.cemList.exclude');
  }

  async execute(item: LibraryNode) {
    if (!item || !(item instanceof LibraryNode)) {
      return;
    }

    try {
      const excludeConfig = configuration.get('manifests.exclude');
      const uriString = item.uri.toString();

      if (excludeConfig.includes(uriString)) return;

      const updatedConfig = [...excludeConfig, uriString];
      await configuration.updateEffective('manifests.exclude', updatedConfig);
    } catch (error) {
      Logger.error(error, 'ExcludeManifestCommand');
      const message = error instanceof Error ? error.message : String(error);
      const retry = { title: 'Retry' };
      const openSettings = { title: 'Open Settings' };
      const cancel = { title: 'Cancel', isCloseAffordance: true };
      const choice = await window.showErrorMessage(
        `Couldn't exclude the library: ${message}`,
        retry,
        openSettings,
        cancel,
      );
      if (choice === retry) {
        void this.execute(item);
      } else if (choice === openSettings) {
        void executeCoreCommand('workbench.action.openSettings', 'wcai.manifests.exclude');
      }
    }
  }
}
