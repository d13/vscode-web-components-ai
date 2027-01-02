# AGENTS.md

> Guidance for AI-powered coding assistants (Augment Agent Mode, Augment Auggie CLI, Copilot Agent Mode, Claude Code, Grok Build (formerly Cursor), Devin Desktop (formerly Windsurf), etc.) and human contributors when working with code in this repository.
> Read this before writing, editing, or executing anything in this repo.

This is the single source of truth for agent guidance in this repo. There is no `.cursorrules`, `CLAUDE.md`, `.windsurfrules`, `GEMINI.md`, or `.github/copilot-instructions.md`; any such file added later must defer to this one. Do not create nested `AGENTS.md` files without discussion.

## Project Overview

This is a VS Code extension that provides web component information to AI assistants via Model Context Protocol (MCP). The extension discovers Custom Elements Manifests in workspaces and their dependencies and exposes them over MCP. VS Code 1.101+ gets a stdio server per local workspace folder through the `mcpServerDefinitionProviders` contribution: the bundled `wcai` CLI (`dist/wcai.mjs`) run on the editor's own Node.js. Other agents run the published `@wc-ai/cli` over stdio; _Set Up Agents…_ writes their project configs.

The extension is built on `packages/core` (`@wc-ai/core`, private), a pnpm workspace package that finds and reads manifests in Node and in the browser. It reaches files only through the `Host` interface in `packages/core/src/host.ts` and must not import Node or VS Code modules. Dependencies and lockfiles are also found above the project folder, up to the top of its repository (`packages/core/src/repository.ts`), but only with a host whose `canContainProject` rules out the home folder and the top of a disk. With `registry: true` and a host wrapped by `withRegistry`, dependencies that aren't installed are read from cdn.jsdelivr.net at their `package-lock.json` version or declared range; the CLI turns this on (`--offline` or `WCAI_OFFLINE=1` turns it off) and keeps one wrapped host per process, and tests stub `fetch`. The extension uses it through `src/cem/host.ts`, and webpack compiles it from source (`@wc-ai/core` is aliased to `packages/core/src/index.ts`).

`packages/cli` (`@wc-ai/cli`, published on npm) is the `wcai` command: `list`, `search` and `get` print what the core finds, and `wcai mcp` serves the same as MCP tools over stdio (`list_libraries`, `find_components`, `get_component`, `get_setup`, `get_usage`, `find_usages`; `setup` and `usage` are their CLI commands) on `@modelcontextprotocol/server` 2.x, answering both 2026-07-28 and 2025-era clients. `wcai init` adds the server to each agent's project config and a marked block to AGENTS.md, merging and never overwriting, except that it removes 1.2.1's HTTP servers (`packages/cli/src/legacy.ts`); the agent table and launch command live in `packages/cli/src/init.ts`.

`packages/plugin` is the agent plugin, with two manifests side by side: Agent Plugins 1.0.0 (`plugin.json`, `mcp.json`) and Claude Code (`.claude-plugin/plugin.json`, `.mcp.json`). Its `skills/web-components` skill is also contributed to VS Code through `chatSkills`, so that folder is the one part of `packages/` the VSIX includes. Its MCP files must launch the server exactly as `serverCommand` in `init.ts` does; a test checks this. Validate Claude Code's side with `claude plugin validate packages/plugin`. Build it with `pnpm --filter @wc-ai/cli build`; its tests drive the built server through the SDK client.

## Working Style Expectations

Behavioral rules for any agent or contributor editing this repo. These bias toward caution over speed. For trivial edits, use judgment.

### 1. Think before coding

**Don't assume. Don't hide confusion. Surface tradeoffs.**

- Read the actual code before proposing changes. Verify classes, methods, decorators, and imports exist and behave as you expect.
- State assumptions explicitly before making non-trivial changes.
- If multiple interpretations exist, present them — don't pick silently.
- If a simpler approach exists than what was requested, say so before implementing the complex one.
- If something is unclear, stop. Name what's confusing. Ask.

### 2. Simplicity first

**Minimum code that solves the problem. Nothing speculative.**

- No features, options, or config flags beyond what was asked.
- No abstractions for single-use code. No interfaces with one implementer.
- No error handling for impossible scenarios; let TypeScript and the existing `Logger.error` patterns do their job.
- No new runtime dependencies without asking. The extension currently ships two (`@wc-toolkit/cem-utilities`, `custom-elements-manifest`), and the published CLI has none, because its dependencies are bundled. Keep it lean.
- If the diff is 200 lines and could be 50, rewrite it.

Self-check: "Would a senior engineer call this overcomplicated?"

### 3. Surgical changes

**Touch only what you must. Clean up only your own mess.**

- Do not "improve" adjacent code, comments, imports, or formatting.
- Do not refactor code that isn't broken or relevant to the task.
- Match surrounding style even if you would write it differently.
- Remove imports, variables, and symbols that your change orphaned. Do not delete pre-existing dead code unless asked.
- If you notice an unrelated issue, mention it in the summary — don't silently fix it.

The test: every changed line should trace directly to the user's request.

### 4. Purposeful refactoring

**Refactoring to improve clarity or maintainability is encouraged, but must be intentional.**

- When you refactor, state what you're changing and why. No silent drive-by changes.
- When the user simplifies your approach, adopt it immediately — don't re-argue the original one.
- Prefer refactoring as its own commit or PR, not bundled with behavior changes.

### 5. Fixing over disabling

**"Fix" and "disable" are different instructions.**

- When asked to fix a feature, fix the root cause. Do not disable it, comment it out, catch-and-swallow, or add an early return "to make it work" unless explicitly asked.
- When debugging type or lint errors, do not weaken types, add `// @ts-expect-error`, or relax ESLint rules to make the message go away. Understand the root cause and address it, or escalate.

### 6. No narration in code

**Comments describe the code, not the change.**

- Do not add comments that justify or explain the edit (e.g. `// Changed to fix…`, `// Now handles the new case`). Put that in the commit message or PR description.
- Match the surrounding comment density. This repo is sparing with inline comments; JSDoc appears on exported APIs and non-obvious logic.
- `debugger;` statements are permitted in source (ESLint has `no-debugger: 'off'`; Terser strips them in production). Don't commit them casually.

### 7. Goal-driven execution

**Define success criteria. Verify before declaring done.**

Transform vague tasks into verifiable ones:

- "Add validation" → "Write the validator, then exercise it via the MCP tool and confirm the response shape."
- "Fix the bug" → "Reproduce it in the Extension Development Host (F5), make the change, confirm the reproduction is gone."
- "Refactor X" → "Confirm `pnpm run bundle` succeeds before and after, and the MCP tools still respond to an Inspector session."

For multi-step work, state the plan up front:

```
1. [Step] → verify: [check]
2. [Step] → verify: [check]
```

### 8. Branch accountability

**The current branch owns all of its issues, not just the ones your task introduced.**

Before declaring done, verify against `main`:

```
git stash && pnpm run lint && pnpm run bundle && git stash pop
```

If an error exists on your branch but not on `main`, it's yours to fix regardless of when it was introduced. If remaining issues are too large to address now, raise them to the user rather than ignoring them.

### 9. When blocked, stop

If you find yourself calling the same tool repeatedly with small variations, adding layers to work around a type error, or rewriting the same file more than twice — stop and ask. Going in circles is a signal, not a solvable problem.

## Completion Criteria

A task is not complete until:

- Code compiles: `pnpm run bundle` succeeds (or `pnpm run build` for development).
- Lint is clean: `pnpm run lint` passes.
- Formatting is clean: `pnpm run format:check` passes.
- Tests pass: `pnpm test` (runs each workspace package's tests).
- Any branch-owned issues (see Rule #8) are fixed or explicitly raised to the user.

The one-liner to verify before handing off:

```
pnpm run lint && pnpm run format:check && pnpm run bundle && pnpm test
```

`packages/core` and `packages/cli` have tests on Node's built-in test runner (`pnpm test`); the CLI's drive the bundled MCP server with the SDK client. The extension's tests are in `tests/unit`, against an in-memory stand-in for the VS Code API (`tests/unit/support/vscode.ts`; import `./support/setup` first). They cover the clean-up, excludes, upgrade messages, views' refreshing, the Agents view and the server definition; the rest has no tests. To check the extension in a running VS Code, use the `vscode-inspector` MCP server registered in `.mcp.json` (see the `live-inspect` skill in `.claude/skills/`). Otherwise verify extension behavior manually via the Extension Development Host (F5) and, for MCP changes, `@modelcontextprotocol/inspector` against the local server.

## Hands-Off Actions

Do not perform any of these without explicit approval:

- Publishing: `pnpm run pub`, `pnpm run pub-pre`, their `pub:*` parts, or any `vsce publish`, `ovsx publish` or `pnpm publish` invocation.
- Version bumps in `package.json`.
- Git operations: `git push`, `git tag`, rebase/force-push, or branch deletion. Pushing a `v*` or `cli-v*` tag publishes a release.
- Editing `pnpm-lock.yaml` by hand (use `pnpm add` / `pnpm update` / `pnpm remove`).
- Deleting files outside `.work/` or `dist/`.
- Changing `CHANGELOG.md` release headers or published entries.
- Modifying `ThirdPartyNotices.txt` by hand (regenerate via `pnpm run generate:licenses`).

## Preserved Invariants

These defaults are load-bearing. Do not change them without explicit approval:

- **VSIX contents** — `.vscodeignore` leaves everything out and lists what ships. A new file the extension needs at runtime must be added there; check with `pnpm exec vsce ls --no-dependencies`.
- **Terser `drop_debugger`** — `webpack.config.mjs` relies on webpack 5's default `optimization.minimizer` (TerserPlugin) so that `pnpm run bundle` strips `debugger;` statements via Terser's default `compress.drop_debugger: true`. Any change that replaces the default minimizer must preserve this behavior.
- **MCP contribution ID** — `wcai.McpDefinitionProvider` in `package.json`'s `contributes.mcpServerDefinitionProviders` is consumed by external configurations; do not rename it.
- **Settings namespace** — all user-facing settings live under `wcai.*`. Do not rename existing keys or move them out of this namespace. The HTTP server's settings (`wcai.mcp.port`, `wcai.mcp.host` and `wcai.mcp.storeHostAndPortOnStart`) were removed in 1.3.0, and the clean-up still looks for them, so don't reuse those names.
- **Engine versions** — `engines.node` is `^22.15.1`. `engines.vscode` is `^1.101.0` (required for `mcpServerDefinitionProviders`).
- **`packageManager`** — `pnpm@11.5.1`. Install via `corepack`; do not change the package manager.

## Development Environment

### Prerequisites

- **Node.js** ≥ 22.15.1 (matches `package.json` `engines.node`).
- **Corepack** ≥ 0.31.0 (`corepack enable`).
- **pnpm** ≥ 11.5.1 (installed via corepack).
- **Git** ≥ 2.7.2.
- **VS Code** ≥ 1.101.0 (for `mcpServerDefinitionProviders` support).

### Bootstrap

```
nvm use
corepack enable
pnpm install
```

### VS Code Tasks

- Build — `Ctrl+Shift+P` → "Tasks: Run Task" → "npm: watch".
- Debug — `F5` to launch the Extension Development Host.
- Extension logs — VS Code's Output panel, _Web Component AI Tools_; verbosity controlled by `wcai.outputLevel`.
- MCP server logs — **MCP: List Servers** → _wcai_ → _Show Output_. VS Code starts the server when a chat first needs it.

## Development Commands

### Build & Development

```
pnpm run build               # Development build (webpack --mode development)
pnpm run bundle              # Production bundle (webpack --mode production)
pnpm run bundle:extension    # Bundle only the extension entry
pnpm run bundle:cli          # Bundle only the published CLI (packages/cli/dist/wcai.mjs)
pnpm run build:e2e-runner    # Build the vscode-inspector's extension-host bridge
pnpm run watch               # Watch mode for development
pnpm test                    # Tests for the extension's pure logic, packages/core and packages/cli
pnpm run clean               # Remove dist/, out/, caches, tsbuildinfo
```

### Code Quality

```
pnpm run lint                # ESLint on TypeScript files
pnpm run lint:fix            # ESLint with auto-fix
pnpm run format              # Prettier write
pnpm run format:check        # Prettier check (no writes)
```

### Packaging & Publishing

Publishing requires approval (see "Hands-Off Actions"). Releases go out from `.github/workflows/release.yml` and `release-cli.yml` when a version tag is pushed; `docs/releasing.md` has the steps. The registries trust those file names and the `release` environment, so don't rename them. The scripts below are for packaging, and for publishing by hand.

```
pnpm run package             # Produce a .vsix
pnpm run package-pre         # Pre-release .vsix
pnpm run pub                 # Package once, publish to the Marketplace and Open VSX (restricted)
pnpm run pub-pre             # The same for a pre-release (restricted)
pnpm run generate:licenses   # Regenerate ThirdPartyNotices.txt
```

The `@wc-ai/cli` package publishes on its own, also only with approval. Bump `version` in `packages/cli/package.json` and add a `packages/cli/CHANGELOG.md` entry, then push a `cli-v*` tag. By hand, publish with pnpm, never npm, so the `workspace:` link is rewritten, the README is embedded and `prepack` bundles `dist/wcai.mjs`:

```
pnpm --filter @wc-ai/cli publish --dry-run   # check the tarball first
pnpm --filter @wc-ai/cli publish             # restricted
```

## Architecture Overview

### Core Components

- **`src/extension.ts`** — Activation entry point. Initializes logging, configuration, and the container, and registers commands and views.
- **`src/container.ts`** — Service-locator container managing all services and providers.
- **`src/mcp/definition-provider.ts`** — Implements VS Code 1.101+'s `McpServerDefinitionProvider`, returning a stdio server per local workspace folder that runs the bundled CLI (`dist/wcai.mjs`) on the editor's Node.js. Changes to how the server is surfaced to VS Code go here.
- **`packages/cli/src/mcp.ts`** — The MCP server and its tools: `list_libraries`, `find_components`, `get_component`, `get_setup`, `get_usage`, `find_usages`. Tool changes go here, built on the project model in `packages/core`.
- **`src/cem/locator.ts`, `src/cem/reader.ts`, `src/cem/host.ts`** — The views' discovery and reading, through `@wc-ai/core` with a `workspace.fs` host, plus watchers that rerun discovery after installs and manifest changes.
- **`src/commands/`** — VS Code command implementations: manifest and component actions, tree refresh, _Find Component…_ (`components.ts`), _MCP Server Help_ (`mcp-information.ts`) and _Set Up Agents…_ (`mcp-install.ts`, which runs the CLI's `init` from `packages/cli/src/init.ts`), and _Clean Up Old Setup…_ (`mcp-clean-up.ts`, on `src/mcp/legacy.ts`).
- **`src/upgrade.ts`** — Records the version that ran, in local and synced global storage with separate keys for pre-releases, and shows a message once after an upgrade: the clean-up one only when `findOldItems` finds an old server. `src/upgrade.utils.ts` decides which.
- **`src/views/`, `src/views/nodes/`** — The Components view (`componentsView.ts`: libraries, their components and each component's API, import and usages, read through `@wc-ai/core`'s `Project`) and the Agents view (`agentsView.ts`: each agent's setup, from `agentStatus` in `packages/cli/src/init.ts`, and old servers outside the project, from `findOldUserItems` in `src/mcp/legacy.ts`).
- **`src/quickpicks/`** — Quick pick / input implementations (e.g., the component search).
- **`src/system/`** — Logging, configuration, decorators, Disposable/EventEmitter utilities, helpers.
- **`src/env/node/`** — Node-only platform implementations (`crypto`, `hrtime`, `platform`) imported via the `@env/` path alias. Prepares for a future browser/webworker target; today only `node` exists.

### Key Data Flow

1. Extension activates (triggered by a workspace containing `custom-elements.json` or `package.json`).
2. CEM files are discovered, parsed, and cached.
3. VS Code's MCP definition provider surfaces a stdio server per folder to consumers (Copilot Chat, etc.); VS Code starts it when a chat needs it.
4. The server, the bundled `wcai` CLI, discovers the folder's manifests itself and reads them fresh on each tool call.
5. The Components view shows each library and its components with include/exclude controls; `wcai.manifests.exclude` persists excludes, in the folder's `.vscode/settings.json` or, for one user, in user settings; `src/cem/excludes.ts` adds the levels up, folder by folder. Excludes apply to the view and to the MCP server: the definition provider passes them as `--exclude`, and the CLI also reads them from the project's `.vscode/settings.json`, for agents outside VS Code. `packages/core/src/exclude.ts` does the matching for both.

### Configuration

User-facing settings under the `wcai.*` namespace (declared in `package.json` `contributes.configuration`):

- `wcai.outputLevel` — Logging verbosity (`off`, `error`, `warn`, `info`, `debug`).
- `wcai.mcp.offline` — Whether the MCP server stays off jsDelivr. The CLI also reads it from `.vscode/settings.json` in the project folder and those above it, up to the top of its repository; the nearest value wins.
- `wcai.manifests.exclude` — Array of libraries to exclude, each a package name, a manifest's path relative to the project folder, or a manifest's URI.

### Build System

- Webpack 5 + `ts-loader`; Node.js target for the extension.
- TypeScript project references (`tsconfig.json` → `tsconfig.node.json`; `tsconfig.base.json` holds shared compiler options: `target: es2022`, `module: esnext`, `moduleResolution: Bundler`, `strict: true`, `experimentalDecorators: true`).
- Production build (`pnpm run bundle`) relies on webpack 5's default TerserPlugin (see "Preserved Invariants" re: `drop_debugger`).

## Coding Standards & Style Rules

### TypeScript

- `strict: true` in `tsconfig.base.json`; `recommendedTypeChecked` ESLint config.
- `any` is not currently blocked by ESLint (`no-explicit-any: 'off'`), but prefer specific types or `unknown` for new code; keep `any` at genuinely dynamic boundaries.
- Explicit return types for exported/public methods.
- Prefer `type` over `interface` for unions.
- `import type` is required for type-only imports (enforced via `@typescript-eslint/consistent-type-imports`).

### Imports

ESLint enforces `import/order` with groups — built-in → external → internal → parent → sibling → index — alphabetized case-insensitively, with no blank lines between groups.

- Use the `@env/` path alias for platform-specific code (see `src/env/node/`). Do not import from `src/env/node/` via a relative path.
- Omit the `.ts` extension in imports (`import/extensions` rule).
- No duplicate imports; `import/first` enforces hoisted imports.

### Naming Conventions

- **Classes**: PascalCase (no `I` prefix for interfaces).
- **Methods / variables**: camelCase.
- **Module-level constants**: camelCase (not SCREAMING_SNAKE_CASE).
- **Private members**: leading underscore permitted.
- **Files**: `camelCase.ts`; `kebab-case.ts` is acceptable where it matches existing siblings (e.g. `mcp-install.ts`); `camelCase.utils.ts` for closely-related utility pairs.
- **Folders**:
  - Models under a `models/` sub-folder.
  - Utilities under a `utils/` sub-folder.
  - Extension-host-only utilities under `utils/-webview/` (reserved pattern; no webviews exist yet).

### Code Structure

- **Single responsibility** — each service has a focused purpose.
- **Dependency injection** — services resolved through `Container`.
- **Event-driven** — `vscode.EventEmitter` for service-to-service communication.
- **Disposable pattern** — implement `vscode.Disposable` and register with the extension context or a parent disposable for cleanup.

### Decorators

Method and class decorators live in `src/system/decorators/`. TypeScript's `experimentalDecorators: true` is on.

| Decorator                 | File          | Purpose                                                                                              |
| ------------------------- | ------------- | ---------------------------------------------------------------------------------------------------- |
| `@command()`              | `command.ts`  | Class decorator for registering VS Code commands.                                                    |
| `@log()` / `@debug()` / … | `log.ts`      | Method decorators for scoped logging (args, result, timing). Configurable via `LogOptions`.          |
| `@memoize()`              | `memoize.ts`  | Caches return value on the instance. Caches rejected Promises too — invalidate explicitly if needed. |
| resolver decorators       | `resolver.ts` | Config/container resolution helpers.                                                                 |

### Error Handling

- Log with context via `Logger.error(err, 'Short message')`.
- Degrade gracefully for missing or malformed CEM files and for network/transport failures.
- Validate external input with schemas; MCP tool arguments and results are `zod` schemas in `packages/cli/src/mcp.ts`.

## Canonical Examples

When implementing something new, look at these files first:

| Task                     | Example File(s)                                                       |
| ------------------------ | --------------------------------------------------------------------- |
| Register a new MCP tool  | `packages/cli/src/mcp.ts` — existing `server.registerTool(...)` calls |
| Add a VS Code command    | `src/commands/mcp-information.ts`                                     |
| Manifest-related command | `src/commands/manifests-locate.ts`                                    |
| Tree view node           | `src/views/nodes/componentNodes.ts`                                   |
| Tree view provider       | `src/views/componentsView.ts`                                         |
| Quick pick / input       | `src/quickpicks/componentPicker.ts`                                   |
| Configuration read/write | `src/system/configuration.ts` + `wcai.*` schema in `package.json`     |
| Platform abstraction     | `src/env/node/` + `@env/` usage in `src/system/timing.ts`             |
| CEM discovery / parsing  | `src/cem/locator.ts`, `src/cem/reader.ts`                             |
| Decorator application    | `src/system/decorators/log.ts` + `@memoize()` in `src/container.ts`   |

## Critical Rules

Project-specific gotchas that don't fit "Working Style" or "Architecture":

### MCP

- MCP tool names are stable identifiers exposed to AI clients. Do not rename `list_libraries`, `find_components`, `get_component`, `get_setup`, `get_usage` or `find_usages` without treating it as a breaking change.
- The definition provider (`wcai.McpDefinitionProvider`) only says how to start the server; tool changes go in `packages/cli/src/mcp.ts` and reach VS Code through the bundle.
- Keep tool output bounded and structured: return `structuredContent` matching an `outputSchema`, plus the same JSON as text.

### CEM

- Handle missing or malformed `custom-elements.json` files gracefully — a broken manifest in one dependency must not break discovery for others.
- Respect the include/exclude filtering from `wcai.manifests.exclude`; do not re-resolve excluded URIs silently.

### Build

- `debugger;` statements are allowed in source but must only survive into production via Terser's default `drop_debugger`. Do not set a custom minimizer that breaks this.
- If you change `webpack.config.mjs`, confirm both `pnpm run build` and `pnpm run bundle` succeed and that `dist/extension.js` does not contain `debugger`.

### Settings

- New settings must live under `wcai.*`, declared in `package.json` `contributes.configuration`, and exposed via `src/system/configuration.ts`.
- Do not read settings directly via `vscode.workspace.getConfiguration` inside feature code if a typed accessor already exists.

## Commit & Branch Conventions

### Commit Messages

- Use present-tense third-person verbs ending in `-s`: `Fixes`, `Updates`, `Improves`, `Adds`, `Removes`, `Refactors`.
- Reference issues with `#123` syntax.
- Keep the first line under 72 characters.
- Update `CHANGELOG.md` for user-visible changes (features, fixes, breaking changes), following the existing format.

### Branches

- Feature branches from `main`.
- Prefix with type: `feature/`, `bug/`, `debt/`.
- Descriptive names, optionally with issue number: `feature/natural-language-search`, `bug/#42-cem-cache-invalidation`.

### Code Review

- Verify `pnpm run lint`, `pnpm run format:check`, and `pnpm run bundle` all pass.
- Confirm no branch-owned issues remain (Rule #8).
- Confirm `CHANGELOG.md` is updated for user-visible changes.

## Working Documents

- **Ephemeral planning, spec, summary, and review documents** authored by contributors (human or AI) must be written to the `.work/` folder at the repo root, which is gitignored.
- **`docs/`** is reserved for long-lived, user-facing documentation only.
- **Do not create new top-level `*.md` files** (e.g. `SETUP.md`, `NOTES.md`) or summaries of agent actions without being asked. The existing top-level docs — `README.md`, `CHANGELOG.md`, `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, `AGENTS.md` — are the only ones that belong at the root.

---

**These guidelines are working if:** diffs are smaller, unrequested changes disappear, and questions arrive _before_ implementation rather than after a broken commit.
