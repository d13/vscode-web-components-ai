//@ts-check
/** @typedef {import('webpack').Configuration} WebpackConfig **/

import CopyPlugin from 'copy-webpack-plugin';
import path from 'path';
import { fileURLToPath } from 'url';
import webpack from 'webpack';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/**
 * @param {{ analyzeBundle?: boolean; analyzeDeps?: boolean; esbuild?: boolean; skipLint?: boolean } | undefined } env
 * @param {{ mode: 'production' | 'development' | 'none' | undefined }} argv
 * @returns { WebpackConfig[] }
 */
export default function (env, argv) {
  const mode = argv.mode || 'none';

  env = {
    analyzeBundle: false,
    analyzeDeps: false,
    esbuild: true,
    skipLint: false,
    ...env,
  };

  return [
    getExtensionConfig('node', mode, env),
    getCliConfig(mode),
    getCliConfig(mode, 'package'),
    // getWebviewsConfig(mode, env),
  ];
}

/**
 * @param { 'node' | 'webworker' } target
 * @param { 'production' | 'development' | 'none' } mode
 * @param {{ analyzeBundle?: boolean; analyzeDeps?: boolean; esbuild?: boolean; skipLint?: boolean }} env
 * @returns { WebpackConfig }
 */
function getExtensionConfig(target = 'node', mode = 'none', env) {
  const tsConfigPath = path.join(__dirname, 'tsconfig.node.json');

  /** @type WebpackConfig */
  const extensionConfig = {
    name: `extension:${target}`,
    target: target,
    mode: mode,
    devtool: mode === 'production' ? false : 'source-map',
    entry: './src/extension.ts',
    output: {
      chunkFilename: '[name].js',
      filename: 'extension.js',
      libraryTarget: 'commonjs2',
      path: path.resolve(__dirname, 'dist'),
    },
    externals: {
      vscode: 'commonjs vscode',
    },
    resolve: {
      alias: {
        '@env': path.join(__dirname, 'src', 'env', 'node'),
        '@wc-ai/core$': path.join(__dirname, 'packages', 'core', 'src', 'index.ts'),
        '@wc-ai/cli/init$': path.join(__dirname, 'packages', 'cli', 'src', 'init.ts'),
      },
      extensionAlias: {
        '.js': ['.ts', '.js'],
      },
      mainFields: ['module', 'main'],
      extensions: ['.ts', '.js', '.json'],
    },
    module: {
      rules: [
        {
          test: /\.ts$/,
          include: [
            path.join(__dirname, 'src'),
            path.join(__dirname, 'packages', 'core', 'src'),
            path.join(__dirname, 'packages', 'cli', 'src', 'init.ts'),
          ],
          exclude: /\.d\.ts$/,
          use: [
            {
              loader: 'ts-loader',
              options: {
                configFile: tsConfigPath,
              },
            },
          ],
        },
      ],
    },
    infrastructureLogging:
      mode === 'production'
        ? undefined
        : {
            level: 'log', // enables logging required for problem matchers
          },
  };

  return extensionConfig;
}

/**
 * Bundles the `wcai` CLI, with the core and its dependencies, into one `wcai.mjs`: in `dist/` for
 * the extension to run as its stdio MCP server, or in `packages/cli/dist/` as the published bin.
 * Type checking happens in the package builds, so this only transpiles.
 * @param { 'production' | 'development' | 'none' } mode
 * @param { 'extension' | 'package' } target
 * @returns { WebpackConfig }
 */
function getCliConfig(mode = 'none', target = 'extension') {
  /** @type WebpackConfig */
  const cliConfig = {
    name: target === 'package' ? 'cli:package' : 'cli:node',
    target: 'node',
    mode: mode,
    devtool: mode === 'production' ? false : 'source-map',
    entry: './packages/cli/src/cli.ts',
    experiments: {
      outputModule: true,
    },
    output: {
      filename: 'wcai.mjs',
      chunkFormat: 'module',
      module: true,
      library: { type: 'module' },
      path: target === 'package' ? path.resolve(__dirname, 'packages', 'cli', 'dist') : path.resolve(__dirname, 'dist'),
      clean: target === 'package',
    },
    plugins:
      target === 'package'
        ? [new webpack.BannerPlugin({ banner: '#!/usr/bin/env node', raw: true, entryOnly: true })]
        : [],
    resolve: {
      alias: {
        '@wc-ai/core$': path.join(__dirname, 'packages', 'core', 'src', 'index.ts'),
      },
      extensionAlias: {
        '.js': ['.ts', '.js'],
      },
      extensions: ['.ts', '.js', '.json'],
    },
    module: {
      parser: {
        javascript: { importMeta: false, url: false },
      },
      rules: [
        {
          test: /\.ts$/,
          include: [path.join(__dirname, 'packages', 'cli', 'src'), path.join(__dirname, 'packages', 'core', 'src')],
          exclude: /\.d\.ts$/,
          use: [
            {
              loader: 'ts-loader',
              options: {
                configFile: path.join(__dirname, 'packages', 'cli', 'tsconfig.json'),
                compilerOptions: { rootDir: path.join(__dirname, 'packages') },
                transpileOnly: true,
              },
            },
          ],
        },
      ],
    },
  };

  return cliConfig;
}

/**
 * @param { 'production' | 'development' | 'none' } mode
 * @param {{ analyzeBundle?: boolean; analyzeDeps?: boolean; esbuild?: boolean; skipLint?: boolean }} env
 * @returns { WebpackConfig }
 */
function getWebviewsConfig(mode = 'none', env) {
  const basePath = path.join(__dirname, 'src', 'webviews', 'apps');
  const tsConfigPath = path.join(basePath, 'tsconfig.json');

  /** @type WebpackConfig['plugins'] | any */
  const plugins = [
    new CopyPlugin({
      patterns: [
        {
          from: path.posix.join(
            __dirname.replace(/\\/g, '/'),
            'node_modules',
            '@vscode',
            'codicons',
            'dist',
            'codicon.ttf',
          ),
          to: path.posix.join(__dirname.replace(/\\/g, '/'), 'dist', 'webviews'),
        },
        {
          from: path.posix.join(basePath.replace(/\\/g, '/'), '*.css'),
          to: path.posix.join(__dirname.replace(/\\/g, '/'), 'dist', 'webviews'),
        },
      ],
    }),
  ];

  /** @type WebpackConfig */
  const webviewsConfig = {
    name: 'webviews',
    target: 'web',
    mode: mode,
    devtool: mode === 'production' ? false : 'source-map',
    context: basePath,
    entry: {
      // todos: './todos/index.ts',
    },
    output: {
      chunkFilename: '[name].js',
      filename: '[name].js',
      libraryTarget: 'module',
      path: path.join(__dirname, 'dist', 'webviews'),
      publicPath: '#{root}/dist/webviews/',
    },
    experiments: {
      outputModule: true,
    },
    resolve: {
      alias: {
        '@env': path.resolve(__dirname, 'src', 'env', 'browser'),
      },
      modules: [basePath, 'node_modules'],
      extensions: ['.ts', '.js', '.json'],
    },
    module: {
      rules: [
        {
          test: /\.m?js/,
          resolve: { fullySpecified: false },
        },
        {
          test: /\.ts$/,
          include: path.join(__dirname, 'src'),
          exclude: /\.d\.ts$/,
          use: [
            {
              loader: 'ts-loader',
              options: {
                configFile: tsConfigPath,
              },
            },
          ],
        },
      ],
    },
    plugins,
    infrastructureLogging:
      mode === 'production'
        ? undefined
        : {
            level: 'log', // enables logging required for problem matchers
          },
  };

  return webviewsConfig;
}
