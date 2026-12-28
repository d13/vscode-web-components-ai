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
}

/** One manifest's library: a dependency, the project's own components, or one read from jsDelivr. */
export class LibraryNode extends TreeItem {
  children: ComponentNode[] | undefined;
  /** Components whose module the manifest names but that can't be found. */
  missingModules: string[] = [];

  constructor(readonly library: LibraryInfo) {
    super(
      library.name,
      library.excludedFor != null || library.componentCount === 0
        ? TreeItemCollapsibleState.None
        : TreeItemCollapsibleState.Collapsed,
    );

    this.id = `library:${library.manifest.toString()}`;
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
    const version = library.version ? `${library.version} · ` : '';

    if (library.excludedFor != null) {
      this.iconPath = new ThemeIcon('eye-closed', new ThemeColor('disabledForeground'));
      this.description = library.excludedFor === 'user' ? 'excluded for you' : 'excluded';
    } else if (this.missingModules.length > 0) {
      const missing = this.missingModules.length;
      this.iconPath = new ThemeIcon('warning', new ThemeColor('problemsWarningIcon.foreground'));
      this.description = `${version}${missing} component${missing === 1 ? '' : 's'} with missing files`;
    } else if (this.isRemote) {
      this.iconPath = new ThemeIcon('cloud');
      this.description = `from jsDelivr · not installed · ${count}`;
    } else if (library.isLocal) {
      this.iconPath = new ThemeIcon('folder');
      this.description = `this project · ${count}`;
    } else {
      this.iconPath = new ThemeIcon('package');
      this.description = `${version}${count}`;
    }

    this.tooltip = this.buildTooltip(count);
  }

  private buildTooltip(count: string): MarkdownString {
    const { library } = this;
    const where = this.isRemote ? library.manifest.toString() : workspace.asRelativePath(library.manifest, false);
    const lines = [`**${library.name}**${library.version ? ` ${library.version}` : ''}`, '', count, '', `\`${where}\``];

    if (this.isRemote) lines.push('', "Read from jsDelivr because the package isn't installed.");
    if (library.excludedFor != null) {
      lines.push(
        '',
        library.excludedFor === 'user'
          ? "Excluded only for you, in your user settings. VS Code's MCP server leaves it out, but agents started outside VS Code still see it."
          : "Excluded for the project, in its settings. Every agent's MCP server leaves it out.",
        '',
        'Include it again from its inline action.',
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
