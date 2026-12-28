/** Other names libraries use for a UI term. */
const otherNames = new Map<string, readonly string[]>(
  Object.entries({
    accordion: ['details', 'disclosure', 'collapse', 'expander'],
    alert: ['callout', 'banner', 'notification', 'notice', 'toast', 'snackbar', 'message'],
    autocomplete: ['combobox', 'typeahead', 'select'],
    badge: ['tag', 'chip', 'pill'],
    banner: ['callout', 'alert', 'notification', 'notice'],
    calendar: ['date', 'datepicker'],
    callout: ['alert', 'banner', 'notice', 'message'],
    chip: ['tag', 'badge', 'pill'],
    collapse: ['details', 'accordion', 'disclosure', 'expander'],
    combobox: ['autocomplete', 'select', 'dropdown'],
    details: ['accordion', 'disclosure', 'collapse', 'expander'],
    dialog: ['modal'],
    disclosure: ['details', 'accordion', 'collapse', 'expander'],
    divider: ['separator'],
    drawer: ['sidebar', 'sheet', 'offcanvas', 'flyout'],
    dropdown: ['select', 'menu', 'combobox', 'listbox'],
    loader: ['spinner', 'progress', 'skeleton'],
    loading: ['spinner', 'progress', 'skeleton'],
    menu: ['dropdown'],
    modal: ['dialog'],
    notification: ['toast', 'snackbar', 'alert', 'callout', 'banner'],
    picker: ['input', 'field', 'select'],
    pill: ['badge', 'tag', 'chip'],
    popover: ['popup', 'tooltip', 'flyout'],
    popup: ['popover', 'dialog', 'modal'],
    range: ['slider'],
    select: ['dropdown', 'combobox', 'listbox'],
    separator: ['divider'],
    sidebar: ['drawer', 'navigation', 'sheet'],
    slider: ['range'],
    slideshow: ['carousel'],
    snackbar: ['toast', 'notification', 'alert'],
    spinner: ['loader', 'progress'],
    switch: ['toggle'],
    tabs: ['tab'],
    tag: ['chip', 'badge', 'pill'],
    textbox: ['input', 'textfield', 'textarea'],
    textfield: ['input', 'textbox'],
    toast: ['notification', 'snackbar', 'alert'],
    toggle: ['switch'],
    tooltip: ['popover', 'hint'],
  }),
);

/**
 * How well `tag` and `text`, in lower case, match another name for `word`: always less than any
 * direct match scores. Only whole words count, so `tab` isn't found in `table`.
 */
export function scoreOtherNames(word: string, tag: string, text: string): number {
  const names = otherNames.get(word);
  if (names == null) return 0;

  const has = (words: string[]) => names.some(name => words.includes(name) || words.includes(`${name}s`));
  if (has(tag.split('-'))) return 0.5;
  return has(text.split(/[^a-z0-9]+/)) ? 0.1 : 0;
}
