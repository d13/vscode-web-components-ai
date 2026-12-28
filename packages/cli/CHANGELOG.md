# Changelog

All notable changes to `@wc-ai/cli` are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this package uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- `--exclude <manifest>` leaves a library out of every command and MCP tool, by package name or by its manifest's path or URI. Repeat it for more.
- Reads `wcai.manifests.exclude` from the project's `.vscode/settings.json`, so libraries excluded there are left out too.

### Changed

- `wcai init` removes the entries that version 1.2.1 of the VS Code extension had people add (`mcp-wcai-http`, `mcp-wcai-sse`, or any at the address in the project's `wcai.mcp.port` and `wcai.mcp.host` settings) from the configs it writes, and says so. The server they point at is gone.

### Fixed

- npm shows this package's README, which 0.1.0 and 0.1.1 were published without.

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
