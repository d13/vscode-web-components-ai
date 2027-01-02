import type { WorkspaceFolder } from 'vscode';
import { ThemeIcon, TreeItem, TreeItemCollapsibleState } from 'vscode';
import type { InstallNode } from './installNode';
import type { LibraryNode } from './libraryNode';

/** One of several open project folders, with the libraries it can use. */
export class FolderNode extends TreeItem {
  constructor(
    folder: WorkspaceFolder,
    readonly children: (InstallNode | LibraryNode)[],
  ) {
    super(folder.name, children.length > 0 ? TreeItemCollapsibleState.Expanded : TreeItemCollapsibleState.None);

    this.id = `components:${folder.uri.toString()}`;
    this.iconPath = ThemeIcon.Folder;
    this.contextValue = 'component-folder';
    if (children.length === 0) this.description = 'no components';
  }
}
