import type { Uri } from 'vscode';
import { MarkdownString, Range, ThemeColor, ThemeIcon, TreeItem, TreeItemCollapsibleState } from 'vscode';
import type { ApiEntry, ComponentSection, ComponentSetup, ComponentSummary, Usage } from '@wc-ai/core';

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
    /** The manifest it's from, as the core names it, since libraries can share a tag name. */
    readonly manifest: string,
    readonly documentation: string | undefined,
  ) {
    super(component.tagName, TreeItemCollapsibleState.Collapsed);

    this.id = `component:${manifest}:${component.tagName}`;
    this.description = firstSentence(component.description);
    this.iconPath = new ThemeIcon('symbol-class', new ThemeColor('symbolIcon.classForeground'));
    this.contextValue = documentation != null ? 'component-docs' : 'component';

    const tooltip = new MarkdownString(`**\`<${component.tagName}>\`** · ${component.library}`);
    if (component.description) tooltip.appendMarkdown(`\n\n${component.description}`);
    if (documentation != null) tooltip.appendMarkdown(`\n\n[Documentation](${documentation})`);
    this.tooltip = tooltip;
  }

  get tagName(): string {
    return this.component.tagName;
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
      this.description = setup.import.replace(/^import '(.*)';$/, '$1');
      this.contextValue = 'component-import';
      this.command = { command: 'wcai.components.copyImport', title: 'Copy Import', arguments: [component] };
    } else if (setup.module != null && warnings.length === 0) {
      this.description = setup.module;
      this.contextValue = 'component-module';
    } else {
      this.description = warnings[0] ?? 'No import found';
      this.iconPath = new ThemeIcon('warning', new ThemeColor('problemsWarningIcon.foreground'));
      this.contextValue = 'component-no-import';
    }

    const tooltip = new MarkdownString();
    if (setup.import != null) tooltip.appendCodeblock(setup.import, 'js');
    else if (setup.module != null) tooltip.appendMarkdown(`Defined in \`${setup.module}\``);
    for (const warning of setup.warnings) tooltip.appendMarkdown(`\n\n${warning}`);
    this.tooltip = tooltip;
  }
}

/** One part of the component's API, such as its slots or events. */
export class SectionNode extends TreeItem {
  readonly children: EntryNode[];

  constructor(component: ComponentNode, section: ComponentSection, entries: ApiEntry[]) {
    super(sectionLabels[section], TreeItemCollapsibleState.Collapsed);

    const id = `${component.id}:${section}`;
    this.id = id;
    this.description = String(entries.length);
    this.contextValue = 'component-section';
    this.children = entries.map(e => new EntryNode(id, e));
  }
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
    super(`${usage.file}:${usage.line}`, TreeItemCollapsibleState.None);

    this.id = `${parentId}:${usage.file}:${usage.line}`;
    this.description = usage.text;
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

function firstSentence(text: string | undefined): string | undefined {
  if (text == null) return undefined;
  // Rows show plain text, so Markdown's backticks and line breaks would appear as they are.
  const plain = text.replaceAll('`', '').replace(/\s+/g, ' ').trim();
  const end = plain.search(/[.!?](\s|$)/);
  return end === -1 ? plain : plain.slice(0, end + 1);
}
