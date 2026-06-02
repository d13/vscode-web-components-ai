import type { Uri } from 'vscode';
import { MarkdownString, TreeItem, TreeItemCollapsibleState, ThemeIcon, ThemeColor, workspace } from 'vscode';
import type { ManifestSource } from '../../cem/locator';

/**
 * Represents a manifest item in the tree view
 */
export class ManifestItemNode extends TreeItem {
  public readonly uri: Uri;
  public readonly sources: ManifestSource[];
  public readonly isExcluded: boolean;

  constructor(uri: Uri, sources: ManifestSource[], isExcluded: boolean = false) {
    const workspaceFolder = workspace.getWorkspaceFolder(uri);
    const dependencyName = sources.find(s => s.dependencyName)?.dependencyName;
    const label = dependencyName ?? (workspaceFolder ? workspace.asRelativePath(uri, false) : uri.fsPath);

    super(label, TreeItemCollapsibleState.None);

    this.uri = uri;
    this.sources = sources;
    this.isExcluded = isExcluded;

    // Tooltip is built lazily via the view's resolveTreeItem so it is only
    // constructed for nodes the user actually hovers, not for every node on
    // every refresh.

    // Set the description based on source information
    this.description = this.createDescription();

    // Set the icon based on exclusion status
    this.iconPath = isExcluded
      ? new ThemeIcon('eye-closed', new ThemeColor('disabledForeground'))
      : new ThemeIcon('json');

    // Set context value for conditional commands
    this.contextValue = isExcluded ? 'manifestExcluded' : 'manifestIncluded';

    // Add command to open the file
    this.command = {
      command: 'vscode.open',
      title: 'Open',
      arguments: [uri],
    };
  }

  buildTooltip(): MarkdownString {
    const label = typeof this.label === 'string' ? this.label : this.label?.label;

    // Header block: bold label plus key facts, joined with markdown hard breaks.
    const header = [
      `**${label}**`,
      `Path: \`${workspace.asRelativePath(this.uri, false)}\``,
      `Status: **${this.isExcluded ? 'Excluded' : 'Included'}**`,
    ].join('  \n');

    const sections = [header];

    if (this.sources.length > 0) {
      const sourceLines: string[] = ['**Sources:**'];
      this.sources.forEach(source => {
        if (source.dependencyName) {
          sourceLines.push(`- Dependency: ${source.dependencyName}`);
        } else if (source.isLocal) {
          sourceLines.push('- Local workspace');
        }

        if (source.packageJson) {
          const packagePath = workspace.asRelativePath(source.packageJson, false);
          sourceLines.push(`  - Package: \`${packagePath}\``);
        }
      });
      sections.push(sourceLines.join('\n'));
    }

    return new MarkdownString(sections.join('\n\n'));
  }

  private createDescription(): string {
    const depSources = this.sources.filter(s => s.dependencyName);

    if (depSources.length === 0) {
      return this.isExcluded ? '(excluded)' : '';
    }

    const parts: string[] = [];

    parts.push(workspace.asRelativePath(this.uri, false));

    // Show any additional packages that also reference this manifest
    const labelStr = typeof this.label === 'string' ? this.label : this.label?.label;
    const extraDeps = depSources.map(s => s.dependencyName!).filter(name => name !== labelStr);
    if (extraDeps.length > 0) {
      const maxShown = 2;
      const shown = extraDeps.slice(0, maxShown).join(', ');
      const extra = extraDeps.length - maxShown;
      parts.push(extra > 0 ? `${shown} (+${extra} more)` : shown);
    }

    if (this.isExcluded) {
      parts.push('excluded');
    }

    return parts.join(' · ');
  }
}
