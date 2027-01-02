import type { QuickInputButton, QuickPickItem } from 'vscode';
import { ThemeIcon, window } from 'vscode';
import { executeCommand } from '../system/command';
import type { ComponentsView, FoundComponent } from '../views/componentsView';
import { firstSentence } from '../views/nodes/componentNodes';

interface ComponentItem extends QuickPickItem {
  component: FoundComponent;
}

const copyImport: QuickInputButton = { iconPath: new ThemeIcon('copy'), tooltip: 'Copy Import' };
const insert: QuickInputButton = { iconPath: new ThemeIcon('insert'), tooltip: 'Insert at Cursor' };

/** Searches the view's components as the MCP tools do, so a need such as "modal" finds dialogs. */
export function showComponentPicker(view: ComponentsView): Promise<FoundComponent | undefined> {
  const picker = window.createQuickPick<ComponentItem>();
  picker.title = 'Find Component';
  picker.placeholder = 'Search by name or need, such as "modal"';
  // Not in the API's types yet. Without it, VS Code sorts matches by tag name instead of keeping the best first.
  (picker as { sortByLabel?: boolean }).sortByLabel = false;
  const canInsert = window.activeTextEditor != null;

  let search = 0;
  const update = async () => {
    const current = ++search;
    picker.busy = true;
    const found = await view.findComponents(picker.value);
    if (current !== search) return;

    picker.items = found.map(component => ({
      label: component.tagName,
      iconPath: new ThemeIcon('symbol-class'),
      description: component.library,
      detail: firstSentence(component.description),
      alwaysShow: true,
      buttons: [...(component.hasImport ? [copyImport] : []), ...(canInsert ? [insert] : [])],
      component,
    }));
    picker.busy = false;
  };

  return new Promise(resolve => {
    picker.onDidChangeValue(() => void update());
    picker.onDidAccept(() => {
      const [item] = picker.selectedItems;
      if (item == null) return;
      resolve(item.component);
      picker.hide();
    });
    picker.onDidTriggerItemButton(async ({ item, button }) => {
      picker.hide();
      const node = await view.findNode(item.component);
      void executeCommand(button === insert ? 'wcai.components.insert' : 'wcai.components.copyImport', node);
    });
    picker.onDidHide(() => {
      search++;
      resolve(undefined);
      picker.dispose();
    });
    picker.show();
    void update();
  });
}
