const exportConditions = ['import', 'browser', 'module', 'default'];

/**
 * Paths to try for a manifest's module path, in order. Published manifests often name the
 * source file or leave out the folder the build writes to, so the built file is somewhere else.
 */
export function modulePathCandidates(modulePath: string): string[] {
  const path = modulePath.replace(/^(\.\/|\/)+/, '');
  const withoutSrc = path.replace(/^src\//, '');
  const paths = [path, `dist/${path}`, `cdn/${path}`, `dist/${withoutSrc}`, withoutSrc];
  const candidates = paths.flatMap(p => [p, p.replace(/\.tsx?$/, '.js')]);
  return [...new Set(candidates)];
}

/** The same paths with TypeScript sources last, since a package that ships both means the built file to be loaded. */
export function builtFirst(paths: readonly string[]): string[] {
  const isSource = (path: string) => /\.tsx?$/.test(path);
  return [...paths.filter(p => !isSource(p)), ...paths.filter(isSource)];
}

/**
 * The subpath a package exports `file` as (`.` or `./…`), following the package's `exports`
 * field. Returns `null` when `exports` hides the file, and the file itself when the package has
 * no `exports`, since every file is then importable.
 */
export function exportedSubpath(exports: unknown, file: string): string | null {
  const target = `./${file}`;
  if (exports == null) return target;

  const map = toSubpathMap(exports);
  for (const [subpath, value] of Object.entries(map)) {
    const resolved = resolveTarget(value);
    if (resolved == null) continue;

    if (!subpath.includes('*')) {
      if (resolved === target) return subpath;
      continue;
    }

    const [targetPrefix, targetSuffix] = splitPattern(resolved);
    if (targetPrefix == null) continue;
    if (!target.startsWith(targetPrefix) || !target.endsWith(targetSuffix)) continue;

    const match = target.slice(targetPrefix.length, target.length - targetSuffix.length);
    if (match.length === 0) continue;
    const exported = subpath.replace('*', match);
    if (!isBlocked(map, exported)) return exported;
  }
  return null;
}

function toSubpathMap(exports: unknown): Record<string, unknown> {
  if (typeof exports === 'string' || Array.isArray(exports)) return { '.': exports };
  if (typeof exports !== 'object' || exports == null) return {};

  const keys = Object.keys(exports);
  return keys.some(k => k.startsWith('.')) ? (exports as Record<string, unknown>) : { '.': exports };
}

function resolveTarget(value: unknown): string | undefined {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) {
    for (const item of value) {
      const resolved = resolveTarget(item);
      if (resolved != null) return resolved;
    }
    return undefined;
  }
  if (typeof value === 'object' && value != null) {
    const conditions = value as Record<string, unknown>;
    for (const condition of exportConditions) {
      if (condition in conditions) {
        const resolved = resolveTarget(conditions[condition]);
        if (resolved != null) return resolved;
      }
    }
  }
  return undefined;
}

function splitPattern(pattern: string): [string, string] | [undefined, undefined] {
  const star = pattern.indexOf('*');
  if (star === -1) return [undefined, undefined];
  return [pattern.slice(0, star), pattern.slice(star + 1)];
}

/** Whether a `null` entry in `exports` hides this subpath. */
function isBlocked(map: Record<string, unknown>, subpath: string): boolean {
  for (const [key, value] of Object.entries(map)) {
    if (value !== null) continue;
    if (key === subpath) return true;

    const [prefix, suffix] = splitPattern(key);
    if (prefix != null && subpath.startsWith(prefix) && subpath.endsWith(suffix)) return true;
  }
  return false;
}
