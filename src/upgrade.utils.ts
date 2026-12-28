import { compare, fromString } from './system/version';

/** The version that replaced 1.2.1's HTTP MCP server with a stdio one. */
const httpServerRemovedIn = '1.3.0';
/** What a machine is taken to have run when it only has 1.x's leftovers. No version before 1.3.0 recorded itself. */
const lastUnrecordedVersion = '1.2.1';

/** The versions earlier runs stored. Pre-releases have keys of their own. */
export interface StoredVersions {
  version?: string;
  preVersion?: string;
  syncedVersion?: string;
  syncedPreVersion?: string;
}

/** What 1.2.1 left behind. */
export interface OldInstall {
  /** Its flag for having started its server, which is stored on each machine. */
  serverRan: boolean;
  /** Its `wcai.mcp.port` or `wcai.mcp.host` settings, which Settings Sync can bring from another machine. */
  hasSettings: boolean;
}

export interface Upgrade {
  /** The newest version run before, on this machine or a synced one. Undefined for a new install. */
  previousVersion: string | undefined;
  /** This machine ran a version whose MCP server is gone, so its agents' configs may still point at it. */
  cleanUp: boolean;
  /** This is the first run of a new major version on any synced machine. */
  whatsNew: boolean;
}

export function getUpgrade(current: string, stored: StoredVersions, old: OldInstall): Upgrade {
  const synced = newest(stored.syncedVersion, stored.syncedPreVersion);
  // With a synced version, the settings could have come from another machine, so they say nothing about this one.
  const ranOldVersion = old.serverRan || (old.hasSettings && synced == null);
  const local = newest(stored.version, stored.preVersion) ?? (ranOldVersion ? lastUnrecordedVersion : undefined);
  const previousVersion = newest(local, synced);

  return {
    previousVersion,
    cleanUp: local != null && compare(local, httpServerRemovedIn) < 0 && compare(current, httpServerRemovedIn) >= 0,
    whatsNew: previousVersion != null && fromString(current).major > fromString(previousVersion).major,
  };
}

export interface PendingMessages {
  cleanUp: boolean;
  whatsNew: boolean;
}

/**
 * The message to show now. The clean-up waits until there's something to clean up, which may be in
 * a project that isn't open yet: 1.2.1 left nothing to say whether its server was ever added anywhere.
 */
export function nextMessage(pending: PendingMessages, hasOldServers: boolean): keyof PendingMessages | undefined {
  if (pending.cleanUp && hasOldServers) return 'cleanUp';
  return pending.whatsNew ? 'whatsNew' : undefined;
}

function newest(a: string | undefined, b: string | undefined): string | undefined {
  if (a == null || b == null) return a ?? b;
  return compare(a, b) >= 0 ? a : b;
}
