import { workspace } from 'vscode';
import { portableExcludes } from '@wc-ai/core';
import { configuration } from '../system/configuration';

/**
 * The entries of `wcai.manifests.exclude` in effect. Workspace settings are shared between
 * machines, so their entries are made portable; an entry in user settings applies only to the
 * path it names.
 */
export function getExcludes(): string[] {
  return toEffectiveExcludes(configuration.get('manifests.exclude'));
}

/** `entries` of `wcai.manifests.exclude` as they apply to the open workspace. */
export function toEffectiveExcludes(entries: string[]): string[] {
  if (configuration.inspect('manifests.exclude')?.workspaceValue === undefined) return entries;

  return portableExcludes(
    entries,
    (workspace.workspaceFolders ?? []).map(f => f.uri.toString()),
  );
}
