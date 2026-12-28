---
name: live-inspect
description: Use to check the extension in a real, running VS Code: that it activates, what the Components and Agents views show, that commands such as Set Up Agents… work, and that the MCP server is registered. Drives the vscode-inspector MCP server (scripts/mcp-vscode-server.mjs, copied from GitLens), which launches VS Code with this extension loaded and exposes screenshot, click, type, DOM, command and extension-host evaluate tools.
---

# /live-inspect — check the extension in a running VS Code

`scripts/mcp-vscode-server.mjs` is GitLens's `vscode-inspector` MCP server, copied unchanged (MIT; see `scripts/GITLENS-LICENSE.txt`). It launches VS Code through Playwright with this extension loaded from the working tree and keeps one session open for many calls. `.mcp.json` registers it, so Claude Code started in this repo has its tools as `mcp__vscode-inspector__*`. `.vscode-agent.json` holds this extension's defaults: its ID, build command and settings (Workspace Trust off, MCP autostart off).

## Launch

Build first (`pnpm run bundle`, or `pnpm run build` for a development build), then:

```
launch { workspace_path: "/path/to/a/project/with/web/components" }
```

- With no `workspace_path`, VS Code opens this repo, which has no web components of its own. Point it at a project that has some, such as a scratch folder with `@awesome.me/webawesome` installed.
- The evaluator bridge (`evaluate`) needs `tests/e2e/runner/dist`, built by `pnpm run build:e2e-runner`. The server builds it if it's missing. Without it, `launch { with_evaluator: false }` still gives the UI tools.
- `read_logs { pattern }` matches a plain substring, not a regex.
- After changing extension code, `teardown` and `launch` again. `rebuild_and_reload` restarts the extension host, but the evaluator bridge doesn't survive it.

## What to check

| Check                        | How                                                                                                                                                                                                                |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| The extension activated      | `evaluate { expression: "vscode.extensions.getExtension('d13.vscode-web-components-ai').isActive" }`                                                                                                               |
| The Components view          | `execute_command { command: "workbench.view.extension.web-components-ai" }`, then `aria_snapshot { selector: ".pane-body" }`                                                                                       |
| MCP Server Information       | `execute_command { command: "wcai.mcp.showInformation" }`, then `inspect_dom { selector: ".notification-toast-container .notification-list-item-message, .notification-toast-container .monaco-button" }`          |
| Set Up Agents…               | `execute_command { command: "wcai.mcp.install" }`, `aria_snapshot { selector: ".quick-input-widget" }` to see which agents are ticked, `press_key { key: "Enter" }`, then check the files written in the workspace |
| The MCP server is registered | `execute_command { command: "workbench.mcp.listServer" }`, then `aria_snapshot { selector: ".quick-input-widget" }`; "Web Component AI Tools" should be listed                                                     |
| Errors                       | `read_console { level: "error" }`. Errors from `AgentHostCustomizationMarketplace` come from VS Code, not this extension.                                                                                          |

Prefer text over screenshots: `aria_snapshot`, `inspect_dom` and `evaluate` answer most questions. Use `screenshot { save_path }` when the look itself is the question.

## Limits

- **Starting the MCP server needs chat.** VS Code 1.151 refuses to start any MCP server, this one or another, until a chat message has been sent: "Cannot start an MCP server before the session runtime has been created." So check registration through **MCP: List Servers**, and check the server itself through the CLI tests (`pnpm test`), which drive it with the MCP SDK client.
- **Copilot needs a signed-in session.** The default session is a throwaway profile, signed out. Copilot Chat is built into VS Code, so there's no extension to copy in. See "Test with Copilot" below.
- GitLens-only tools (`set_account`, `sign_in`) don't apply to this extension.

## Test with Copilot

A persisted session keeps a GitHub sign-in between launches, under `.vscode-test/agent-sessions/<name>/` (git-ignored).

1. Its profile path must stay under macOS's 103-character socket limit, so launch through a short symlink to the repo: `ln -sfn "$PWD" /tmp/wcai`.
2. Launch without the bridge, because test mode refuses the dialogs sign-in uses: `launch { extension_path: "/tmp/wcai", workspace_path: "<project>", session: "copilot", with_evaluator: false }`.
3. The first time, open chat with `execute_command { command: "workbench.action.chat.open" }` and have a person click **Sign In** in the Chat panel. Later launches of the same session are already signed in.
4. Send a request that doesn't mention the tools: `click { selector: ".auxiliarybar .interactive-input-part .monaco-editor" }`, then `type_text { text: "Add a confirmation dialog …", press_enter: true }`.
5. Wait, then expand the finished run with `click { selector: ".auxiliarybar .monaco-button:has-text('Completed')" }` and list its steps with `inspect_dom { selector: ".auxiliarybar .chat-tool-invocation-part", max_results: 60 }`. Calls to this extension's tools show as "Web Component AI Tools (MCP Server)". Then read the files Copilot changed.

VS Code starts the MCP server when the first message is sent; `read_logs { pattern: "Web Component AI Tools" }` shows it reach `connected (ready)`. With manual permissions, Copilot asks before the first call to each tool, this extension's read-only ones included: `click { selector: ".auxiliarybar .monaco-button:has-text('Allow Once'):visible" }` for each. Leave `chat.tools.global.autoApprove` off, since it approves every tool, terminal commands included.
