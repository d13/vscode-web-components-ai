import type { Uri } from 'vscode';
import { MarkdownString, ThemeColor, ThemeIcon, TreeItem, TreeItemCollapsibleState } from 'vscode';

/** Opens a terminal to install a project folder's missing dependencies. */
export class InstallNode extends TreeItem {
  constructor(
    readonly folder: Uri,
    folderName: string,
    readonly installCommand: string,
  ) {
    super('Install dependencies', TreeItemCollapsibleState.None);

    this.id = `install:${folder.toString()}`;
    this.description = 'some missing';
    this.iconPath = new ThemeIcon('warning', new ThemeColor('problemsWarningIcon.foreground'));
    this.contextValue = 'install';
    this.command = { command: 'wcai.views.cemList.install', title: 'Open Terminal to Install', arguments: [this] };
    this.accessibilityInformation = {
      label: `Install dependencies of ${folderName}, some missing. Opens a terminal with ${installCommand} typed in`,
    };
    this.tooltip = new MarkdownString(
      [
        `Some dependencies of **${folderName}** aren't installed, so their components aren't listed here.`,
        `Click to open a terminal with \`${installCommand}\` typed in. It runs only when you press Enter.`,
        'Until then, agents can look up public ones on jsDelivr, unless `wcai.mcp.offline` is on.',
      ].join('\n\n'),
    );
  }
}
