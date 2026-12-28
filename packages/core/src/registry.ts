import type { Host } from './host.js';

export const registryUrl = 'https://cdn.jsdelivr.net/npm/';
const requestTimeoutMs = 10_000;

/** Versions, ranges and tags. Protocols (workspace:, file:, npm:), paths and git URLs can't be fetched. */
const fetchableVersion = /^[^:/@#]+$/;

/**
 * The package.json URL for `name` at `version` on the registry CDN, or `undefined` when the
 * version specifier points somewhere the registry can't reach.
 */
export function registryPackageJson(name: string, version: string): string | undefined {
  const spec = version.trim();
  if (!fetchableVersion.test(spec)) return undefined;
  return `${registryUrl}${name}@${encodeURIComponent(spec)}/package.json`;
}

/**
 * Wraps `host` so `https:` URIs are read from the network. Packages on the registry never change
 * at a version, so every response is cached for the life of the host and reported as unmodified.
 */
export function withRegistry(host: Host): Host {
  const texts = new Map<string, Promise<string | undefined>>();
  const heads = new Map<string, Promise<boolean>>();
  const isRemote = (uri: string) => uri.startsWith('https:');

  const readRemote = (uri: string) => {
    let text = texts.get(uri);
    if (text == null) {
      text = request(uri, 'GET').then(response => (response?.ok ? response.text() : undefined));
      texts.set(uri, text);
    }
    return text;
  };

  return {
    findFiles: (folder, fileName) => (isRemote(folder) ? Promise.resolve([]) : host.findFiles(folder, fileName)),
    readDirectory: uri => (isRemote(uri) ? Promise.resolve(undefined) : host.readDirectory(uri)),
    readText: uri => (isRemote(uri) ? readRemote(uri) : host.readText(uri)),
    async stat(uri) {
      if (!isRemote(uri)) return host.stat(uri);

      if (texts.has(uri)) return (await texts.get(uri)) != null ? { mtime: 0 } : undefined;
      let exists = heads.get(uri);
      if (exists == null) {
        exists = request(uri, 'HEAD').then(response => response?.ok ?? false);
        heads.set(uri, exists);
      }
      return (await exists) ? { mtime: 0 } : undefined;
    },
  };
}

async function request(uri: string, method: 'GET' | 'HEAD'): Promise<Response | undefined> {
  try {
    return await fetch(uri, { method, signal: AbortSignal.timeout(requestTimeoutMs) });
  } catch {
    return undefined;
  }
}
