import type { Component } from '@wc-toolkit/cem-utilities';
import type { Declaration, Package } from 'custom-elements-manifest';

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
  inheritedFrom?: { name?: string };
};
type ClassLike = { superclass?: ClassReference; mixins?: ClassReference[] } & Record<string, unknown>;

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
          e => isPublic(e) && !names.has(e.name ?? '') && !(e.fieldName && takenFields.has(e.fieldName)),
        );
        lists.set(list, [...(lists.get(list) ?? []), ...added]);
      }
      // A private member still hides a farther parent's.
      for (const e of entries) {
        names.add(e.name ?? '');
        if (e.fieldName) takenFields.add(e.fieldName);
      }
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
  if (path) {
    const wanted = withoutExtension(path);
    const paths = manifest.modules.map(m => withoutExtension(m.path ?? ''));
    let matches = manifest.modules.filter((_, i) => paths[i] === wanted);
    if (matches.length === 0) {
      matches = manifest.modules.filter(
        (_, i) => paths[i] && (wanted.endsWith(`/${paths[i]}`) || paths[i].endsWith(`/${wanted}`)),
      );
    }
    if (matches.length === 1) {
      const declarations = (matches[0].declarations ?? []).filter(d => d !== self);
      const defaultName = matches[0].exports?.find(e => e.kind === 'js' && e.name === 'default')?.declaration.name;
      const found = declarations.find(d => d.name === name) ?? declarations.find(d => d.name === defaultName);
      if (found != null) return found;
    }
  }

  const named = manifest.modules.flatMap(m => (m.declarations ?? []).filter(d => d.name === name && d !== self));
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
  if (packageName == null) return { path: reference.module ?? specifier.slice(specifier.indexOf('/') + 1) };
  return { packageName, path: reference.module ?? subpath };
}

function entriesOf(declaration: ClassLike, list: string): Entry[] {
  const entries = declaration[list];
  return Array.isArray(entries) ? (entries as Entry[]) : [];
}

/** Names in brackets are symbols, which only the library's own code can use. */
function isPublic({ name, privacy }: Entry): boolean {
  return privacy !== 'private' && privacy !== 'protected' && !/^[#[]/.test(name ?? '');
}

function withoutExtension(path: string): string {
  return path.replace(/^[./]+/, '').replace(/(\.d)?\.[cm]?[jt]sx?$/, '');
}
