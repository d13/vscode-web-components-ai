import { lm } from 'vscode';
import { getHostAppName } from './vscode';

export async function supportsMcpDefinitionProvider(hostAppName?: string): Promise<boolean> {
  hostAppName ??= await getHostAppName();

  // TODO: Kiro supports MCP definition provider, but doesn't appear in its MCP list, so ignore it for now
  if (hostAppName === 'kiro') return false;

  // Devin Desktop and Grok Build, whose app still calls itself Cursor, have the API, but it does nothing
  if (hostAppName === 'devin-desktop' || hostAppName === 'cursor') return false;

  // Positron has the API, but no chat that uses it since 2026.12
  if (hostAppName === 'positron') return false;

  return lm.registerMcpServerDefinitionProvider != null;
}
