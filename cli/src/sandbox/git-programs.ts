import { spawnSync } from 'node:child_process';
import { accessSync, constants, realpathSync, statSync } from 'node:fs';
import { basename, delimiter, dirname, isAbsolute, join, resolve } from 'node:path';
import { gitEnv } from '../tools/shell.js';

// The programs the person's own git runs from its config in a project, which a fence around that project must
// keep: core.hooksPath and core.fsmonitor can name a folder or a program in a temporary folder the fence leaves
// writable, and their next git commit or git status, outside Trimates, would run what a fenced program put there.

const KEYS = new Set(['core.hookspath', 'core.fsmonitor']);
// What git reads as a boolean: the builtin daemon, or none, and no program of the config's.
const BOOLEAN = /^(true|false|yes|no|on|off|1|0)?$/i;
// The settings git chooses whether to start a program by: these reach where it looks for config.
const CONFIG_PLACES = ['GIT_CONFIG_GLOBAL', 'GIT_CONFIG_SYSTEM', 'GIT_CONFIG_NOSYSTEM', 'XDG_CONFIG_HOME'] as const;
const TIMEOUT_MS = 3000;

const realOr = (path: string) => {
  try {
    return realpathSync(path);
  } catch {
    return undefined;
  }
};

// The path as Seatbelt will see it: real where it exists, and otherwise the real folder above it with the
// rest as named, so a folder not there yet is kept from being made.
function settled(path: string): string {
  const real = realOr(path);
  if (real) return real;
  const up = dirname(path);
  return up === path ? path : join(settled(up), basename(path));
}

const tilde = (path: string, home: string) => (path === '~' ? home : path.startsWith('~/') ? join(home, path.slice(2)) : path);

// The program a bare name starts, as the shell finds it on PATH.
function onPath(name: string, path: string | undefined): string | undefined {
  for (const dir of (path ?? '').split(delimiter)) {
    if (!isAbsolute(dir)) continue;
    const file = join(dir, name);
    try {
      if (!statSync(file).isFile()) continue;
      accessSync(file, constants.X_OK);
      return file;
    } catch {}
  }
  return undefined;
}

// The first word of a command, whole if it is quoted, as the shell would take a program's path with a space in it.
function firstWord(command: string): string | undefined {
  const s = command.trimStart();
  const quote = s[0];
  if (quote === '"' || quote === "'") {
    const end = s.indexOf(quote, 1);
    return end > 1 ? s.slice(1, end) : undefined;
  }
  return s.split(/[ \t\n]/)[0] || undefined;
}

// Each value git would use for the keys, scope and all: the last of each wins, as in git.
function lastValues(listing: string): Map<string, string> {
  const parts = listing.split('\0');
  const found = new Map<string, string>();
  for (let i = 0; i + 1 < parts.length; i += 2) {
    // Trimates' own overrides come in the command scope and turn both off for its own git, not the person's.
    if (parts[i] === 'command') continue;
    const entry = parts[i + 1]!;
    const nl = entry.indexOf('\n');
    const key = (nl === -1 ? entry : entry.slice(0, nl)).toLowerCase();
    // A key with no = after it is git's true.
    if (KEYS.has(key)) found.set(key, nl === -1 ? 'true' : entry.slice(nl + 1));
  }
  return found;
}

// The folder of hooks and the fsmonitor program git would run in dir, for every scope it reads, each as a
// real path. Empty where git cannot say, or names none; this never throws.
export function gitPrograms(dir: string, home: string, env: NodeJS.ProcessEnv = process.env): string[] {
  const realHome = realOr(home) ?? home;
  const places = Object.fromEntries(CONFIG_PLACES.flatMap((k) => (env[k] === undefined ? [] : [[k, env[k]!]])));
  // The person's git finds a repository the home folder itself is kept in (dotfiles), so that one's config
  // counts too; above the home folder nothing is theirs.
  const ceiling = [dirname(realHome), env.GIT_CEILING_DIRECTORIES].filter(Boolean).join(delimiter);
  const run = (args: string[]) => {
    try {
      return spawnSync('git', ['--no-pager', '--no-optional-locks', ...args], { cwd: dir, env: gitEnv({ HOME: realHome, ...places, GIT_CEILING_DIRECTORIES: ceiling }), stdio: ['ignore', 'pipe', 'ignore'], timeout: TIMEOUT_MS });
    } catch {
      return undefined;
    }
  };
  const listing = run(['config', '--list', '--show-scope', '-z']);
  if (listing?.status !== 0) return [];
  const values = lastValues(listing.stdout.toString());

  let top: string | undefined | null = null;
  // git runs hooks and the fsmonitor program from the top of the working tree, or from .git in a bare
  // repository, so a relative path in either is taken from there.
  const base = () => {
    if (top !== null) return top;
    const where = run(['rev-parse', '--absolute-git-dir', '--show-toplevel']);
    const lines = where?.stdout.toString().split('\n').filter(Boolean) ?? [];
    top = lines.length === 2 ? lines[1] : lines.length === 1 ? lines[0] : undefined;
    return top;
  };
  const absolute = (path: string): string | undefined => {
    if (isAbsolute(path)) return path;
    const from = base();
    return from ? resolve(from, path) : undefined;
  };

  const found: string[] = [];
  const hooksPath = values.get('core.hookspath');
  if (hooksPath) {
    const path = absolute(tilde(hooksPath, realHome));
    if (path) found.push(path);
  }
  const fsmonitor = values.get('core.fsmonitor')?.trim();
  if (fsmonitor !== undefined && !BOOLEAN.test(fsmonitor)) {
    const word = firstWord(fsmonitor);
    const program = !word ? undefined : word === '~' || word.startsWith('~/') || word.includes('/') ? absolute(tilde(word, realHome)) : onPath(word, env.PATH);
    if (program) found.push(program);
  }
  return [...new Set(found.map(settled))].filter((p) => !unprotectable(p, realHome));
}

// A fence that refused writes to the home folder, or a folder above it, would refuse the agent's own state
// folders and every scratch folder below it; one that refused /dev would break every program that writes to
// /dev/null, which is also how people turn hooks off. git runs no hook from either.
const unprotectable = (path: string, home: string) => path === '/' || path === home || home.startsWith(`${path}/`) || path === '/dev' || path.startsWith('/dev/');
