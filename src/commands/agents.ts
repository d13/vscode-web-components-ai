import type { Container } from '../container';
import { executeCoreCommand } from '../system/command';
import { command } from '../system/decorators/command';
import { AgentNode, LegacyEntryNode } from '../views/agentsView';
import { CommandBase } from './base';

@command()
export class RefreshAgentsCommand extends CommandBase {
  constructor(container: Container) {
    super(container, 'wcai.views.agents.refresh');
  }

  execute() {
    return this.container.agentsView.refresh();
  }
}

@command()
export class OpenAgentConfigCommand extends CommandBase {
  constructor(container: Container) {
    super(container, 'wcai.views.agents.openConfig');
  }

  execute(node: AgentNode | LegacyEntryNode) {
    const agent = node instanceof LegacyEntryNode ? node.agent : node;
    if (agent instanceof AgentNode) void executeCoreCommand('vscode.open', agent.configUri);
  }
}
