# Web Component AI Tools

Supercharge your AI coding assistants with web component information from your workspace and dependencies. Generate accurate component code using your actual custom elements, properties, and APIs.

![Copilot chat adding a confirmation dialog to index.html. It used the extension's tools to find, look up and check Web Awesome components, and wrote the wa-dialog and wa-button markup highlighted in the editor.](docs/images/chat.png)

## 🚀 Benefits

- **Accelerate UI development** by facilitating AI agents to build using your custom elements and web component libraries
- **Expose documentation** of your web components and libraries through AI chat

## ✨ Features

### 🔍 **Automatic Component Discovery**

- Discovers components from both local code and installed packages
- Scans your workspace for `custom-elements.json` manifest files
- Analyzes `package.json` files to find component libraries in dependencies
- No manifest for your own components yet? See [how to generate one](https://github.com/d13/vscode-web-components-ai/blob/main/docs/configure-mcp.md#describe-your-own-components)

### 🧭 **Components and Agents Views**

- Browse every library and component in the **Components** view: each component's import, attributes, properties, events, slots and CSS API, and where your project already uses it
- Search every library with **Find Component…**, by name or by need, so "modal" finds dialogs
- Copy a component's import, open its documentation, insert it at the cursor, or ask chat about it
- See which agents are set up to use the MCP server in the **Agents** view, and remove old 1.2.1 entries left in their configs with **Clean Up Old Setup…**

<img src="docs/images/components-view.png" width="500" alt="The Components view listing the project's own file-card component and Web Awesome's 81 components. wa-badge is open to its import, its attributes, properties, slots and CSS, and the three places the project uses it.">

### 📡 **Model Context Protocol Server**

- Registers an MCP server for each project folder with your editor's AI chat, where the editor supports it, with nothing to start or configure
- Sets up other agents, such as Claude Code, Grok Build (formerly Cursor), Codex, Gemini CLI and Kiro, with **Set Up Agents…**
- Reads manifests at the versions you have installed. For dependencies that aren't installed yet, the MCP server reads them from the [jsDelivr](https://www.jsdelivr.com/) CDN, which sees those dependencies' names. Turn on `wcai.mcp.offline` to stop that

### 🤖 **AI Assistant Integration**

- Compatible with Copilot, Grok Build (formerly Cursor), Devin Desktop (formerly Windsurf), Claude Code, and other MCP-enabled AI tools
- Provides rich component context for accurate code generation
- Enables AI assistants to understand your specific component APIs

### 🛠️ **Powerful Component Tools**

- **Find components** for a need, such as a modal dialog, best matches first
- **Get a component's API**: attributes, properties, methods, events, slots and CSS, only the parts needed
- **Get the import** that loads a component, checked against the installed package
- **See how it's used**: the library's own examples and where your project already uses it

## 🚀 Getting Started

### Installation

Install this extension by clicking `Install` on the banner above, or from the Extensions side bar in your editor by searching for `d13.vscode-web-components-ai`.

> Needs VS Code 1.101.0 or higher, or an editor based on it.

> The extension runs only in trusted workspaces, because it reads your project's files and runs the MCP server. If your editor opens a folder in Restricted Mode, trust it from the banner or with **Workspaces: Manage Workspace Trust** in the command palette.

### AI Assistant Integration

In VS Code, the extension registers the MCP server with AI chat automatically. Run `MCP: List Servers` in the command palette to see it. In editors where the extension can't register the server, such as Grok Build and Devin Desktop, set up the editor's own agent as below.

To use it with other agents, run **Set Up Agents…** from the Agents view or the command palette, or run `npx -y @wc-ai/cli init` in your project. Other agents run the server from [`@wc-ai/cli`](https://www.npmjs.com/package/@wc-ai/cli), which needs Node.js 22 or later. See the **[Integrating with the MCP Server](https://github.com/d13/vscode-web-components-ai/blob/main/docs/configure-mcp.md)** guide for Claude Code, Grok Build, Codex, Gemini CLI, Kiro, Devin Desktop, Cline and more.

<img src="docs/images/set-up-agents.png" width="500" alt="The Set Up Agents list of Claude Code, Grok Build (formerly Cursor), Codex, Gemini CLI and Kiro, each with its config file. Claude Code and Grok Build are ticked because the project already uses them.">

Agents can ask before each tool call, although the tools only read. See [how to allow them all](https://github.com/d13/vscode-web-components-ai/blob/main/docs/configure-mcp.md#allow-the-tools-without-asking).

> Have questions or concerns? Let's talk directly through the [GitHub Discussions page](https://github.com/d13/vscode-web-components-ai/discussions). Having a positive experience? Feel free to [write a review](https://marketplace.visualstudio.com/items?itemName=d13.vscode-web-components-ai&ssr=false#review-details).

## 🛠️ Available Tools

### MCP Tools

- **`find_components`**: Components matching a need, such as "modal dialog", best matches first
- **`get_component`**: A component's attributes, properties, methods, events, slots and CSS API, only the sections asked for
- **`get_setup`**: The import that loads the component, checked against the installed package, and its version
- **`get_usage`**: The library's own examples, the components it uses, its docs link, and where the project uses it
- **`find_usages`**: Every place the project uses a component, by file and line
- **`list_libraries`**: The libraries the project can use, with their component counts

The extension also gives Copilot a `web-components` skill that tells it when to use these tools.

## 🤝 Community

### Discussions & Feedback

If you have any questions or want to share your experiences, please join-in on our [GitHub Discussions page](https://github.com/d13/vscode-web-components-ai/discussions).

### Issues & Feature Requests

If you encounter any issues or have feature requests, please report them on the [GitHub Issues page](https://github.com/d13/vscode-web-components-ai/issues).

### Contributing

We welcome contributions! Please see our [Contributing Guide](https://github.com/d13/vscode-web-components-ai/blob/main/CONTRIBUTING.md) for more information.

## 🔗 Related Projects

- [Custom Elements Manifest](https://custom-elements-manifest.open-wc.org/) - Standard for describing custom elements
- [Model Context Protocol](https://modelcontextprotocol.io/) - Protocol for AI assistant integrations
- [Web Components Toolkit](https://wc-toolkit.com/) - Utilities for working with Custom Elements Manifests

## 📝 License

See [LICENSE](LICENSE) file for details.
