# Changelog

All notable changes to `@wc-ai/cli` are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this package uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.1.0]

First release.

### Added

- `wcai mcp`: an MCP server on stdio with `list_libraries`, `find_components`, `get_component`, `get_setup`, `get_usage` and `find_usages`, for MCP 2026-07-28 and 2025-era clients.
- `wcai list`, `search`, `get`, `setup` and `usage`, with `--json`.
- `wcai init`: adds the server to Claude Code, Cursor, Codex, Gemini CLI and Kiro project configs, and writes an `AGENTS.md` block.
- Manifests of dependencies that aren't installed are read from jsDelivr; `--offline` or `WCAI_OFFLINE=1` turns this off.
