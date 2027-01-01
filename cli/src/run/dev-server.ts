import { execFile } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { extname, relative, sep } from 'node:path';
import { oneLine } from '../tools/paths.js';

// The page of a project for Itten, when the person gave no address: a server of theirs that is already running from
// this project's folder. Nothing is asked of any server here, since the run has not been agreed to yet, so where more
// than one is up the person says which.

const LSOF = '/usr/sbin/lsof';
// Where node --inspect listens, which is no page.
const DEBUGGER = 9229;

const real = (path: string) => {
  try {
    return realpathSync.native(path);
  } catch {
    return path;
  }
};
const lsof = (args: string[], signal: AbortSignal): Promise<string> =>
  new Promise((done) => {
    // It ends with 1 when some of what was asked for is not there, and says the rest all the same.
    execFile(LSOF, ['-nP', '-a', ...args], { timeout: 5000, maxBuffer: 4 << 20, env: { PATH: '/usr/bin:/bin' }, signal }, (_error, out) => done(typeof out === 'string' ? out : ''));
  });

// The lines of lsof -F: each p line starts a process, and its n lines name what it holds.
export function heldBy(out: string): Map<number, string[]> {
  const all = new Map<number, string[]>();
  let pid: number | undefined;
  for (const line of out.split('\n')) {
    if (/^p\d+$/.test(line)) all.set((pid = Number(line.slice(1))), []);
    else if (line.startsWith('n') && pid !== undefined) all.get(pid)!.push(line.slice(1));
  }
  return all;
}

export type Lsof = (args: string[], signal: AbortSignal) => Promise<string>;
export type Listening = { port: number; dir: string };
// The servers running from this folder or one inside it, each with the folder it runs in, from the top of this one.
export async function serversIn(folder: string, signal: AbortSignal, ask: Lsof = lsof): Promise<Listening[]> {
  const uid = process.getuid?.();
  if (uid === undefined) return [];
  const listening = heldBy(await ask(['-u', String(uid), '-iTCP', '-sTCP:LISTEN', '-Fpn'], signal));
  if (!listening.size) return [];
  const folders = heldBy(await ask(['-d', 'cwd', '-p', [...listening.keys()].join(','), '-Fpn'], signal));
  const root = real(folder);
  const found = new Map<number, Listening>();
  for (const [pid, at] of listening) {
    const cwd = folders.get(pid)?.[0];
    if (!cwd) continue;
    const dir = relative(root, real(cwd));
    if (dir === '..' || dir.startsWith(`..${sep}`) || dir.startsWith(sep)) continue;
    for (const a of at) {
      const m = /^(?:\*|127\.0\.0\.1|\[::1?\]|localhost):(\d+)$/.exec(a);
      if (m && Number(m[1]) !== DEBUGGER) found.set(Number(m[1]), { port: Number(m[1]), dir });
    }
  }
  return [...found.values()].sort((a, b) => a.port - b.port);
}

const PAGES = new Set(['.html', '.htm', '.jsx', '.tsx', '.vue', '.svelte', '.astro', '.ejs', '.pug', '.hbs', '.njk', '.liquid', '.erb', '.php']);
export const NOT_SERVED = /(?:^|\/)(?:__tests__|__mocks__|tests?|spec|fixtures?|e2e|docs?|examples?|coverage|emails?|node_modules)\//i;
// Whether a project has something a browser would show. files: its files, from its top.
export const hasPage = (files: readonly string[]): boolean => files.some((f) => PAGES.has(extname(f).toLowerCase()) && !NOT_SERVED.test(f) && !/\.(?:test|spec|stories)\.\w+$/.test(f));

// A project's files, from its top, and the text of one.
export type ProjectFiles = { files: readonly string[]; read: (file: string) => string | undefined };
const DEV_SCRIPTS = ['dev', 'develop', 'start:dev', 'serve', 'start'];
const LOCKS: [string, string][] = [['pnpm-lock.yaml', 'pnpm'], ['yarn.lock', 'yarn'], ['bun.lock', 'bun'], ['bun.lockb', 'bun']];
// The command that serves the page while it is worked on, by the project's own scripts; the part nearest the top first.
export function devCommand({ files, read }: ProjectFiles): string | undefined {
  const has = new Set(files);
  const within = (dir: string) => (dir ? files.filter((f) => f.startsWith(`${dir}/`)) : files);
  const dirs = files.filter((f) => /(?:^|\/)package\.json$/.test(f) && !NOT_SERVED.test(f)).map((f) => f.slice(0, -'package.json'.length).replace(/\/$/, '')).sort((a, b) => (a ? a.split('/').length : 0) - (b ? b.split('/').length : 0) || (a < b ? -1 : 1));
  for (const dir of dirs.slice(0, 100)) {
    if (!hasPage(within(dir))) continue;
    let scripts: Record<string, unknown> = {};
    try {
      scripts = (JSON.parse(read(dir ? `${dir}/package.json` : 'package.json') ?? '{}') as { scripts?: Record<string, unknown> }).scripts ?? {};
    } catch {}
    const script = DEV_SCRIPTS.find((s) => typeof scripts[s] === 'string' && scripts[s] !== '');
    if (!script) continue;
    const pm = LOCKS.find(([lock]) => (dir && has.has(`${dir}/${lock}`)) || has.has(lock))?.[1] ?? 'npm';
    return `${pm} run ${script}${dir ? ` in ${oneLine(dir)}` : ''}`;
  }
  return undefined;
}

export type PageFound = { url: string } | { nothing: string } | { cannot: string };
export async function pageFor(folder: string, project: ProjectFiles | undefined, signal: AbortSignal, ask?: Lsof): Promise<PageFound> {
  const files = project?.files;
  if (files && !hasPage(files)) return { nothing: 'this project has no page to look at' };
  const up = await serversIn(folder, signal, ask);
  // A server in a folder with no page of its own, as an api beside a web app, is not the one to look at.
  const shows = files && up.length > 1 ? up.filter((s) => hasPage(files.filter((f) => !s.dir || f.startsWith(`${s.dir}/`)))) : up;
  const these = shows.length ? shows : up;
  const at = (s: Listening) => `http://localhost:${s.port}/`;
  if (these.length === 1) return { url: at(these[0]!) };
  const command = project && devCommand(project);
  if (!these.length) return { cannot: `its page was not looked at, since no server of this project is running. Start ${command ? `it with ${command}` : 'your dev server'}, then type /run again` };
  return { cannot: `its page was not looked at, since ${these.length} servers of this project are running (${these.slice(0, 4).map(at).join(', ')}${these.length > 4 ? ', …' : ''}). Type /run ${at(these[0]!)}, or whichever shows the page` };
}

// The folder the server on this port runs in, from the top of the project.
export const serverDir = async (folder: string, port: number, signal: AbortSignal, ask?: Lsof): Promise<string | undefined> => (await serversIn(folder, signal, ask)).find((s) => s.port === port)?.dir;
