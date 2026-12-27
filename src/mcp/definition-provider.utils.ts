import type { McpServerDefinitionProvider, Disposable } from 'vscode';
import type { Container } from '../container';
import { supportsMcpDefinitionProvider } from '../system/mcp';

export async function getDefinitionProviders(
  container: Container,
): Promise<(McpServerDefinitionProvider & Disposable)[] | undefined> {
  if (!(await supportsMcpDefinitionProvider())) return undefined;

  // Host-gated dynamic import: definition-provider references `McpStdioServerDefinition`
  // as a runtime value, which may be absent on non-VS-Code hosts (e.g. Cursor, Kiro)
  // that declare engine compatibility but do not ship the MCP definition-provider API.
  // Loading it lazily avoids evaluating that module on unsupported hosts.
  const mcpModule = await import(/* webpackChunkName: "mcp" */ './definition-provider');

  return [new mcpModule.McpDefinitionProvider(container)];
}
