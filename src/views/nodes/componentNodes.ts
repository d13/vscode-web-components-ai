import type { Uri } from 'vscode';
import { MarkdownString, Range, ThemeColor, ThemeIcon, TreeItem, TreeItemCollapsibleState } from 'vscode';
import type { ApiEntry, ComponentSection, ComponentSetup, ComponentSummary, Usage } from '@wc-ai/core';
import type { LibraryNode } from './libraryNode';

const sectionLabels: Record<ComponentSection, string> = {
  attributes: 'Attributes',
  properties: 'Properties',
  methods: 'Methods',
  events: 'Events',
  slots: 'Slots',
  cssProperties: 'CSS Properties',
  cssParts: 'CSS Parts',
  cssStates: 'CSS States',
};

export type ComponentChildNode = ImportNode | SectionNode | UsagesNode;

/** A component in a library. Its API, import and usages load when it's expanded. */
export class ComponentNode extends TreeItem {
  children: ComponentChildNode[] | undefined;

  constructor(
    readonly component: ComponentSummary,
    readonly library: LibraryNode,
    readonly documentation: string | undefined,
    hasImport: boolean,
  ) {
    super(component.tagName, TreeItemCollapsibleState.Collapsed);

    this.id = `component:${library.id}:${component.tagName}`;
    this.description = firstSentence(component.description);
    this.iconPath = new ThemeIcon('symbol-class', new ThemeColor('symbolIcon.classForeground'));
    // What the menus' `when` clauses look for.
    this.contextValue = `component${hasImport ? '+import' : ''}${documentation != null ? '+docs' : ''}`;

    const tooltip = new MarkdownString(`**\`<${component.tagName}>\`** · ${component.library}`);
    if (component.description) tooltip.appendMarkdown(`\n\n${component.description}`);
    if (documentation != null) tooltip.appendMarkdown(`\n\n[Documentation](${documentation})`);
    this.tooltip = tooltip;
  }

  get tagName(): string {
    return this.component.tagName;
  }

  /** The manifest it's from, as the core names it, since libraries can share a tag name. */
  get manifest(): string {
    return this.library.library.coreUri;
  }
}

/** The statement that loads the component, or why there isn't one. */
export class ImportNode extends TreeItem {
  constructor(
    readonly component: ComponentNode,
    readonly setup: ComponentSetup,
  ) {
    super('Import', TreeItemCollapsibleState.None);

    this.id = `${component.id}:import`;
    const warnings = setup.warnings.filter(w => !w.includes("project's own components"));
    if (setup.import != null) {
      this.description = shortPath(setup.import.replace(/^import '(.*)';$/, '$1'));
      this.contextValue = 'component-import';
      this.command = { command: 'wcai.components.copyImport', title: 'Copy Import', arguments: [component] };
    } else if (setup.module != null && warnings.length === 0) {
      this.description = shortPath(setup.module);
      this.contextValue = 'component-module';
    } else {
      this.description = 'none found';
      this.iconPath = new ThemeIcon('warning', new ThemeColor('problemsWarningIcon.foreground'));
      this.contextValue = 'component-no-import';
    }

    const tooltip = new MarkdownString();
    if (setup.import != null) tooltip.appendCodeblock(setup.import, 'js');
    else if (setup.module != null) tooltip.appendMarkdown(`Defined in \`${setup.module}\``);
    for (const warning of setup.warnings) tooltip.appendMarkdown(`\n\n${warning}`);
    this.tooltip = tooltip;
    this.accessibilityInformation = {
      label: `Import, ${setup.import ?? (warnings[0] == null ? setup.module : undefined) ?? `none found. ${warnings.join(' ')}`}`,
    };
  }
}

/** One part of the component's API, such as its slots or events. */
export class SectionNode extends TreeItem {
  readonly children: (EntryNode | UndocumentedNode)[];

  constructor(
    component: ComponentNode,
    section: ComponentSection,
    entries: ApiEntry[],
    undocumented: ApiEntry[] = [],
    /** How many attributes are also properties, which Properties leaves out. */
    mirrored = 0,
  ) {
    super(sectionLabels[section], TreeItemCollapsibleState.Collapsed);

    const id = `${component.id}:${section}`;
    this.id = id;
    this.description = entries.length > 0 ? String(entries.length) : `${undocumented.length} undocumented`;
    this.contextValue = 'component-section';
    // VS Code reads the tooltip out instead of the row when there's no label.
    this.accessibilityInformation = { label: `${String(this.label)}, ${this.description}` };
    this.children = entries.map(e => new EntryNode(id, e));
    const unlisted = undocumented.map(e => new EntryNode(id, e));
    if (entries.length === 0) this.children.push(...unlisted);
    else if (unlisted.length > 0) this.children.push(new UndocumentedNode(id, unlisted));

    if (mirrored > 0 && section === 'properties') {
      this.tooltip = `${mirrored} more ${mirrored === 1 ? 'is' : 'are'} the same as an attribute, so they're only listed under Attributes.`;
    } else if (mirrored > 0 && section === 'attributes') {
      this.tooltip = `${mirrored} of these ${mirrored === 1 ? 'is' : 'are'} also a property.`;
    }
  }
}

/** Properties the library says nothing about, which are often its internals. */
export class UndocumentedNode extends TreeItem {
  constructor(
    parentId: string,
    readonly children: EntryNode[],
  ) {
    super('Undocumented', TreeItemCollapsibleState.Collapsed);

    this.id = `${parentId}:undocumented`;
    this.description = String(children.length);
    this.contextValue = 'component-undocumented';
    this.accessibilityInformation = { label: `Undocumented properties, ${children.length}` };
    this.tooltip = 'The library gives no description of these. They may be internal.';
  }
}

/**
 * The properties worth listing beside the attributes, documented ones first. One that only mirrors an
 * attribute is left out, and the attribute gets what only the property said, such as its description.
 * When they differ, both are listed as they are.
 */
export function splitProperties(
  properties: readonly ApiEntry[] = [],
  attributes: readonly ApiEntry[] = [],
): { attributes: ApiEntry[]; documented: ApiEntry[]; undocumented: ApiEntry[]; mirrored: number } {
  const plain = (name: string) => name.replaceAll('-', '').toLowerCase();
  const merged = [...attributes];
  const own = properties.filter(property => {
    const index = merged.findIndex(a => plain(a.name) === plain(property.name));
    if (index === -1) return true;

    const attribute = merged[index];
    const isMirror = (['type', 'default', 'description'] as const).every(
      key => !property[key] || !attribute[key] || property[key] === attribute[key],
    );
    if (isMirror) merged[index] = { ...property, ...defined(attribute) };
    return !isMirror;
  });
  return {
    attributes: merged,
    documented: own.filter(p => p.description),
    undocumented: own.filter(p => !p.description),
    mirrored: properties.length - own.length,
  };
}

function defined(entry: ApiEntry): ApiEntry {
  return Object.fromEntries(Object.entries(entry).filter(([, value]) => value)) as unknown as ApiEntry;
}

export class EntryNode extends TreeItem {
  constructor(parentId: string, entry: ApiEntry) {
    super(entry.name, TreeItemCollapsibleState.None);

    this.id = `${parentId}:${entry.name}`;
    this.description = [entry.type, entry.default != null ? `= ${entry.default}` : undefined].filter(Boolean).join(' ');
    this.contextValue = 'component-entry';

    if (entry.description || entry.type) {
      const tooltip = new MarkdownString();
      if (entry.type) tooltip.appendMarkdown(`\`${entry.name}\`: \`${entry.type}\``);
      if (entry.default != null) tooltip.appendMarkdown(` = \`${entry.default}\``);
      if (entry.description) tooltip.appendMarkdown(`\n\n${entry.description}`);
      this.tooltip = tooltip;
    }
  }
}

/** Where the project uses the component, found after the component is expanded. */
export class UsagesNode extends TreeItem {
  children: UsageNode[] = [];

  constructor(readonly component: ComponentNode) {
    super('Used In', TreeItemCollapsibleState.None);

    this.id = `${component.id}:usages`;
    this.description = 'searching…';
    this.contextValue = 'component-usages';
  }

  setUsages(total: number, usages: { usage: Usage; uri: Uri }[]): void {
    const files = new Set(usages.map(u => u.usage.file)).size;
    this.children = usages.map(u => new UsageNode(this.id ?? '', u.usage, u.uri));
    this.collapsibleState = total > 0 ? TreeItemCollapsibleState.Collapsed : TreeItemCollapsibleState.None;
    const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
    if (total === 0) this.description = 'not used yet';
    else if (total > usages.length) this.description = `${total} uses`;
    else this.description = `${plural(total, 'use')} in ${plural(files, 'file')}`;
    this.accessibilityInformation = { label: `Used In, ${this.description}` };
    if (total > usages.length) {
      this.tooltip = `Showing the first ${usages.length} of ${total}. Find Usages searches them all.`;
    }
  }
}

export class UsageNode extends TreeItem {
  constructor(parentId: string, usage: Usage, uri: Uri) {
    const folder = usage.file.slice(0, usage.file.lastIndexOf('/') + 1).slice(0, -1);
    super(`${usage.file.slice(usage.file.lastIndexOf('/') + 1)}:${usage.line}`, TreeItemCollapsibleState.None);

    this.id = `${parentId}:${usage.file}:${usage.line}`;
    this.description = [folder, usage.text].filter(Boolean).join(' · ');
    this.tooltip = `${usage.file}:${usage.line}\n${usage.text}`;
    this.iconPath = new ThemeIcon('file');
    this.contextValue = 'component-usage';
    const line = Math.max(usage.line - 1, 0);
    this.command = {
      command: 'vscode.open',
      title: 'Open',
      arguments: [uri, { selection: new Range(line, 0, line, 0) }],
    };
  }
}

/** The end of a long path, which tells files apart. The hover has all of it. */
function shortPath(path: string): string {
  return path.length <= 24 ? path : `…/${path.split('/').slice(-2).join('/')}`;
}

export function firstSentence(text: string | undefined): string | undefined {
  if (text == null) return undefined;
  // Rows show plain text, so Markdown's backticks and line breaks would appear as they are.
  const plain = text.replaceAll('`', '').replace(/\s+/g, ' ').trim();
  const end = plain.search(/[.!?](\s|$)/);
  return end === -1 ? plain : plain.slice(0, end + 1);
}
