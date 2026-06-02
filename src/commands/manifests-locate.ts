import { ProgressLocation, window } from 'vscode';
import type { ManifestLocateOptions } from '../cem/locator';
import type { Container } from '../container';
import { command } from '../system/decorators/command';
import { Logger } from '../system/logger';
import { CommandBase } from './base';

@command()
export class LocateManifestsCommand extends CommandBase {
  constructor(container: Container) {
    super(container, 'wcai.manifests.locate');
  }

  async execute(options?: ManifestLocateOptions) {
    // Silent runs (e.g. tree view refresh) skip progress UI; the tree's own
    // loading state already provides feedback.
    if (options?.silent) {
      try {
        await this.container.locator.locate(options);
      } catch (error) {
        Logger.error(error, 'Failed to locate manifests');
      }
      return;
    }

    await window.withProgress(
      {
        location: ProgressLocation.Window,
        title: 'Locating manifests…',
      },
      async () => {
        try {
          const manifests = await this.container.locator.locate(options);
          Logger.log(`Located ${manifests.length} manifest file(s)`);
        } catch (error) {
          Logger.error(error, 'Failed to locate manifests');
        }
      },
    );
  }
}
