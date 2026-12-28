import { env, SnippetString, window } from 'vscode';
import type { Container } from '../container';
import { executeCoreCommand } from '../system/command';
import { command } from '../system/decorators/command';
import { openUrl } from '../system/uris';
import { ComponentNode } from '../views/nodes/componentNodes';
import { LibraryNode } from '../views/nodes/libraryNode';
import { CommandBase } from './base';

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
