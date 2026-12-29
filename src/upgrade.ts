import { Uri, window } from 'vscode';
import type { Container } from './container';
import { hasOldServers, hasOldServerSettings, rememberOldServer } from './mcp/legacy';
import { executeCommand, executeCoreCommand } from './system/command';
import { Logger } from './system/logger';
import { exists } from './system/uris';
import { compare } from './system/version';
import { getUpgrade, nextMessage } from './upgrade.utils';

/** Records the version that ran, and says once what an upgrade from an older one needs. */
export async function trackVersion(container: Container): Promise<void> {
  const { context, prerelease, storage, version } = container;
  context.globalState.setKeysForSync(['wcai:synced:version', 'wcai:synced:preVersion']);

  const { previousVersion, cleanUp, whatsNew } = getUpgrade(
    version,
    {
      version: storage.get('version'),
      preVersion: storage.get('preVersion'),
      syncedVersion: storage.get('synced:version'),
      syncedPreVersion: storage.get('synced:preVersion'),
    },
    { serverRan: storage.get('firstMcpStartRan') === true, hasSettings: hasOldServerSettings() },
  );
  if (previousVersion !== version) {
    Logger.log(previousVersion == null ? 'First run' : `Previously ran v${previousVersion}`);
  }

  try {
    // Kept until they're shown: the window may close before it has focus, or have nothing to clean up.
    if (cleanUp) await storage.store('pending:cleanUp', true);
    if (whatsNew) await storage.store('pending:whatsNew', true);

    await storage.store(prerelease ? 'preVersion' : 'version', version);
    const syncedKey = prerelease ? 'synced:preVersion' : 'synced:version';
    const synced = storage.get(syncedKey);
    if (synced == null || compare(version, synced) > 0) await storage.store(syncedKey, version);

    await rememberOldServer(container);
  } catch (error) {
    Logger.error(error, 'Unable to store the version');
  }

  await showPendingMessage(container);
}

/** Shows a pending message in the first window that has focus. */
async function showPendingMessage(container: Container): Promise<void> {
  const { context, storage } = container;
  const pending = () => ({
    cleanUp: storage.get('pending:cleanUp') === true,
    whatsNew: storage.get('pending:whatsNew') === true,
  });
  if (!pending().cleanUp && !pending().whatsNew) return;

  await windowFocus(context);
  const hasOld = pending().cleanUp && (await hasOldServers(container));
  // Read again, because another window may have shown it since.
  const message = nextMessage(pending(), hasOld);
  if (message == null) return;

  void storage.delete('pending:whatsNew');
  if (message === 'whatsNew') return showWhatsNewMessage(context);

  void storage.delete('pending:cleanUp');
  return showCleanUpMessage(context);
}

async function windowFocus(context: Container['context']): Promise<void> {
  if (window.state.focused) return;

  await new Promise<void>(resolve => {
    const disposable = window.onDidChangeWindowState(e => {
      if (!e.focused) return;
      disposable.dispose();
      resolve();
    });
    context.subscriptions.push(disposable);
  });
}

async function showCleanUpMessage(context: Container['context']): Promise<void> {
  const cleanUp = { title: 'Clean Up Old Setup…' };
  const whatsNew = { title: "What's New" };
  const notNow = { title: 'Not Now', isCloseAffordance: true };
  const choice = await window.showInformationMessage(
    'Web Component AI Tools no longer runs the HTTP server that 1.2.1 had you add to your agents, so those entries point at nothing. Clean them up, then set your agents up again.',
    cleanUp,
    whatsNew,
    notNow,
  );

  if (choice === cleanUp) void executeCommand('wcai.mcp.cleanUp');
  else if (choice === whatsNew) await showWhatsNew(context);
}

async function showWhatsNewMessage(context: Container['context']): Promise<void> {
  const whatsNew = { title: "What's New" };
  const choice = await window.showInformationMessage(
    `Web Component AI Tools was updated to ${context.extension.packageJSON.version}.`,
    whatsNew,
  );
  if (choice === whatsNew) await showWhatsNew(context);
}

async function showWhatsNew(context: Container['context']): Promise<void> {
  // vsce gives the file a lower-case name in the package, and case matters on Linux.
  const packaged = Uri.joinPath(context.extensionUri, 'changelog.md');
  const changelog = (await exists(packaged)) ? packaged : Uri.joinPath(context.extensionUri, 'CHANGELOG.md');
  void executeCoreCommand('markdown.showPreview', changelog);
}
