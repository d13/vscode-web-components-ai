import type { Host } from './host.js';

export const registryUrl = 'https://cdn.jsdelivr.net/npm/';

interface RegistryOptions {
  /** How long to wait for an answer. */
  timeoutMs?: number;
  /** How long to leave the registry alone after it can't be reached. */
  retryAfterMs?: number;
}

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
 * Wraps `host` so files on the registry CDN are read from the network. Packages on the registry
 * never change at a version, so what it answers is cached for the life of the host and reported as
 * unmodified. An HTTP error isn't, so the next read tries again. After a timeout or a network
 * error, reads find nothing for a while, so an unreachable registry doesn't hold up each one.
 */
export function withRegistry(host: Host, { timeoutMs = 10_000, retryAfterMs = 60_000 }: RegistryOptions = {}): Host {
  const texts = new Map<string, Promise<string | undefined>>();
  const heads = new Map<string, Promise<true | undefined>>();
  const isRemote = (uri: string) => uri.startsWith(registryUrl);
  let retryAt = 0;

  /** What `read` makes of the response, or `undefined` when the file doesn't exist or can't be had. */
  function request<T>(
    cache: Map<string, Promise<T | undefined>>,
    uri: string,
    method: 'GET' | 'HEAD',
    read: (response: Response) => Promise<T>,
  ): Promise<T | undefined> {
    const cached = cache.get(uri);
    if (cached != null) return cached;
    if (performance.now() < retryAt) return Promise.resolve(undefined);

    const send = async (): Promise<T | undefined> => {
      try {
        const response = await fetch(uri, { method, signal: AbortSignal.timeout(timeoutMs) });
        if (response.ok) return await read(response);
        if (response.status !== 404) cache.delete(uri);
      } catch {
        cache.delete(uri);
        retryAt = performance.now() + retryAfterMs;
      }
      return undefined;
    };
    const answer = send();
    cache.set(uri, answer);
    return answer;
  }

  return {
    findFiles: (folder, fileName) => (isRemote(folder) ? Promise.resolve([]) : host.findFiles(folder, fileName)),
    readDirectory: uri => (isRemote(uri) ? Promise.resolve(undefined) : host.readDirectory(uri)),
    readText: uri => (isRemote(uri) ? request(texts, uri, 'GET', response => response.text()) : host.readText(uri)),
    async stat(uri) {
      if (!isRemote(uri)) return host.stat(uri);

      const found = await (texts.get(uri) ?? request(heads, uri, 'HEAD', () => Promise.resolve(true)));
      return found != null ? { mtime: 0 } : undefined;
    },
    canContainProject: async folder => (await host.canContainProject?.(folder)) ?? false,
  };
}
