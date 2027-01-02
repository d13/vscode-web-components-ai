import Module from 'node:module';
import { join } from 'node:path';
import { vscode } from './vscode';

// The extension's imports that webpack resolves: `vscode` to the stand-in, and the aliases to the compiled sources.
const out = join(__dirname, '..', '..', '..');
const aliases: Record<string, string> = {
  '@wc-ai/core': join(out, 'packages', 'core', 'src', 'index.js'),
  '@wc-ai/cli/folders': join(out, 'packages', 'cli', 'src', 'folders.js'),
  '@wc-ai/cli/init': join(out, 'packages', 'cli', 'src', 'init.js'),
  '@wc-ai/cli/legacy': join(out, 'packages', 'cli', 'src', 'legacy.js'),
};
const loader = Module as unknown as {
  _load(request: string, ...rest: unknown[]): unknown;
  _resolveFilename(request: string, ...rest: unknown[]): string;
};
const { _load: load, _resolveFilename: resolveFilename } = loader;
loader._load = (request, ...rest) => (request === 'vscode' ? vscode : load.call(Module, request, ...rest));
loader._resolveFilename = (request, ...rest) => {
  const target = request.startsWith('@env/')
    ? join(out, 'src', 'env', 'node', request.slice('@env/'.length))
    : (aliases[request] ?? request);
  return resolveFilename.call(Module, target, ...rest);
};
