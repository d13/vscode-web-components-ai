import { Uri, window } from 'vscode';
import type { Container } from './container';
import { hasOldServerSettings } from './mcp/legacy';
import { executeCommand, executeCoreCommand } from './system/command';
import { Logger } from './system/logger';
import { compare } from './system/version';
import { getUpgrade } from './upgrade.utils';

type PendingMessage = 'pending:cleanUp' | 'pending:whatsNew';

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
    // Kept until it's shown, in case the window closes before it has focus.
    if (cleanUp) await storage.store('pending:cleanUp', true);
    else if (whatsNew) await storage.store('pending:whatsNew', true);

    await storage.store(prerelease ? 'preVersion' : 'version', version);
    const syncedKey = prerelease ? 'synced:preVersion' : 'synced:version';
    const synced = storage.get(syncedKey);
    if (synced == null || compare(version, synced) > 0) await storage.store(syncedKey, version);
  } catch (error) {
    Logger.error(error, 'Unable to store the version');
  }

  showWhenFocused(container, 'pending:cleanUp', showCleanUpMessage);
  showWhenFocused(container, 'pending:whatsNew', showWhatsNewMessage);
}

/** Shows a pending message in the first window that has focus. */
function showWhenFocused(
  { context, storage }: Container,
  key: PendingMessage,
  show: (context: Container['context']) => Promise<void>,
): void {
  if (storage.get(key) !== true) return;

  const showOnce = () => {
    // Another window may have shown it since.
    if (storage.get(key) !== true) return;
    void storage.delete(key);
    void show(context);
  };

  if (window.state.focused) {
    showOnce();
    return;
  }

  const disposable = window.onDidChangeWindowState(e => {
    if (!e.focused) return;
    disposable.dispose();
    showOnce();
  });
  context.subscriptions.push(disposable);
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
  else if (choice === whatsNew) showWhatsNew(context);
}

async function showWhatsNewMessage(context: Container['context']): Promise<void> {
  const whatsNew = { title: "What's New" };
  const choice = await window.showInformationMessage(
    `Web Component AI Tools was updated to ${context.extension.packageJSON.version}.`,
    whatsNew,
  );
  if (choice === whatsNew) showWhatsNew(context);
}

function showWhatsNew(context: Container['context']): void {
  void executeCoreCommand('markdown.showPreview', Uri.joinPath(context.extensionUri, 'CHANGELOG.md'));
}
