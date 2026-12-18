import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { isSecret, tidy } from '../tools/paths.js';
import { commandEnv, FILTER_QUERY, ownFilters, SENSITIVE_VAR } from '../tools/shell.js';

// Long enough for a quick look at most folders; what is not ready by then is left out, not waited for.
export const AMBIENT_BUDGET_MS = 300;
const MAX_ENTRIES = 25;
const MAX_SIBLINGS = 20;
const PER_LINE = 5;

// What a file or folder name alone says about the project; nothing is opened to find out.
const STACK: [RegExp, string][] = [
  [/^package\.json$/, 'Node.js'],
  [/^tsconfig(\..+)?\.json$/, 'TypeScript'],
  [/^deno\.jsonc?$/, 'Deno'],
  [/^bun\.lockb?$/, 'Bun'],
  [/^pnpm-(lock|workspace)\.yaml$/, 'pnpm'],
  [/^yarn\.lock$/, 'Yarn'],
  [/^next\.config\./, 'Next.js'],
  [/^nuxt\.config\./, 'Nuxt'],
  [/^svelte\.config\./, 'SvelteKit'],
  [/^astro\.config\./, 'Astro'],
  [/^remix\.config\./, 'Remix'],
  [/^angular\.json$/, 'Angular'],
  [/^vite\.config\./, 'Vite'],
  [/^tailwind\.config\./, 'Tailwind CSS'],
  [/^vitest\.config\./, 'Vitest'],
  [/^jest\.config\./, 'Jest'],
  [/^playwright\.config\./, 'Playwright'],
  [/^Cargo\.toml$/, 'Rust'],
  [/^go\.mod$/, 'Go'],
  [/^(pyproject\.toml|requirements.*\.txt|setup\.py|Pipfile|uv\.lock)$/, 'Python'],
  [/^manage\.py$/, 'Django'],
  [/^Gemfile$/, 'Ruby'],
  [/^composer\.json$/, 'PHP'],
  [/^pom\.xml$/, 'Maven'],
  [/^(build|settings)\.gradle(\.kts)?$/, 'Gradle'],
  [/\.(csproj|sln|fsproj)$/, '.NET'],
  [/^mix\.exs$/, 'Elixir'],
  [/^Package\.swift$/, 'Swift'],
  [/^pubspec\.yaml$/, 'Flutter'],
  [/^(Dockerfile|Containerfile|(docker-)?compose\.ya?ml)$/, 'Docker'],
  [/^vercel\.json$/, 'Vercel'],
  [/^netlify\.toml$/, 'Netlify'],
  [/^wrangler\.(toml|jsonc?)$/, 'Cloudflare Workers'],
  [/^fly\.toml$/, 'Fly.io'],
  [/\.tf$/, 'Terraform'],
  [/^(Makefile|makefile|GNUmakefile)$/, 'Make'],
];

// Names that say nothing about the project.
const NOISE = new Set(['.git', '.DS_Store', 'Thumbs.db']);

const MAX_NAME = 40;
// A name can hold anything but / and NUL, a new line included, and these go into the system prompt: each
// becomes one plain line of text that cannot start a line of its own.
const plain = (name: string) => name.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, '?');
const short = (name: string) => {
  const clean = plain(name);
  return clean.length > MAX_NAME ? `${clean.slice(0, MAX_NAME - 1)}…` : clean;
};

// The system prompt names home as ~ so the person's login name stays here; a file name could carry it too.
function rows(names: string[], more: number, login: string): string[] {
  const mask = (name: string) => (login.length >= 3 ? name.split(login).join('<user>') : name);
  const out: string[] = [];
  for (let i = 0; i < names.length; i += PER_LINE) out.push(`  ${names.slice(i, i + PER_LINE).map((n) => short(mask(n))).join(', ')}`);
  if (more > 0) out.push(`  and ${more} more`);
  return out;
}

// Git needs no key, so the look hands it none of the variables that may hold one.
export const keyless = (env: NodeJS.ProcessEnv) => Object.fromEntries(Object.entries(env).filter(([name]) => !SENSITIVE_VAR.test(name)));

function run(args: string[], cwd: string, env: NodeJS.ProcessEnv, signal: AbortSignal): Promise<{ status: number | null; stdout: string }> {
  return new Promise((resolve) => {
    execFile('git', args, { cwd, env: commandEnv(keyless(env)), signal, maxBuffer: 4 * 1024 * 1024 }, (error, stdout) => {
      const status = error ? (typeof (error as { code?: unknown }).code === 'number' ? ((error as { code: number }).code) : null) : 0;
      resolve({ status, stdout: String(stdout ?? '') });
    });
  });
}

type Git = { top: string; branch?: string; upstream?: string; ahead?: number; behind?: number; modified?: number; untracked?: number; programs?: boolean };

async function gitState(cwd: string, env: NodeJS.ProcessEnv, signal: AbortSignal, ready: (part: Partial<Git>) => void): Promise<Git | undefined> {
  // symbolic-ref names the branch even before its first commit; on a detached HEAD it fails, and there is none.
  const [head, ref] = await Promise.all([run(['rev-parse', '--show-toplevel', '--absolute-git-dir'], cwd, env, signal), run(['symbolic-ref', '--short', '-q', 'HEAD'], cwd, env, signal)]);
  if (head.status !== 0) return undefined;
  const [top, gitDir] = head.stdout.trim().split('\n');
  if (!top || !gitDir) return undefined;
  const branch = ref.status === 0 ? ref.stdout.trim() : '';
  ready({ top, ...(branch ? { branch } : {}) });
  const [upstream, filters] = await Promise.all([run(['rev-list', '--left-right', '--count', 'HEAD...@{upstream}'], cwd, env, signal), run(FILTER_QUERY, cwd, env, signal)]);
  const counts = /^(\d+)\s+(\d+)/.exec(upstream.stdout.trim());
  if (counts) {
    const name = await run(['rev-parse', '--abbrev-ref', '@{upstream}'], cwd, env, signal);
    ready({ ahead: Number(counts[1]), behind: Number(counts[2]), ...(name.status === 0 ? { upstream: name.stdout.trim() } : {}) });
  }
  // git status runs the filter programs a repository sets up for itself, so they go uncounted there.
  if (ownFilters(filters.status, filters.stdout) || existsSync(join(gitDir, 'info', 'attributes'))) {
    ready({ programs: true });
    return undefined;
  }
  const status = await run(['status', '--porcelain=v1', '--untracked-files=normal', '--ignore-submodules=dirty'], cwd, env, signal);
  if (status.status !== 0) return undefined;
  const lines = status.stdout.split('\n').filter(Boolean);
  ready({ modified: lines.filter((l) => !l.startsWith('??')).length, untracked: lines.filter((l) => l.startsWith('??')).length });
  return undefined;
}

function gitLines(git: Git, home: string, cwd: string): string[] {
  const where = git.top === cwd ? '' : ` (repository at ${plain(tidy(git.top, home))})`;
  const on = git.branch ? `on ${plain(git.branch)}` : 'on a detached HEAD';
  const sync =
    git.ahead === undefined ? (git.branch ? ', no upstream' : '') : git.ahead || git.behind ? `, ${[git.ahead ? `${git.ahead} ahead of` : '', git.behind ? `${git.behind} behind` : ''].filter(Boolean).join(' and ')} ${plain(git.upstream ?? 'its upstream')}` : `, even with ${plain(git.upstream ?? 'its upstream')}`;
  const changes = git.programs
    ? 'Changes not counted: this repository sets up programs for git to run.'
    : git.modified === undefined
      ? undefined
      : git.modified || git.untracked
        ? `${git.modified} changed, ${git.untracked} untracked.`
        : 'No uncommitted changes.';
  return [`Git: ${on}${sync}${where}.`, ...(changes ? [changes] : [])];
}

// A short, silent look at the working directory for the model: git state, what is at the top level, what
// the names suggest the project is built with, and the folders beside it. Names only; no file is opened.
export async function lookAround(cwd: string, home: string, env: NodeJS.ProcessEnv, budgetMs = AMBIENT_BUDGET_MS): Promise<string> {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), budgetMs);
  const timeUp = new Promise<void>((resolve) => stop.signal.addEventListener('abort', () => resolve(), { once: true }));
  const within = <T>(work: Promise<T>) => Promise.race([work.catch(() => undefined), timeUp.then(() => undefined)]);
  const git: Partial<Git> = {};
  // Home holds the person's life, not a project: its names go out only when they ask for a listing.
  const atHome = cwd === home;
  const listing = atHome ? Promise.resolve(undefined) : within(readdir(cwd, { withFileTypes: true }));
  // Right inside home, the folders around are home's own, as private as its listing; beside home they are other
  // accounts, and at the root the system's.
  const parent = dirname(cwd);
  const nearby = [home, dirname(home), cwd, '/'].includes(parent) || cwd === home ? Promise.resolve(undefined) : within(readdir(parent, { withFileTypes: true }));
  const looked = within(gitState(cwd, env, stop.signal, (part) => Object.assign(git, part)));
  const [entries, around] = await Promise.all([listing, nearby, looked]);
  clearTimeout(timer);
  stop.abort();

  const lines: string[] = [];
  if (git.top) lines.push(...gitLines(git as Git, home, cwd));
  else if (entries || atHome) lines.push('Not a git repository.');
  if (atHome) lines.push('This is the home folder; list it only if the person asks about what is in it.');
  if (entries) {
    const shown = entries.filter((e) => !NOISE.has(e.name) && !isSecret(join(cwd, e.name), home));
    // Folders, then files, each with hidden ones last: what the person works on comes first.
    const rank = (n: string) => Number(n.startsWith('.')) * 2 + Number(!n.endsWith('/'));
    const names = shown.map((e) => (e.isDirectory() ? `${e.name}/` : e.name)).sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
    lines.push(names.length ? `Top level (${names.length}):` : 'The folder is empty.', ...rows(names.slice(0, MAX_ENTRIES), names.length - MAX_ENTRIES, basename(home)));
    const stack = [...new Set(shown.flatMap((e) => STACK.filter(([re]) => re.test(e.name)).map(([, name]) => name)))];
    if (stack.length) lines.push(`Built with, judging by file names: ${stack.join(', ')}.`);
  }
  if (around) {
    const here = basename(cwd);
    const folders = around
      .filter((e) => e.isDirectory() && !e.name.startsWith('.') && e.name !== here && !isSecret(join(parent, e.name), home))
      .map((e) => e.name)
      .sort((a, b) => a.localeCompare(b));
    if (folders.length) lines.push(`Folders beside it in ${plain(tidy(parent, home))}:`, ...rows(folders.slice(0, MAX_SIBLINGS), folders.length - MAX_SIBLINGS, basename(home)));
  }
  return lines.join('\n');
}

// The look for the working directory now, started once per directory and taken again when it changes.
export class Ambient {
  private current?: { cwd: string; look: Promise<string>; value?: string };

  constructor(
    private readonly home: string,
    private readonly env: NodeJS.ProcessEnv,
    budgetMs?: number,
  ) {
    this.budgetMs = budgetMs ?? AMBIENT_BUDGET_MS;
  }
  private readonly budgetMs: number;

  look(cwd: string): Promise<string> {
    if (this.current?.cwd !== cwd) {
      const entry: { cwd: string; look: Promise<string>; value?: string } = { cwd, look: Promise.resolve('') };
      entry.look = lookAround(cwd, this.home, this.env, this.budgetMs).then(
        (value) => (entry.value = value),
        () => (entry.value = ''),
      );
      this.current = entry;
    }
    return this.current.look;
  }

  // What is known about cwd so far, without waiting; a new directory starts its look.
  now(cwd: string): string | undefined {
    void this.look(cwd);
    return this.current?.value;
  }
}
