import type { TextDocument } from 'vscode';
import { env, SnippetString, window } from 'vscode';
import type { Container } from '../container';
import { showComponentPicker } from '../quickpicks/componentPicker';
import { executeCommand, executeCoreCommand } from '../system/command';
import { command } from '../system/decorators/command';
import { openUrl } from '../system/uris';
import { ComponentNode } from '../views/nodes/componentNodes';
import { LibraryNode } from '../views/nodes/libraryNode';
import { CommandBase } from './base';
import { showNoComponents } from './manifests-locate';

/** Searches every library's components, and shows the chosen one in the Components view. */
@command()
export class FindComponentCommand extends CommandBase {
  constructor(container: Container) {
    super(container, 'wcai.components.find');
  }

  async execute() {
    const { componentsView, componentsTree } = this.container;
    await componentsView.whenLoaded();
    if (componentsView.totals.components === 0) {
      void showNoComponents(this.container);
      return;
    }

    const found = await showComponentPicker(componentsView);
    const node = found != null ? await componentsView.findNode(found) : undefined;
    if (node != null) await componentsTree.reveal(node, { select: true, focus: true, expand: true });
  }
}

@command()
export class CopyImportCommand extends CommandBase {
  constructor(container: Container) {
    super(container, 'wcai.components.copyImport');
  }

  async execute(node: ComponentNode) {
    if (!(node instanceof ComponentNode)) return;

    const setup = await this.container.componentsView.project?.getSetup(node.tagName, node.manifest);
    if (setup?.import == null) {
      void window.showWarningMessage(
        `There's no import to copy for <${node.tagName}>. ${setup?.warnings.join(' ') ?? ''}`.trim(),
      );
      return;
    }

    await env.clipboard.writeText(setup.import);
    void window.setStatusBarMessage(`Copied ${setup.import}`, 3000);
  }
}

@command()
export class OpenComponentDocumentationCommand extends CommandBase {
  constructor(container: Container) {
    super(container, 'wcai.components.openDocumentation');
  }

  execute(node: ComponentNode) {
    if (node instanceof ComponentNode && node.documentation != null) void openUrl(node.documentation);
  }
}

@command()
export class InsertComponentCommand extends CommandBase {
  /** Components whose import was offered since the window opened. */
  private readonly _offered = new Set<string>();

  constructor(container: Container) {
    super(container, 'wcai.components.insert');
  }

  async execute(node: ComponentNode) {
    if (!(node instanceof ComponentNode)) return;

    const editor = window.activeTextEditor;
    if (editor == null) {
      void window.showInformationMessage(`Open a file to insert <${node.tagName}> into.`);
      return;
    }

    await editor.insertSnippet(new SnippetString(`<${node.tagName}>$0</${node.tagName}>`));
    await window.showTextDocument(editor.document, editor.viewColumn);
    void this.offerImport(node, editor.document);
  }

  /** Once for each component, since the import can be in another file that this one loads. */
  private async offerImport(node: ComponentNode, document: TextDocument) {
    const setup = await this.container.componentsView.project?.getSetup(node.tagName, node.manifest);
    if (setup?.import == null || this._offered.has(node.tagName)) return;

    this._offered.add(node.tagName);
    const specifier = setup.import.replace(/^import '(.*)';$/, '$1');
    if (document.getText().includes(specifier)) return;

    const copy = { title: 'Copy Import' };
    const choice = await window.showInformationMessage(
      `<${node.tagName}> needs its import to work, if the project doesn't load it yet.`,
      copy,
    );
    if (choice === copy) void executeCommand('wcai.components.copyImport', node);
  }
}

@command()
export class FindComponentUsagesCommand extends CommandBase {
  constructor(container: Container) {
    super(container, 'wcai.components.findUsages');
  }

  execute(node: ComponentNode) {
    if (!(node instanceof ComponentNode)) return;

    const tag = node.tagName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    void executeCoreCommand('workbench.action.findInFiles', {
      query: `<${tag}([\\s/>]|$)`,
      isRegex: true,
      triggerSearch: true,
      filesToExclude: '**/node_modules/**',
    });
  }
}

@command()
export class AskChatAboutComponentCommand extends CommandBase {
  constructor(container: Container) {
    super(container, 'wcai.components.askChat');
  }

  execute(node: ComponentNode) {
    if (!(node instanceof ComponentNode)) return;

    void executeCoreCommand('workbench.action.chat.open', {
      query: `How do I use <${node.tagName}>? `,
      isPartialQuery: true,
    });
  }
}

@command()
export class OpenLibraryManifestCommand extends CommandBase {
  constructor(container: Container) {
    super(container, 'wcai.components.openManifest');
  }

  execute(node: LibraryNode) {
    if (node instanceof LibraryNode) void executeCoreCommand('vscode.open', node.uri);
  }
}
