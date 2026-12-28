import { lm } from 'vscode';
import { getHostAppName } from './vscode';

export async function supportsMcpDefinitionProvider(hostAppName?: string): Promise<boolean> {
  hostAppName ??= await getHostAppName();

  // TODO: Kiro supports MCP definition provider, but doesn't appear in its MCP list, so ignore it for now
  if (hostAppName === 'kiro') return false;

  return lm.registerMcpServerDefinitionProvider != null;
}
