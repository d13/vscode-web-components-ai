import type { Host } from './host.js';

const skippedFolders = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  'out',
  'coverage',
  '.next',
  '.nuxt',
  '.output',
  '.svelte-kit',
  '.astro',
  '.cache',
]);
const markupExtensions = new Set([
  'html',
  'htm',
  'js',
  'mjs',
  'cjs',
  'ts',
  'mts',
  'jsx',
  'tsx',
  'vue',
  'svelte',
  'astro',
  'md',
  'mdx',
  'njk',
  'liquid',
  'hbs',
  'php',
  'erb',
]);
const maxFileLength = 1_000_000;
const maxLineLength = 160;
const maxExampleLength = 1_500;

export interface Usage {
  /** The file, relative to the project folder. */
  file: string;
  line: number;
  text: string;
}

/** Where the project's own files use `tagName`, outside dependencies and build output. */
export async function findUsages(
  host: Host,
  folder: string,
  tagName: string,
  limit: number,
): Promise<{ total: number; usages: Usage[] }> {
  const pattern = new RegExp(`<${escapeRegExp(tagName)}(?=[\\s/>]|$)`);
  const usages: Usage[] = [];
  let total = 0;

  for (const file of await walk(host, folder, name => markupExtensions.has(name.split('.').pop() ?? ''))) {
    const text = await unlessUnreadable(host.readText(file));
    if (text == null || text.length > maxFileLength || !text.includes(`<${tagName}`)) continue;

    const lines = text.split('\n');
    for (let i = 0; i < lines.length; i++) {
      if (!pattern.test(lines[i])) continue;
      total++;
      if (usages.length < limit) {
        usages.push({
          file: decodeURIComponent(file.slice(folder.length)),
          line: i + 1,
          text: truncate(lines[i].trim(), maxLineLength),
        });
      }
    }
  }
  return { total, usages };
}

export interface LibraryGuidance {
  /** The library's reference for this component, from a skill it ships, as a package-relative path. */
  reference?: string;
  /** HTML examples from that reference. */
  examples: string[];
  /** Files the library ships for agents: its skills and `llms.txt`, as package-relative paths. */
  guides: string[];
}

/**
 * What a package ships for agents about one of its components: Agent Skills (`SKILL.md` folders)
 * under `skills/` or `dist/skills/`, a reference file named after the component in one of them,
 * and `llms.txt`.
 */
export async function findLibraryGuidance(host: Host, packageDir: string, tagName: string): Promise<LibraryGuidance> {
  const guidance: LibraryGuidance = { examples: [], guides: [] };

  for (const llms of ['llms.txt', 'dist/llms.txt']) {
    if ((await host.stat(new URL(llms, packageDir).href)) != null) guidance.guides.push(llms);
  }

  const short = tagName.slice(tagName.indexOf('-') + 1);
  for (const skillsRoot of ['skills/', 'dist/skills/']) {
    const skillNames = (await host.readDirectory(new URL(skillsRoot, packageDir).href)) ?? [];
    for (const skill of skillNames.filter(name => name.endsWith('/'))) {
      const skillDir = `${skillsRoot}${encodeURIComponent(skill.slice(0, -1))}/`;
      if ((await host.stat(new URL(`${skillDir}SKILL.md`, packageDir).href)) == null) continue;
      guidance.guides.push(`${skillDir}SKILL.md`);

      if (guidance.reference != null) continue;
      for (const name of [`${tagName}.md`, `${short}.md`]) {
        const path = `${skillDir}references/components/${name}`;
        const text = await host.readText(new URL(path, packageDir).href);
        if (text == null) continue;

        guidance.reference = path;
        guidance.examples = htmlExamples(text, 2);
        break;
      }
    }
  }
  return guidance;
}

function htmlExamples(markdown: string, count: number): string[] {
  const examples: string[] = [];
  for (const match of markdown.matchAll(/```html\n([\s\S]*?)```/g)) {
    examples.push(truncate(match[1].trimEnd(), maxExampleLength));
    if (examples.length === count) break;
  }
  return examples;
}

async function walk(host: Host, folder: string, include: (name: string) => boolean): Promise<string[]> {
  const files: string[] = [];
  const visit = async (dir: string): Promise<void> => {
    for (const entry of (await unlessUnreadable(host.readDirectory(dir))) ?? []) {
      if (entry.endsWith('/')) {
        const name = entry.slice(0, -1);
        if (!skippedFolders.has(name)) await visit(new URL(`${encodeURIComponent(name)}/`, dir).href);
      } else if (include(entry)) {
        files.push(new URL(encodeURIComponent(entry), dir).href);
      }
    }
  };
  await visit(folder);
  return files.sort();
}

/** What was read, or `undefined` when it can't be, such as a folder that belongs to another user. */
async function unlessUnreadable<T>(read: Promise<T>): Promise<T | undefined> {
  try {
    return await read;
  } catch {
    return undefined;
  }
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function truncate(text: string, length: number): string {
  return text.length <= length ? text : `${text.slice(0, length - 1).trimEnd()}…`;
}
