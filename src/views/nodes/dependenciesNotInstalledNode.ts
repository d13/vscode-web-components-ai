import { ThemeColor, ThemeIcon, TreeItem, TreeItemCollapsibleState, Uri, workspace } from 'vscode';

/**
 * Represents a single workspace folder whose dependencies are not installed.
 */
export class DependencyFolderNode extends TreeItem {
  public readonly folderUri: Uri;

  constructor(folderUri: Uri) {
    const folder = workspace.getWorkspaceFolder(folderUri);
    const label = folder?.name ?? workspace.asRelativePath(folderUri, false);
    super(label, TreeItemCollapsibleState.None);

    this.folderUri = folderUri;
    this.iconPath = new ThemeIcon('package');
    this.contextValue = 'dependenciesNotInstalledFolder';
    this.description = 'node_modules missing';
    this.tooltip = `Dependencies are not installed in \`${folderUri.fsPath}\``;

    // Open the folder's package.json; the extension does not run installs itself.
    this.command = {
      command: 'vscode.open',
      title: 'Open package.json',
      arguments: [Uri.joinPath(folderUri, 'package.json')],
    };
  }
}

/**
 * Group header shown in the tree when one or more workspace folders declare
 * dependencies but have no `node_modules` directory.
 */
export class DependenciesNotInstalledNode extends TreeItem {
  public readonly children: DependencyFolderNode[];

  constructor(folders: Uri[]) {
    super('Dependencies Not Installed', TreeItemCollapsibleState.Expanded);

    this.children = folders.map(uri => new DependencyFolderNode(uri));
    this.contextValue = 'dependenciesNotInstalled';
    this.iconPath = new ThemeIcon('warning', new ThemeColor('problemsWarningIcon.foreground'));
    this.description = folders.length > 1 ? `${folders.length} folders` : undefined;
    this.tooltip = 'Install dependencies in these folders so their web component manifests can be discovered.';
  }
}
