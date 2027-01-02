//@ts-check
/** @typedef {import('webpack').Configuration} WebpackConfig **/

import CopyPlugin from 'copy-webpack-plugin';
import fs from 'fs';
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
        '@wc-ai/cli/folders$': path.join(__dirname, 'packages', 'cli', 'src', 'folders.ts'),
        '@wc-ai/cli/init$': path.join(__dirname, 'packages', 'cli', 'src', 'init.ts'),
        '@wc-ai/cli/legacy$': path.join(__dirname, 'packages', 'cli', 'src', 'legacy.ts'),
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
            ...['folders.ts', 'init.ts', 'jsonc.ts', 'legacy.ts'].map(file =>
              path.join(__dirname, 'packages', 'cli', 'src', file),
            ),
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
    plugins: [
      new ThirdPartyNoticesPlugin('wcai-third-party-notices.txt'),
      ...(target === 'package'
        ? [new webpack.BannerPlugin({ banner: '#!/usr/bin/env node', raw: true, entryOnly: true })]
        : []),
    ],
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
 * Writes the name, version, license and license text of every package from `node_modules` that a
 * bundle contains, so the bundle can ship with the notices its licenses require.
 */
class ThirdPartyNoticesPlugin {
  /** @param {string} filename */
  constructor(filename) {
    this.filename = filename;
  }

  /** @param {import('webpack').Compiler} compiler */
  apply(compiler) {
    compiler.hooks.thisCompilation.tap('ThirdPartyNoticesPlugin', compilation => {
      compilation.hooks.processAssets.tap(
        { name: 'ThirdPartyNoticesPlugin', stage: webpack.Compilation.PROCESS_ASSETS_STAGE_ADDITIONAL },
        () => {
          /** @type {Set<string>} */
          const packageDirs = new Set();
          const visit = (/** @type {any} */ module) => {
            if (module.modules) module.modules.forEach(visit);
            if (typeof module.resource !== 'string') return;

            const match = /^(.*[/\\]node_modules[/\\](?:@[^/\\]+[/\\])?[^/\\]+)[/\\]/.exec(module.resource);
            if (match) packageDirs.add(match[1]);
          };
          for (const module of compilation.modules) visit(module);

          /** @type {Map<string, string>} */
          const notices = new Map();
          for (const dir of packageDirs) {
            const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
            const id = `${pkg.name}@${pkg.version}`;
            if (notices.has(id)) continue;

            const licenseFile = fs.readdirSync(dir).find(f => /^(licen[cs]e|copying)(\.|$)/i.test(f));
            const license = typeof pkg.license === 'string' ? pkg.license : (pkg.license?.type ?? 'UNKNOWN');
            const text = licenseFile
              ? fs.readFileSync(path.join(dir, licenseFile), 'utf8').trim()
              : `No license file in the package; package.json gives the license as ${license}.`;
            notices.set(id, `${id} (${license})\n\n${text}`);
          }

          const body = [...notices.keys()]
            .sort()
            .map(id => notices.get(id))
            .join(`\n\n${'-'.repeat(72)}\n\n`);
          const header = 'This bundle includes the following third-party software, under the licenses below.\n\n';
          compilation.emitAsset(this.filename, new webpack.sources.RawSource(`${header}${body}\n`));
        },
      );
    });
  }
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
