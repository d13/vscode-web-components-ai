import type { Component } from '@wc-toolkit/cem-utilities';
import type { Declaration, Module, Package } from 'custom-elements-manifest';

/** A superclass or mixin as a manifest names it. */
export interface ClassReference {
  name?: string;
  /** The package it's imported from, which analyzers write as the whole import path. */
  package?: string;
  module?: string;
}

/** A parent class or mixin, with whatever `findParent` needs to find its own parents. */
export interface Parent<Location> {
  declaration: Declaration;
  location: Location;
}

type Entry = {
  /** The default slot may have none. */
  name?: string;
  /** The property an attribute sets. */
  fieldName?: string;
  privacy?: string;
  static?: boolean;
  kind?: string;
  parameters?: { name?: string }[];
  inheritedFrom?: { name?: string };
};
type ClassLike = {
  superclass?: ClassReference;
  mixins?: ClassReference[];
  /** Where wc-toolkit's manifest generator records what a class leaves out of what it inherits. */
  omitInherited?: Record<string, unknown>;
} & Record<string, unknown>;

/** The lists a class passes on, each with where wc-toolkit's analyzer plugin records what to leave out of it. */
const inheritedLists: Record<string, string[]> = {
  attributes: ['omit'],
  members: ['omit', 'omitMethods'],
  events: ['omitEvents'],
  slots: ['omitSlots'],
  cssProperties: ['omitCssProps'],
  cssParts: ['omitCssParts'],
  cssStates: ['omitCssStates'],
};

/** Classes a library's components are built on, which have nothing for a page to use. */
const frameworkBase = /^(HTML\w*Element|LitElement|ReactiveElement|FASTElement|UI5Element|SpectrumElement)$/;

/** Methods the browser or Lit calls, not the page. */
const lifecycleMethod =
  /^((connected|disconnected|connectedMove|adopted|attributeChanged|form(Associated|Disabled|Reset|StateRestore))Callback|constructor|createRenderRoot|render|shouldUpdate|willUpdate|updated|firstUpdated|performUpdate|scheduleUpdate|getUpdateComplete)$/;

/**
 * The component with the public API of its superclasses and mixins added, nearest first, where it
 * has nothing of the same name. When a class already lists what it inherits, as analyzers do for
 * parents in the same manifest, those parents add nothing. `missing` is the first superclass
 * `findParent` couldn't find.
 */
export async function withInherited<Location>(
  component: Component,
  location: Location,
  findParent: (reference: ClassReference, from: Parent<Location>) => Promise<Parent<Location> | undefined>,
): Promise<{ component: Component; missing?: { reference: ClassReference; from: Location } }> {
  const lists = new Map<string, Entry[]>();
  const taken = new Map(Object.keys(inheritedLists).map(list => [list, new Set<string>()]));
  const takenFields = new Set<string>();
  const alreadyListed = new Set<string | undefined>();
  const visited = new Set<Declaration>();
  let missing: { reference: ClassReference; from: Location } | undefined;

  const add = (declaration: ClassLike, isComponent: boolean) => {
    for (const [list, omitLists] of Object.entries(inheritedLists)) {
      const names = taken.get(list) ?? new Set();
      for (const omitted of omitLists.flatMap(omit => entriesOf(declaration, omit))) names.add(omitted.name ?? '');

      const entries = entriesOf(declaration, list).filter(e => !e.static);
      if (!isComponent) {
        const added = entries.filter(
          e => isUsable(e) && !names.has(e.name ?? '') && !(e.fieldName && takenFields.has(e.fieldName)),
        );
        lists.set(list, [...(lists.get(list) ?? []), ...added]);
      }
      // A private member still hides a farther parent's.
      for (const e of entries) {
        names.add(e.name ?? '');
        if (e.fieldName) takenFields.add(e.fieldName);
      }
      const omitted = declaration.omitInherited?.[list];
      if (Array.isArray(omitted)) for (const name of omitted) if (typeof name === 'string') names.add(name);
    }
  };

  const visit = async (from: Parent<Location>, listsManifest: boolean): Promise<void> => {
    visited.add(from.declaration);
    const declaration = from.declaration as unknown as ClassLike;
    const inherited = Object.keys(inheritedLists)
      .flatMap(list => entriesOf(declaration, list))
      .filter(e => e.inheritedFrom != null);
    for (const e of inherited) alreadyListed.add(e.inheritedFrom?.name);
    const isFlattened = listsManifest || inherited.length > 0;

    const references = [...(declaration.mixins ?? []), ...(declaration.superclass ? [declaration.superclass] : [])];
    for (const reference of references) {
      if (reference.name == null || frameworkBase.test(reference.name)) continue;

      const parent = await findParent(reference, from);
      const isListed = alreadyListed.has(reference.name);
      if (parent == null) {
        if (reference === declaration.superclass && !isListed) missing ??= { reference, from: from.location };
        continue;
      }
      if (visited.has(parent.declaration)) continue;

      const isSameManifest = parent.location === from.location;
      // The entries name this parent, not one of the same name that it may extend from another package.
      if (isSameManifest) alreadyListed.delete(reference.name);
      if (!isListed && !(isSameManifest && isFlattened)) add(parent.declaration as unknown as ClassLike, false);
      await visit(parent, isSameManifest && isFlattened);
    }
  };

  add(component, true);
  await visit({ declaration: component as unknown as Declaration, location }, false);

  const result = { ...component } as unknown as ClassLike;
  for (const [list, entries] of lists) {
    if (entries.length > 0) result[list] = [...entriesOf(result, list), ...entries];
  }
  return { component: result as unknown as Component, missing };
}

/**
 * The class or mixin a reference names, other than `self`. The module decides when it's known,
 * because a default import has whatever name the importing file gave it. Otherwise the name does,
 * when only one class has it.
 */
export function findDeclaration(
  manifest: Package,
  name: string,
  path: string | undefined,
  self: Declaration,
): Declaration | undefined {
  const classesIn = (module: Module) =>
    (module.declarations ?? []).filter(d => (d.kind === 'class' || d.kind === 'mixin') && d !== self);

  if (path) {
    const wanted = withoutExtension(path);
    const module =
      manifest.modules.find(m => withoutExtension(m.path ?? '') === wanted) ??
      manifest.modules.find(m => withoutBuildFolder(m.path ?? '') === withoutBuildFolder(path));
    if (module != null) {
      const classes = classesIn(module);
      const defaultName = module.exports?.find(e => e.kind === 'js' && e.name === 'default')?.declaration.name;
      const found = classes.find(d => d.name === name) ?? classes.find(d => d.name === defaultName);
      if (found != null) return found;
    }
  }

  const named = manifest.modules.flatMap(classesIn).filter(d => d.name === name);
  return named.length === 1 ? named[0] : undefined;
}

/**
 * The package a reference names and the path in it. A path alias such as `@/base.js` isn't a
 * package, so it gives only the path.
 */
export function parseReference(reference: ClassReference): { packageName?: string; path?: string } {
  const specifier = reference.package;
  if (specifier == null) return { path: reference.module };

  const [, packageName, subpath] = /^((?:@[\w.-]+\/)?[\w-][\w.-]*)(?:\/(.+))?$/.exec(specifier) ?? [];
  if (packageName == null) return { path: specifier.slice(specifier.indexOf('/') + 1) };
  return { packageName, path: reference.module ?? subpath };
}

function entriesOf(declaration: ClassLike, list: string): Entry[] {
  const entries = declaration[list];
  return Array.isArray(entries) ? (entries as (Entry | null)[]).filter(e => e != null && typeof e === 'object') : [];
}

/** Whether a page can use it. Names in brackets are symbols, which only the library's own code has. */
function isUsable({ name = '', privacy, kind, parameters }: Entry): boolean {
  if (privacy === 'private' || privacy === 'protected' || /^[#[]/.test(name)) return false;
  if (kind !== 'method') return true;
  // Lit's `update` takes the changed properties. A component can have another for the page to call.
  return !lifecycleMethod.test(name) && !(name === 'update' && /chang/i.test(parameters?.[0]?.name ?? ''));
}

/** A manifest and an import can name the source and the built file of the same module. */
function withoutBuildFolder(path: string): string {
  return withoutExtension(path).replace(/^((src|dist|cdn|dist-cdn)\/)+/, '');
}

function withoutExtension(path: string): string {
  return path.replace(/^[./]+/, '').replace(/(\.d)?\.[cm]?[jt]sx?$/, '');
}
