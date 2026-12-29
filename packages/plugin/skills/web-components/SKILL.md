---
name: web-components
description: Use the web components a project actually has installed. Use when writing, changing or reviewing HTML, JSX or templates that use custom elements (tags with a hyphen, such as wa-dialog or sl-button), when choosing a component for a UI need, or when adding a component library's element to a page. Looks up real tags, attributes, events, slots, CSS parts and imports from the project's Custom Elements Manifests instead of guessing.
---

# Web components

The project's web components are described by Custom Elements Manifests (`custom-elements.json`), in its own code and in its dependencies. The `wcai` tools read them at the versions installed. Use them instead of what you remember about a library: APIs change between versions, and similar libraries name things differently.

## Before writing markup

1. **Find the component.** Call `find_components` with words for the need, such as `"modal dialog"` or `"progress bar"`. If nothing matches, try other words, or an empty query to list everything. Prefer a component the project already has over writing a new element or plain HTML.
2. **Get its API.** Call `get_component` with the tag name. Ask only for the `sections` you need, such as `["attributes", "slots"]`.
3. **See how it's used.** Call `get_usage` for the library's own examples, the components it expects inside it, and where this project already uses it. Follow the project's existing patterns.
4. **Load it.** If the page doesn't load the component yet, call `get_setup` for the import. Add it the way the project loads its other modules. Act on any warnings, and tell the user rather than guessing a path. The import needs a bundler or an import map. The tools don't say whether the library also needs a stylesheet or theme. Check its docs, or the guides `get_usage` lists, and load one only if the library needs it and the page doesn't load it yet.

## Rules

- Use only tags, attributes, properties, events, slots, CSS custom properties and parts that the tools return. If something you need isn't there, say so.
- Set boolean attributes by presence (`open`), not with `"true"` or `"false"`.
- Put content in a named slot with `slot="name"` on the child; anything without `slot` goes to the default slot.
- Listen for the event names the tools list, which often have a library prefix (`wa-show`, not `show`).
- Before changing or upgrading a component, call `find_usages` to see every place it appears.

## Without the MCP tools

The same answers come from the command line, run in the project folder:

```sh
npx -y @wc-ai/cli search modal dialog
npx -y @wc-ai/cli get wa-dialog --sections attributes,slots
npx -y @wc-ai/cli usage wa-dialog
npx -y @wc-ai/cli setup wa-dialog
```

Add `--json` for machine-readable output.
