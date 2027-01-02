import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const cli = fileURLToPath(new URL('../../dist/wcai.mjs', import.meta.url));

/** Logs each request, and each file or folder read or looked for. */
const spy = (log: string) => `import { appendFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
for (const name of ['readdir', 'readFile', 'stat']) {
  const real = fs[name];
  fs[name] = (path, ...rest) => {
    appendFileSync(${JSON.stringify(log)}, name + ' ' + String(path).replaceAll('\\\\', '/') + '\\n');
    return real(path, ...rest);
  };
}
syncBuiltinESMExports();
globalThis.fetch = async url => {
  appendFileSync(${JSON.stringify(log)}, 'fetch ' + url + '\\n');
  return new Response('', { status: 404 });
};`;

describe('a package of a monorepo, used on its own', () => {
  let home: string;
  let env: Record<string, string>;
  const ui = { name: '@acme/ui', version: '1.0.0', customElements: 'custom-elements.json' };
  const cem = {
    modules: [
      {
        kind: 'javascript-module',
        path: 'acme-card.js',
        declarations: [{ kind: 'class', name: 'AcmeCard', tagName: 'acme-card', customElement: true }],
      },
    ],
  };
  const lock = {
    packages: { 'node_modules/@acme/ui': { version: '1.0.0', resolved: 'https://npm.acme.example/ui.tgz' } },
  };
  const put = async (path: string, content: unknown) => {
    await mkdir(dirname(join(home, path)), { recursive: true });
    await writeFile(join(home, path), typeof content === 'string' ? content : JSON.stringify(content));
  };
  const install = async (at: string) => {
    await put(`${at}node_modules/@acme/ui/package.json`, ui);
    await put(`${at}node_modules/@acme/ui/custom-elements.json`, cem);
    await put(`${at}node_modules/@acme/ui/acme-card.js`, '');
  };

  /** The home folder is a git repository with its own install, as some people's dotfiles are. */
  beforeEach(async () => {
    home = await realpath(await mkdtemp(join(tmpdir(), 'wcai-monorepo-')));
    await put('.git/HEAD', '');
    await put('package.json', { workspaces: ['**'] });
    await install('');
    await put('package-lock.json', { packages: {} });
    await put('repo/packages/app/package.json', { name: 'app', dependencies: { '@acme/ui': '^1.0.0' } });
    await put('spy.mjs', spy(join(home, 'log')));
    await put('log', '');
    env = { ...(process.env as Record<string, string>), WCAI_OFFLINE: '', CLAUDE_PROJECT_DIR: '' };
    Object.assign(env, { HOME: home, USERPROFILE: home });
  });
  afterEach(() => rm(home, { recursive: true, force: true }));

  const run = (folder: string, ...args: string[]) =>
    spawnSync(process.execPath, ['--import', pathToFileURL(join(home, 'spy.mjs')).href, cli, ...args], {
      cwd: join(home, folder),
      encoding: 'utf8',
      env,
    });
  const logged = async () => (await readFile(join(home, 'log'), 'utf8')).replaceAll(home.replaceAll('\\', '/'), '~');

  it('uses what is installed at the top of the repository', async () => {
    await put('repo/.git/HEAD', '');
    await install('repo/');
    const { libraries, uninstalledFolders } = JSON.parse(run('repo/packages/app', 'list', '--json').stdout) as {
      libraries: { manifest: string }[];
      uninstalledFolders: string[];
    };
    const manifest = join('..', '..', 'node_modules', '@acme', 'ui', 'custom-elements.json');
    assert.deepEqual(
      libraries.map(l => l.manifest),
      [manifest],
    );
    assert.deepEqual(uninstalledFolders, []);
    assert.match(run('repo/packages/app', 'setup', 'acme-card').stdout, /import '@acme\/ui\/acme-card\.js';/);
    assert.match(run('repo/packages/app', 'list', '--exclude', manifest).stdout, /No Custom Elements Manifests/);
  });

  it("doesn't look up a private package, and says why it's missing", async () => {
    await put('repo/.git/HEAD', '');
    await put('repo/package-lock.json', lock);
    const { stderr } = run('repo/packages/app', 'get', 'acme-card');
    assert.match(
      stderr,
      /Not all of this project's dependencies are installed.*`package-lock\.json` doesn't show as public aren't looked up/,
    );
    assert.doesNotMatch(await logged(), /^fetch/m);
  });

  it("follows the nearest wcai.mcp.offline, up to the repository's top", async () => {
    const ui = 'https://cdn.jsdelivr.net/npm/@acme/ui@%5E1.0.0/package.json';
    const settings = (value: unknown) => (value === undefined ? '{}' : `{ "wcai.mcp.offline": ${String(value)}, }`);
    await put('repo/.git/HEAD', '');
    await put('.vscode/settings.json', settings(true));
    const cases: [app: string, packages: string, root: string, isLookedUp: boolean, note?: RegExp][] = [
      [settings(undefined), settings(undefined), settings(undefined), true],
      [settings(undefined), settings(undefined), settings(true), false, /Offline mode/],
      [settings(undefined), settings(true), settings(false), false, /Offline mode/],
      [settings(false), settings(undefined), settings(true), true],
      [settings(true), settings(undefined), settings(false), false, /Offline mode/],
      [settings(null), settings(undefined), settings(true), false, /Offline mode/],
      [settings(undefined), settings(undefined), '{ broken', false, /\.\.[\\/]\.\.[\\/]\.vscode.*couldn't be read/],
      [settings(undefined), '{ broken', settings(false), false, /\.\.[\\/]\.vscode.*couldn't be read/],
      [settings(false), '{ broken', settings(true), true],
    ];
    for (const [app, packages, root, isLookedUp, note] of cases) {
      await put('repo/packages/app/.vscode/settings.json', app);
      await put('repo/packages/.vscode/settings.json', packages);
      await put('repo/.vscode/settings.json', root);
      await put('log', '');
      const { stderr } = run('repo/packages/app', 'get', 'acme-card');
      const message = JSON.stringify([app, packages, root]);
      assert.equal((await logged()).includes(`fetch ${ui}`), isLookedUp, message);
      if (note != null) assert.match(stderr, note, message);
    }
  });

  it("doesn't read the real home folder when HOME points elsewhere", async () => {
    const asUser = (homedir: string) => `import os from 'node:os';
os.userInfo = () => { ${homedir} };
`;
    env.HOME = env.USERPROFILE = join(home, 'repo');
    await rm(join(home, 'repo', 'packages', 'app'), { recursive: true });
    await put('work/app/package.json', { name: 'app', dependencies: { '@acme/ui': '^1.0.0' } });
    await put('spy.mjs', `${asUser(`return { homedir: ${JSON.stringify(home)} };`)}${spy(join(home, 'log'))}`);
    assert.match(run('', 'list').stderr, /your home folder/);
    assert.match(run('work/app', 'list', '--offline').stdout, /No Custom Elements Manifests/);
    assert.doesNotMatch(await logged(), /^\w+ ~\/(\.git|node_modules|package|pnpm)/m);

    await put('spy.mjs', `${asUser("throw new Error('no such user');")}${spy(join(home, 'log'))}`);
    assert.match(run('repo', 'list').stderr, /your home folder/);
  });

  it('never reads what is in the home folder, even when it is a git repository or reached by a link', async () => {
    await symlink(home, join(home, 'repo', 'link'), 'junction');
    for (const folder of ['repo/packages/app', 'repo/link/repo/packages/app']) {
      await writeFile(join(home, 'log'), '');
      const { stdout } = run('', 'list', '--root', join(home, folder));
      assert.match(stdout, /No Custom Elements Manifests/, folder);
      const log = await logged();
      assert.match(log, /^stat ~\/repo\/.*\.git$/m, folder);
      assert.doesNotMatch(log, /^\w+ ~\/(repo\/link\/)?(\.git|node_modules|package|pnpm)/m, folder);
    }
  });
});
