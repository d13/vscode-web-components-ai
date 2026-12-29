import type { Package } from 'custom-elements-manifest';

type JsonObject = Record<string, unknown>;

/** Lists whose entries are no use without a name. The default slot has none. */
const namedLists = ['attributes', 'members', 'events', 'cssProperties', 'cssParts', 'cssStates'];

/**
 * The manifest without the parts that don't follow the schema, which analyzers and hand edits
 * leave in published ones: missing or `null` entries, and events with no name.
 */
export function normalizeManifest(manifest: unknown): Package {
  const { modules, ...rest } = isObject(manifest) ? manifest : {};
  return {
    ...rest,
    modules: objects(modules).map(module => ({
      ...withText(module, ['path']),
      declarations: objects(module.declarations).flatMap(normalizeDeclaration),
      exports: objects(module.exports).filter(e => isObject(e.declaration)),
    })),
  } as unknown as Package;
}

function normalizeDeclaration(declaration: JsonObject): JsonObject[] {
  const result = withText(declaration, ['name', 'tagName', 'description', 'summary']);
  result.name ??= result.tagName;
  if (result.name == null) return [];

  for (const list of namedLists) {
    if (list in result) result[list] = objects(result[list]).filter(e => typeof e.name === 'string' && e.name !== '');
  }
  if ('slots' in result) {
    result.slots = objects(result.slots).map(s => (typeof s.name === 'number' ? { ...s, name: String(s.name) } : s));
  }
  if (Array.isArray(result.members)) {
    result.members = (result.members as JsonObject[]).map(m =>
      'parameters' in m ? { ...m, parameters: objects(m.parameters) } : m,
    );
  }
  if ('superclass' in result) result.superclass = objects([result.superclass]).map(normalizeReference)[0];
  if ('mixins' in result) result.mixins = objects(result.mixins).map(normalizeReference);
  return [result];
}

function normalizeReference(reference: JsonObject): JsonObject {
  return withText(reference, ['name', 'package', 'module']);
}

/** A copy without the given properties that aren't text. */
function withText(object: JsonObject, keys: string[]): JsonObject {
  const result = { ...object };
  for (const key of keys) {
    if (typeof result[key] !== 'string') delete result[key];
  }
  return result;
}

function objects(value: unknown): JsonObject[] {
  return Array.isArray(value) ? value.filter(isObject) : [];
}

function isObject(value: unknown): value is JsonObject {
  return value != null && typeof value === 'object' && !Array.isArray(value);
}
