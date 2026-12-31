import { closeSync, constants, fstatSync, ftruncateSync, openSync, readSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import type { Shape } from './env-shape.js';
import { gitHubDeps, type GitHubDeps, keptFrom } from './github-deps.js';
import type { ModelWork } from './model-changes.js';
import type { NodeMajor } from './node-major.js';

// How the copy in the VM is installed, built and started, and what it may reach while installing.
// appDir: where the app builds and starts, and installDir: where its lockfile is, both from the top of the
// repository; without them, both are the run's folder. port is where it is looked for first; ready are GET
// paths that answer it, beside /.
export type AppRecipe = {
  install?: string;
  build?: string;
  // The app ran without this build before Trimates knew of it, so it is started though the build fails.
  mayFail?: true;
  // Settings files copied from their examples after the clone, and packages of the workspace built before the app,
  // each folder and file from the top of the repository.
  examples?: { from: string; to: string }[];
  siblings?: { dir: string; makes: string; run: string }[];
  envFiles?: string[];
  spare?: string[];
  // The form each of those needs, for when it is given.
  spareShapes?: Record<string, Shape>;
  start: string;
  egress: string[];
  // Fetched by a user of the VM's own before the install, and those the VM does without.
  github?: GitHubDeps['fetch'];
  githubLeft?: GitHubDeps['left'];
  env: Record<string, string>;
  appDir?: string;
  installDir?: string;
  // The file store Trimates runs itself in place of the project's MinIO or S3: its port, and the setting that names it.
  store?: Store;
  // Trimates' own catcher stands in for its mail server: the settings that say so, or were given for it.
  mail?: { names: string[] };
  services?: ('postgres' | 'redis' | 'mysql' | 'mongodb')[];
  migrate?: string[];
  seed?: string[];
  devVars?: boolean;
  port?: number;
  ready?: string[];
  node?: NodeMajor;
  bun?: true;
  // Settings the VM gives a throwaway value of a form, in place of the made-up one in env.
  shapes?: Record<string, Shape>;
  // From the project's Dockerfile: packages its commands call by name, its steps after the install, and where its image
  // has the repository's folders and empty ones of its own, for scripts that name them so.
  globals?: string[];
  steps?: { dir: string; run: string; env?: Record<string, string> }[];
  links?: { at: string; to: string }[];
  folders?: string[];
  // The start command runs a web page's dev server and a server beside it, so the page answering is not enough.
  beside?: true;
  // What of it a model wrote itself, past the project's own commands: the copy is then compared with the commit.
  model?: ModelWork;
};

export type Store = { port: number; name: string };

const MAX_BYTES = 4 * 1024 * 1024;
const PLACEHOLDER = 'trimates-placeholder';
const HOST = /^(?=.{1,253}$)(?!\d+(?:\.\d+){3}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

// What is read here goes into the VM, so a link, which could lead to any file on this Mac, is never followed.
export function readOwn(path: string): string | undefined {
  let fd: number;
  try {
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch {
    return undefined;
  }
  try {
    const st = fstatSync(fd);
    if (!st.isFile() || st.size > MAX_BYTES) return undefined;
    const buf = Buffer.alloc(st.size);
    let at = 0;
    while (at < st.size) {
      const got = readSync(fd, buf, at, st.size - at, at);
      if (!got) break;
      at += got;
    }
    return buf.subarray(0, at).toString('utf8');
  } finally {
    closeSync(fd);
  }
}

// One file of the app's folder: from the folder itself, or from a commit.
export type ReadFile = (name: string) => string | undefined;
const inFolder = (dir: string): ReadFile => (name) => readOwn(join(dir, name));

function scripts(read: ReadFile): Record<string, unknown> | undefined {
  const text = read('package.json');
  if (text === undefined) return undefined;
  try {
    const s = (JSON.parse(text) as { scripts?: unknown }).scripts;
    return s && typeof s === 'object' && !Array.isArray(s) ? (s as Record<string, unknown>) : {};
  } catch {
    return undefined;
  }
}

export function guessStart(dir: string, read = inFolder(dir)): string | undefined {
  const s = scripts(read);
  if (typeof s?.start === 'string') return 'npm start';
  if (typeof s?.dev === 'string') return 'npm run dev';
  return undefined;
}

// The hosts a package is fetched from, and only from the fields an install fetches by: a lockfile's other
// URLs, funding pages and homepages, are no reason to let the install reach them.
function hostOf(url: unknown): string | undefined {
  if (typeof url !== 'string') return undefined;
  const m = /^https:\/\/([A-Za-z0-9.-]+)(?::\d+)?\//.exec(url);
  const host = m?.[1]!.toLowerCase();
  return host && HOST.test(host) ? host : undefined;
}

export function lockHosts(name: string, text: string | undefined): string[] {
  if (!text) return [];
  const found: (string | undefined)[] = [];
  if (name.endsWith('.json')) {
    let lock: Record<string, unknown>;
    try {
      lock = JSON.parse(text) as Record<string, unknown>;
    } catch {
      return [];
    }
    const walk = (deps: unknown, depth: number) => {
      if (!deps || typeof deps !== 'object' || depth > 50) return;
      for (const d of Object.values(deps as Record<string, unknown>)) {
        if (!d || typeof d !== 'object') continue;
        found.push(hostOf((d as Record<string, unknown>).resolved));
        walk((d as Record<string, unknown>).dependencies, depth + 1);
      }
    };
    walk(lock.packages, 0);
    walk(lock.dependencies, 0);
  } else if (name === 'bun.lock') {
    // An entry's address, when it is not from the registry: its second value, or its version.
    for (const m of text.matchAll(/\["[^"\n]{1,300}", "(https:[^"\s]{1,2000})"|\["@?[^"@\n]{1,200}@(https:[^"\s]{1,2000})"/g)) found.push(hostOf(m[1] ?? m[2]));
  } else if (name === 'yarn.lock') {
    for (const m of text.matchAll(/^\s+resolved:?\s+"?([^"\s]+)"?\s*$/gm)) found.push(hostOf(m[1]));
  } else {
    for (const m of text.matchAll(/\btarball:\s+['"]?([^'"\s}]+)/g)) found.push(hostOf(m[1]));
  }
  return [...new Set(found.filter((h): h is string => h !== undefined && !keptFrom(h)))].slice(0, 20);
}

function envExample(read: ReadFile): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of (read('.env.example') ?? '').split('\n').slice(0, 1000)) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]{0,127})\s*=\s*(.*?)\s*$/.exec(line);
    if (!m) continue;
    const value = m[2]!.replace(/^(['"])(.*)\1$/, '$2').slice(0, 500);
    out[m[1]!] = value || PLACEHOLDER;
  }
  return out;
}

// The package registries every install may reach; any other host a lockfile names is shown to the person first.
export const REGISTRIES = ['registry.npmjs.org', 'repo.yarnpkg.com', 'registry.yarnpkg.com'];

export const gitHubPart = ({ fetch, left }: GitHubDeps): Pick<AppRecipe, 'github' | 'githubLeft'> => ({ ...(fetch.length ? { github: fetch } : {}), ...(left.length ? { githubLeft: left } : {}) });

export function guessRecipe(dir: string, start: string, read = inFolder(dir)): AppRecipe {
  const s = scripts(read);
  const has = (name: string) => read(name) !== undefined;
  const yarn = has('yarn.lock');
  const install =
    s === undefined
      ? undefined
      : has('package-lock.json') || has('npm-shrinkwrap.json')
        ? 'npm ci'
        : has('pnpm-lock.yaml')
          ? 'corepack pnpm install --frozen-lockfile'
          : yarn
            ? `corepack yarn install ${has('.yarnrc.yml') ? '--immutable' : '--frozen-lockfile'}`
            : 'npm install';
  // A dev server builds as it serves; npm start usually serves what a build made.
  const build = start === 'npm start' && typeof s?.build === 'string' ? 'npm run build' : undefined;
  const egress = new Set(['registry.npmjs.org', ...(yarn ? ['repo.yarnpkg.com', 'registry.yarnpkg.com'] : [])]);
  for (const lock of ['package-lock.json', 'npm-shrinkwrap.json', 'pnpm-lock.yaml', 'yarn.lock']) for (const h of lockHosts(lock, read(lock))) egress.add(h);
  return { ...(install ? { install } : {}), ...(build ? { build } : {}), start, egress: [...egress], ...(install ? gitHubPart(gitHubDeps(read)) : {}), env: envExample(read) };
}

const HEADING = '## Start command';

// The databases a person names under "## Services", one a line, as the VM's own advice tells them to: postgres,
// redis, mysql or mongodb, the ones Trimates runs there. Anything else in the section is not read.
export function servicesIn(text: string | undefined): NonNullable<AppRecipe['services']> {
  const lines = (text ?? '').split('\n');
  const at = lines.findIndex((l) => l.trim() === '## Services');
  if (at < 0) return [];
  const out = new Set<'postgres' | 'redis' | 'mysql' | 'mongodb'>();
  for (let i = at + 1; i < lines.length && !/^#{1,2} /.test(lines[i]!); i++) {
    const word = /^\s*(?:[-*]\s+)?`?(postgres(?:ql)?|redis|mysql|mongodb)`?\s*$/i.exec(lines[i]!)?.[1]?.toLowerCase();
    if (word) out.add(word === 'redis' || word === 'mysql' || word === 'mongodb' ? word : 'postgres');
  }
  return [...out];
}

// The section's first fenced block, its one line. Nothing outside the section is read as a command.
export function startCommandIn(text: string): string | undefined {
  const lines = text.split('\n');
  const at = lines.findIndex((l) => l.trim() === HEADING);
  if (at < 0) return undefined;
  for (let i = at + 1; i < lines.length && !/^#{1,2} /.test(lines[i]!); i++) {
    if (!lines[i]!.startsWith('```')) continue;
    const command = lines[i + 1]?.trim();
    return command && !command.startsWith('```') ? command : undefined;
  }
  return undefined;
}

// Replaces that section alone, or adds it at the end; every other line stays as it was.
export function withStartCommand(text: string | undefined, command: string): string {
  const section = [HEADING, '', '```sh', command, '```'];
  if (text === undefined) return ['# Trimates', '', ...section, ''].join('\n');
  const lines = text.split('\n');
  const at = lines.findIndex((l) => l.trim() === HEADING);
  if (at < 0) return `${text.replace(/\n*$/, '')}\n\n${section.join('\n')}\n`;
  let end = at + 1;
  while (end < lines.length && !/^#{1,2} /.test(lines[end]!)) end++;
  const after = lines.slice(end);
  return [...lines.slice(0, at), ...section, ...(after.length ? ['', ...after] : [''])].join('\n');
}

export const readStartCommand = (dir: string): string | undefined => {
  const text = readOwn(join(dir, 'TRIMATES.md'));
  return text === undefined ? undefined : startCommandIn(text);
};

// Undefined when saved; otherwise why not, for the person.
export function saveStartCommand(dir: string, command: string): string | undefined {
  return writeOwn(join(dir, 'TRIMATES.md'), (before) => withStartCommand(before, command));
}

export function writeOwn(path: string, change: (before: string | undefined) => string): string | undefined {
  const before = readOwn(path);
  let fd: number;
  try {
    fd = openSync(path, constants.O_WRONLY | constants.O_CREAT | constants.O_NOFOLLOW | constants.O_NONBLOCK, 0o644);
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'ELOOP' ? 'TRIMATES.md is a link, so Trimates did not write through it' : `TRIMATES.md could not be written: ${(e as Error).message}`;
  }
  try {
    if (!fstatSync(fd).isFile()) return 'TRIMATES.md is not a file, so Trimates did not write it';
    const body = Buffer.from(change(before));
    // Emptied only once it is known to be a file of its own.
    ftruncateSync(fd, 0);
    writeSync(fd, body, 0, body.length, 0);
    return undefined;
  } finally {
    closeSync(fd);
  }
}

// The start command of each app, by its folder from the top of the repository: one "folder: command" line each,
// "." for the top, in the section's first fenced block. A folder or command that is not plain is not read.
const MANY = '## Start commands';
const FOLDER = /^(?:\.|[A-Za-z0-9._@-]+(?:\/[A-Za-z0-9._@-]+)*)$/;
const ONE_LINE = /^[\x20-\x7e]{1,300}$/;

function fenced(lines: string[], heading: string): [number, number, number] | undefined {
  const at = lines.findIndex((l) => l.trim() === heading);
  if (at < 0) return undefined;
  let end = at + 1;
  while (end < lines.length && !/^#{1,2} /.test(lines[end]!)) end++;
  return [at, end, lines.slice(at + 1, end).findIndex((l) => l.startsWith('```')) + at + 1];
}

export function startCommandsIn(text: string): Record<string, string> {
  const lines = text.split('\n');
  const where = fenced(lines, MANY);
  const out: Record<string, string> = {};
  if (!where || where[2] <= where[0]) return out;
  for (let i = where[2] + 1; i < where[1] && !lines[i]!.startsWith('```'); i++) {
    const m = /^([^:]+):\s+(.+)$/.exec(lines[i]!.trim());
    if (!m) continue;
    const dir = m[1]!.trim();
    if (!FOLDER.test(dir) || dir.split('/').some((p) => p === '..' || p === '.' && dir !== '.') || !ONE_LINE.test(m[2]!)) continue;
    out[dir === '.' ? '' : dir] = m[2]!;
  }
  return out;
}

export function withStartCommands(text: string | undefined, commands: Record<string, string>): string {
  const all = { ...(text === undefined ? {} : startCommandsIn(text)), ...commands };
  const section = [MANY, '', '```', ...Object.entries(all).map(([dir, c]) => `${dir || '.'}: ${c}`), '```'];
  if (text === undefined) return ['# Trimates', '', ...section, ''].join('\n');
  const lines = text.split('\n');
  const where = fenced(lines, MANY);
  if (!where) return `${text.replace(/\n*$/, '')}\n\n${section.join('\n')}\n`;
  const after = lines.slice(where[1]);
  return [...lines.slice(0, where[0]), ...section, ...(after.length ? ['', ...after] : [''])].join('\n');
}

export const readStartCommands = (dir: string): Record<string, string> => {
  const text = readOwn(join(dir, 'TRIMATES.md'));
  return text === undefined ? {} : startCommandsIn(text);
};

// Undefined when saved; otherwise why not, for the person. Written as saveStartCommand writes, never through a link.
export function saveStartCommands(dir: string, commands: Record<string, string>): string | undefined {
  return writeOwn(join(dir, 'TRIMATES.md'), (before) => withStartCommands(before, commands));
}
