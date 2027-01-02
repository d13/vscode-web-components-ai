import type { TreeDataProvider, TreeItem, Event, Disposable, ProviderResult } from 'vscode';
import { EventEmitter, window } from 'vscode';
import type { Container } from '../container';

/**
 * Base class for tree data providers that simplifies common tree view functionality
 */
export abstract class ViewBase<T extends TreeItem> implements TreeDataProvider<T>, Disposable {
  private _disposables: Disposable[] = [];
  private _onDidChangeTreeData: EventEmitter<T | undefined | null | void> = new EventEmitter<
    T | undefined | null | void
  >();
  readonly onDidChangeTreeData: Event<T | undefined | null | void> = this._onDidChangeTreeData.event;

  private _refreshing: Promise<void> | undefined;
  /** A refresh was asked for while one was running. */
  protected _refreshAgain = false;
  protected _data: T[] | undefined = undefined;

  constructor(protected readonly container: Container) {
    this._disposables.push(this._onDidChangeTreeData);
  }

  /**
   * Gets whether the view is currently refreshing
   */
  get isRefreshing(): boolean {
    return this._refreshing != null;
  }

  /** Resolves once the refresh that's running, if any, is done. */
  async whenLoaded(): Promise<void> {
    await this._refreshing;
  }

  /**
   * Gets the current data items
   */
  get data(): T[] | undefined {
    return this._data;
  }

  /**
   * Abstract method to load data for the tree view
   */
  protected abstract loadData(): Promise<T[]>;

  /**
   * Gets the tree item representation of an element
   */
  abstract getTreeItem(element: T): TreeItem | Thenable<TreeItem>;

  /**
   * Gets the children of an element
   */
  abstract getChildren(element?: T): ProviderResult<T[]>;

  /**
   * Refreshes the tree view data. Asked again while it runs, it loads once more when it finishes,
   * since what changed may already have been read.
   */
  refresh(element?: T): Promise<void> {
    if (this._refreshing != null) {
      this._refreshAgain = true;
      return this._refreshing;
    }

    this._refreshing = this.load(element).finally(() => {
      this._refreshing = undefined;
      // Fire change event again when refreshing is complete
      this._onDidChangeTreeData.fire(element);
    });
    // Fire change event to show loading state
    this._onDidChangeTreeData.fire(element);
    return this._refreshing;
  }

  private async load(element?: T): Promise<void> {
    do {
      this._refreshAgain = false;
      try {
        this._data = await this.loadData();
      } catch (error) {
        if (this._refreshAgain) continue;

        const retry = { title: 'Retry' };
        const cancel = { title: 'Cancel', isCloseAffordance: true };
        void window
          .showErrorMessage(
            `Couldn't refresh the view: ${error instanceof Error ? error.message : String(error)}`,
            retry,
            cancel,
          )
          .then(choice => {
            if (choice === retry) void this.refresh(element);
          });
      }
    } while (this._refreshAgain);
  }

  /**
   * Forces a refresh of the tree view data
   */
  async forceRefresh(): Promise<void> {
    this._data = undefined;
    await this.refresh();
  }

  /**
   * Fires a tree data change event for a specific element or the entire tree
   */
  protected fireTreeDataChanged(element?: T): void {
    this._onDidChangeTreeData.fire(element);
  }

  /**
   * Disposes of the view and its resources
   */
  dispose(): void {
    this._disposables.forEach(d => d.dispose());
  }
}
