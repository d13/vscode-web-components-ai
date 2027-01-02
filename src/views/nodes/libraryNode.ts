import type { Uri } from 'vscode';
import { MarkdownString, ThemeColor, ThemeIcon, TreeItem, TreeItemCollapsibleState, workspace } from 'vscode';
import type { ExcludeScope } from '../../cem/excludes';
import type { ComponentNode } from './componentNodes';

export interface LibraryInfo {
  name: string;
  manifest: Uri;
  /** The manifest as `@wc-ai/core` names it, which `Uri.toString()` may encode differently. */
  coreUri: string;
  isLocal: boolean;
  componentCount: number;
  version?: string;
  /** Set when it's excluded: for the whole project, or only for this user. */
  excludedFor?: ExcludeScope;
  /** Why its manifest can't be read. */
  error?: string;
}

/** One manifest's library: a dependency, the project's own components, or one read from jsDelivr. */
export class LibraryNode extends TreeItem {
  children: ComponentNode[] | undefined;
  /** Components whose module the manifest names but that can't be found. */
  missingModules: string[] = [];

  /** With several folders open, `folder` is the one it's listed under, since they can share a library. */
  constructor(
    readonly library: LibraryInfo,
    folder?: string,
  ) {
    super(
      library.name,
      library.excludedFor != null || library.componentCount === 0
        ? TreeItemCollapsibleState.None
        : TreeItemCollapsibleState.Collapsed,
    );

    this.id = `library:${folder != null ? `${folder}:` : ''}${library.manifest.toString()}`;
    this.contextValue = library.excludedFor != null ? 'library-excluded' : 'library-included';
    this.update();
  }

  get uri(): Uri {
    return this.library.manifest;
  }

  get isRemote(): boolean {
    return this.library.manifest.scheme === 'https';
  }

  setMissingModules(tagNames: string[]): void {
    this.missingModules = tagNames;
    this.update();
  }

  private update(): void {
    const { library } = this;
    const count = `${library.componentCount} component${library.componentCount === 1 ? '' : 's'}`;
    // The number comes first, because the rest doesn't fit in a side bar of the default width.
    const details = (...parts: (string | undefined)[]) =>
      [String(library.componentCount), ...parts].filter(Boolean).join(' · ');

    this.command = undefined;
    this.accessibilityInformation = undefined;
    if (library.excludedFor != null) {
      this.iconPath = new ThemeIcon('eye-closed', new ThemeColor('disabledForeground'));
      this.description = library.excludedFor === 'user' ? 'excluded for you' : 'excluded';
    } else if (library.error != null) {
      this.iconPath = new ThemeIcon('warning', new ThemeColor('problemsWarningIcon.foreground'));
      this.description = "can't be read";
      this.command = { command: 'vscode.open', title: 'Open Manifest', arguments: [library.manifest] };
    } else if (this.missingModules.length > 0) {
      const missing = this.missingModules.length;
      this.iconPath = new ThemeIcon('warning', new ThemeColor('problemsWarningIcon.foreground'));
      this.description = `${missing} file${missing === 1 ? '' : 's'} missing`;
    } else if (this.isRemote) {
      this.iconPath = new ThemeIcon('cloud');
      this.description = details('from jsDelivr, not installed');
    } else if (library.isLocal) {
      this.iconPath = new ThemeIcon('folder');
      this.description = details('this project');
    } else {
      this.iconPath = new ThemeIcon('package');
      this.description = details(library.version);
    }

    const label = [
      library.name,
      library.isLocal ? 'this project' : library.version && `version ${library.version}`,
      library.error == null ? count : undefined,
      // The others start with the number, which needs the word.
      String(this.description).startsWith(`${library.componentCount}`) && this.missingModules.length === 0
        ? undefined
        : this.description,
    ];
    this.accessibilityInformation = { label: label.filter(Boolean).join(', ') };

    this.tooltip = this.buildTooltip(count);
  }

  private buildTooltip(count: string): MarkdownString {
    const { library } = this;
    const where = this.isRemote ? library.manifest.toString() : workspace.asRelativePath(library.manifest, false);
    const lines = [`**${library.name}**${library.version ? ` ${library.version}` : ''}`, '', count, '', `\`${where}\``];

    if (library.error != null) {
      lines.splice(2, 1, "Its Custom Elements Manifest can't be read, so its components can't be listed:");
      lines.push('', library.error, '', 'Click to open the file.');
      return new MarkdownString(lines.join('\n'));
    }
    if (this.isRemote) lines.push('', "Read from jsDelivr because the package isn't installed.");
    if (library.excludedFor != null) {
      lines.push(
        '',
        library.excludedFor === 'user'
          ? "Excluded only for you, in your user settings. VS Code's MCP server leaves it out, but agents started outside VS Code still see it."
          : "Excluded for the project, in its settings. Every agent's MCP server leaves it out.",
        '',
        'Click the eye to include it again.',
      );
    }
    if (this.missingModules.length > 0) {
      const shown = this.missingModules.slice(0, 5).map(t => `\`${t}\``);
      const more = this.missingModules.length - shown.length;
      lines.push(
        '',
        `The manifest names files that aren't in the package for ${shown.join(', ')}${more > 0 ? ` and ${more} more` : ''}, so there's no import to give for them.`,
      );
    }

    return new MarkdownString(lines.join('\n'));
  }
}
