# Changelog

All notable changes to `@wc-ai/cli` are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this package uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.3.4] - 2027-01-02

### Fixed

- In one package of a monorepo, `wcai` finds the dependencies installed at the monorepo's root, including its other packages, instead of saying that they aren't installed. It looks up to the top of the git repository. Outside git, or in a submodule, it looks up to the workspace that lists the package. It never looks in your home folder or at the top of a disk.
- There, it also follows the root's `package-lock.json`. Before, private packages that the file shows, and the monorepo's other packages, had their names sent to jsDelivr.
- `wcai.mcp.offline` in the `.vscode/settings.json` at a monorepo's root also applies in its packages. The value nearest the project folder counts.
- For dependencies that aren't installed, it looks up the version that the `package-lock.json` has for each package of a monorepo, when they use different ones. An `npm-shrinkwrap.json` is followed too.
- The monorepo's own packages with a `customElements` field aren't looked up on jsDelivr, even before their manifest is built.
- Your home folder is recognised when `HOME` points somewhere else.
- `get_usage` and `wcai usage` give a library's guides as paths from the project folder when it's installed above it.
- `wcai init` no longer writes to `AGENTS.md` or `CLAUDE.md` when none of the agents could be set up, such as when `.mcp.json` isn't valid JSON, and says so.
- `wcai init` recognises a `wcai` server in Codex's config when all its servers are in one inline table, instead of saying to add it by hand.

## [0.3.3] - 2026-12-29

### Added

- `get_component` and `wcai get` include what a component inherits from its superclasses and mixins, in the same manifest or in another package's, such as your own button extending a library's. Material Web's components now have most of their attributes, properties, methods and events; what its mixins add, such as `disabled`, isn't in its manifest. Components that already list inherited members from the same manifest keep that list.
- When a superclass from another package can't be found, a note says that the list may be incomplete and names it.

### Fixed

- Without `--root`, the MCP server and the other commands no longer search your home folder or a whole disk when they start there, which could be slow and send the names of unrelated projects' dependencies to jsDelivr. They say to start in a project folder, or to add `--root`, instead.
- Fewer private package names are sent to jsDelivr. In a project with a `package-lock.json`, dependencies that aren't installed are looked up there only when that file shows they come from npm's public registry. Excluded libraries aren't looked up either. Without a `package-lock.json`, or for private packages hosted on npmjs.org itself, exclude them or use `--offline` to keep their names private. When this leaves libraries out, the note about missing ones says so.
- A project in a subfolder uses its own `package-lock.json` for the versions it looks up.

## [0.3.2] - 2026-12-29

### Changed

- `get_setup`, and the block `init` adds to AGENTS.md, remind agents to check whether a library also needs a stylesheet or theme. Run `init` again to update your block.
- After setting up Grok Build, `init` says to turn the server on under _Customize > MCPs_ in the app, because Grok Build starts it switched off. In a folder below the root of a git repository, it also says that `cursor-agent` won't read the config there.
- `init` names the agents that will ask for approval before the server loads, instead of saying "Your agent".
- `init --json` gives the agent each config belongs to, as `agent`.

## [0.3.1] - 2026-12-28

### Added

- `wcai.mcp.offline` in a project's `.vscode/settings.json` turns off looking up dependencies on jsDelivr, as `--offline` does. They aren't looked up either while that file can't be read.

## [0.3.0] - 2026-12-28

### Added

- `find_components` and `wcai search` find components by other common names, such as "modal" for a dialog and "alert" for a callout. They rank below direct matches.
- When a search finds nothing, `find_components` and `wcai search` suggest what to try.
- `wcai init` says that the agent will ask for approval, or for the folder to be trusted, before the server loads.

### Changed

- A component that matches every word of a search, with at least one in its tag name, ranks first.
- When a component isn't found and the project has no `node_modules` folder, the tools and commands say that libraries may be missing, and say when offline mode stops them being looked up.
- `get_setup` and `get_usage` say when a library wasn't found in `node_modules`, so its import may not work yet and its examples are missing.
- When `wcai init` leaves a config alone, it prints the entry to add, and says why it was left alone and where the entry goes.
- `get_setup` says that the import needs a bundler or an import map, and where to look for a library's stylesheet.
- Cursor is now called Grok Build (formerly Cursor). Its name in `wcai init` is still `cursor`, and its config files are the same.

### Fixed

- `wcai init` no longer deletes text from an `AGENTS.md` where the `wcai` block's end marker is missing, or that quotes the markers in its text or a code block.
- `wcai init` leaves files that aren't saved as UTF-8 alone, such as ones Windows PowerShell writes, instead of corrupting them.
- `wcai init` recognises a `wcai` server in a config with comments, leaves a config whose `mcpServers` isn't an object alone, and keeps a config's indentation.
- `wcai init` leaves JSON configs with repeated keys, or numbers that editing would change, alone, and keeps mixed line endings in `AGENTS.md` and Codex's config.
- `wcai init` carries on when it can't write one of the files, and says why.

## [0.2.1] - 2026-12-28

### Fixed

- A workspace package that another package links to is listed once, with the import that loads it. It was listed twice, and `find_components` returned its components twice. One linked from its build folder can still be listed twice. An exclude that named only the linked copy's path now excludes the whole library.
- jsDelivr isn't asked for a dependency that's one of the project's own packages, when that package has a manifest or is private.

## [0.2.0] - 2026-12-28

### Added

- `--exclude <manifest>` leaves a library out of every command and MCP tool, by package name or by its manifest's path or URI. Repeat it for more.
- Reads `wcai.manifests.exclude` from the project's `.vscode/settings.json`, so libraries excluded there are left out too.

### Changed

- `wcai init` removes the entries that version 1.2.1 of the VS Code extension had people add (`mcp-wcai-http` and `mcp-wcai-sse`) from the configs it writes, and says so. The server they point at is gone.

### Fixed

- npm shows this package's README, which 0.1.0 and 0.1.1 were published without.
- `get_component` works for components whose manifest has unnamed events, or defaults or slot names that aren't text. A malformed manifest no longer stops the tools from answering for the other libraries.
- `customElements` and module paths are used only when they stay inside their package, so a package can't make `wcai` read or request anything else, and `--offline` always holds.
- `get_setup` gives the built file when a package ships its source too, and finds the file that matches the package's `exports`.
- A failed request to jsDelivr no longer makes every later call fail. HTTP errors are tried again on the next call. After a timeout or a network error, `wcai` leaves jsDelivr alone for a minute, so calls don't each wait for it.
- `wcai init` recognises a Codex server however its TOML is written, instead of adding a second one that makes the file invalid. It leaves `CLAUDE.md` alone when it's a link to `AGENTS.md`, or imports it in the middle of a line.
- `wcai init` keeps a file's CRLF line endings, and no longer rewrites its block in `AGENTS.md` each time on Windows.
- `find_usages` and `get_usage` skip folders they can't read, and Nuxt's `.output`.
- `get_usage` gives the full address of guides read from jsDelivr.

## [0.1.1] - 2026-12-27

### Fixed

- Ships `dist/wcai-third-party-notices.txt` with the license texts of the packages bundled into `wcai.mjs`: the MCP SDK and OpenTelemetry (Apache-2.0), zod and cem-utilities (MIT). 0.1.0 left them out.

## [0.1.0] - 2026-12-27

First release.

### Added

- `wcai mcp`: an MCP server on stdio with `list_libraries`, `find_components`, `get_component`, `get_setup`, `get_usage` and `find_usages`, for MCP 2026-07-28 and 2025-era clients.
- `wcai list`, `search`, `get`, `setup` and `usage`, with `--json`.
- `wcai init`: adds the server to Claude Code, Cursor, Codex, Gemini CLI and Kiro project configs, and writes an `AGENTS.md` block.
- Manifests of dependencies that aren't installed are read from jsDelivr; `--offline` or `WCAI_OFFLINE=1` turns this off.
