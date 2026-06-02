import { ConfigurationTarget } from 'vscode';
import type { Container } from '../container';
import { configuration } from '../system/configuration';
import { command } from '../system/decorators/command';
import { CommandBase } from './base';

@command()
export class McpStartCommand extends CommandBase {
  constructor(private readonly _container: Container) {
    super(_container, 'wcai.mcp.start');
  }

  async execute() {
    await this._container.mcp.start();
  }
}

@command()
export class McpStopCommand extends CommandBase {
  constructor(private readonly _container: Container) {
    super(_container, 'wcai.mcp.stop');
  }

  async execute() {
    await this._container.mcp.stop();
  }
}

@command()
export class McpStatusBarShowCommand extends CommandBase {
  constructor(container: Container) {
    super(container, 'wcai.mcp.statusBar.show');
  }

  async execute() {
    await configuration.update('mcp.statusBar.enabled', true, ConfigurationTarget.Global);
  }
}

@command()
export class McpStatusBarHideCommand extends CommandBase {
  constructor(container: Container) {
    super(container, 'wcai.mcp.statusBar.hide');
  }

  async execute() {
    await configuration.update('mcp.statusBar.enabled', false, ConfigurationTarget.Global);
  }
}
