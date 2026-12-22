import { spawnSync } from 'node:child_process';
import { accessSync, constants, realpathSync, statSync } from 'node:fs';
import { delimiter, dirname, isAbsolute, join, resolve } from 'node:path';
import { gitEnv } from '../tools/shell.js';
import { settled } from './fence.js';

// The programs the person's own git runs from its config in a project, and the config files that say so,
// which a fence around that project must keep: any of them can sit in a temporary folder the fence leaves
// writable, and their next git command, outside Trimates, would run what a fenced program put there.

// Settings whose value git runs as a command, through the shell, on commands people run every day or that
// run themselves (fsmonitor on status, a filter on checkout). core.hooksPath is a folder, kept apart.
const COMMAND = /^(core\.(fsmonitor|sshcommand|editor|pager|askpass|gitproxy|alternaterefscommand)|sequence\.editor|diff\.external|diff\..+\.(textconv|command)|merge\..+\.driver|filter\..+\.(clean|smudge|process)|gpg(\.[^.]+)?\.program|credential(\..+)?\.helper|hook\..+\.command|pager\..+|uploadpack\.packobjectshook|interactive\.difffilter|(merge|diff)tool\..+\.(cmd|path)|remote\..+\.(uploadpack|receivepack)|sendemail(\..+)?\.smtpserver|(browser|man)\..+\.(cmd|path)|web\.browser)$/;
// Settings that run a program only when their value starts with !: any other is git's own commands, or a
// way of updating.
const BANG = /^(alias\..+|submodule\..+\.update)$/;
// What git reads as a boolean: for fsmonitor the builtin daemon, for a pager none; no program of the config's.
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

// The words of a command as the POSIX shell makes them: pieces next to each other are one word, quoted or not;
// a variable is filled in outside single quotes from the environment git would run it with; a backslash keeps
// the character after it. What it cannot read, a substitution, is left to anyPaths.
function words(command: string, env: NodeJS.ProcessEnv, home: string): string[] {
  const out: string[] = [];
  let word: string | undefined;
  let quote = '';
  const add = (piece: string) => {
    word = (word ?? '') + piece;
  };
  for (let i = 0; i < command.length; i++) {
    const c = command[i]!;
    if (quote === "'") {
      if (c === "'") quote = '';
      else add(c);
      continue;
    }
    if (c === '\\') {
      const next = command[i + 1];
      if (next === undefined) {
        add(c);
        continue;
      }
      i++;
      // In double quotes a backslash escapes only these; before anything else it stays.
      if (quote === '"' && !'$`"\\\n'.includes(next)) add(c);
      if (next !== '\n') add(next);
      continue;
    }
    if (c === '$') {
      const v = /^\$(?:\{(\w+)\}|(\w+))/.exec(command.slice(i));
      if (v) {
        const name = v[1] ?? v[2]!;
        add(name === 'HOME' ? home : (env[name] ?? ''));
        i += v[0].length - 1;
        continue;
      }
    }
    if (quote === '"') {
      if (c === '"') quote = '';
      else add(c);
      continue;
    }
    if (c === "'" || c === '"') {
      quote = c;
      add('');
      continue;
    }
    if (/[\s;|&<>()`]/.test(c)) {
      if (word) out.push(word);
      word = undefined;
      continue;
    }
    add(c);
  }
  if (word) out.push(word);
  return out;
}
// The same text with every variable filled in, quoted or not: read beside the words, a command read
// wrongly guards more, never less.
const expand = (command: string, env: NodeJS.ProcessEnv, home: string) => command.replace(/\$\{(\w+)\}|\$(\w+)/g, (_, a: string | undefined, b: string | undefined) => ((a ?? b) === 'HOME' ? home : (env[(a ?? b)!] ?? '')));
// Every path written anywhere in a command, inside quotes, a substitution or another program's arguments
// alike.
const anyPaths = (command: string) => [...command.matchAll(/(?:^|[^\w~.-])((?:~|\/)[^\s'"`;|&<>()$\\]*)/g)].map((m) => m[1]!);

type Entry = { scope: string; origin: string; key: string; value: string };

function entries(listing: string): Entry[] {
  const parts = listing.split('\0');
  const out: Entry[] = [];
  for (let i = 0; i + 2 < parts.length; i += 3) {
    const entry = parts[i + 2]!;
    const nl = entry.indexOf('\n');
    // A key with no = after it is git's true.
    out.push({ scope: parts[i]!, origin: parts[i + 1]!, key: (nl === -1 ? entry : entry.slice(0, nl)).toLowerCase(), value: nl === -1 ? 'true' : entry.slice(nl + 1) });
  }
  return out;
}

// What git would run in dir, for every scope it reads, and the files it read that from. Empty where git
// cannot say; this never throws.
function look(dir: string, home: string, env: NodeJS.ProcessEnv): { programs: string[]; configs: string[] } {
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
  const listing = run(['config', '--list', '--show-scope', '--show-origin', '-z']);
  if (listing?.status !== 0) return { programs: [], configs: [] };
  // Trimates' own overrides come in the command scope and turn these off for its own git, not the person's.
  const all = entries(listing.stdout.toString()).filter((e) => e.scope !== 'command');
  const last = new Map<string, string>();
  for (const e of all) last.set(e.key, e.value);

  let top: string | undefined | null = null;
  // git runs hooks and config commands from the top of the working tree, or from .git in a bare repository,
  // so a relative path in either is taken from there.
  const base = () => {
    if (top !== null) return top;
    const where = run(['rev-parse', '--absolute-git-dir', '--show-toplevel']);
    const lines = where?.stdout.toString().split('\n').filter(Boolean) ?? [];
    top = lines.length === 2 ? lines[1] : lines.length === 1 ? lines[0] : undefined;
    return top;
  };
  const absolute = (path: string): string | undefined => {
    const p = tilde(path, realHome);
    if (isAbsolute(p)) return p;
    const from = base();
    return from ? resolve(from, p) : undefined;
  };
  // A word is a path when it reads as one: by ~, with a /, or as the value of an option (--root=/x).
  const pathIn = (word: string) => {
    const w = word.includes('=') ? word.slice(word.indexOf('=') + 1) : word;
    return w === '~' || w.startsWith('~/') || w.includes('/') ? absolute(w) : undefined;
  };

  const programs: string[] = [];
  const hooksPath = last.get('core.hookspath');
  if (hooksPath) {
    const path = absolute(hooksPath);
    if (path) programs.push(path);
  }
  // Every value, not the last alone: git runs each credential helper it is given, and one set earlier and
  // overridden later costs nothing to guard.
  for (const { key, value: raw } of all) {
    const bang = BANG.test(key);
    if (!(COMMAND.test(key) || (bang && raw.trimStart().startsWith('!')))) continue;
    const value = bang ? raw.trimStart().slice(1) : raw.trim();
    if (!bang && BOOLEAN.test(value)) continue;
    const said = words(value, env, realHome);
    for (const path of [...anyPaths(value), ...anyPaths(expand(value, env, realHome))]) {
      const found = absolute(path);
      if (found) programs.push(found);
    }
    // A credential helper named bare is git's own git-credential-<name>, in git's own folder.
    const first = said[0];
    if (first && !pathIn(first) && !(key.startsWith('credential.') && key.endsWith('.helper'))) {
      const found = onPath(first, env.PATH);
      if (found) programs.push(found);
    }
    // A word with spaces in it is a quoted path, or a command a shell inside runs (sh -c): both are guarded,
    // the command by its own words.
    const paths = (ws: string[], depth: number): void => {
      for (const word of ws) {
        const path = pathIn(word);
        if (path) programs.push(path);
        if (/\s/.test(word) && depth < 8) paths(words(word, env, realHome), depth + 1);
      }
    };
    paths(said, 0);
  }
  // A file git read from, as git names it: relative, from the top of the working tree. Then the files it would
  // read that set nothing yet, and every file an include names, there or not: a fenced program could write
  // a hooks folder into any of them.
  const fromTop = (path: string) => (isAbsolute(path) ? path : resolve(base() ?? dir, path));
  const configs = all.flatMap((e) => (e.origin.startsWith('file:') ? [fromTop(e.origin.slice(5))] : []));
  for (const e of all) {
    if (!/^include(if\..+)?\.path$/.test(e.key) || !e.origin.startsWith('file:')) continue;
    const named = tilde(e.value, realHome);
    configs.push(isAbsolute(named) ? named : resolve(dirname(fromTop(e.origin.slice(5))), named));
  }
  const xdg = env.XDG_CONFIG_HOME || join(realHome, '.config');
  configs.push(...(env.GIT_CONFIG_GLOBAL !== undefined ? [env.GIT_CONFIG_GLOBAL] : [join(realHome, '.gitconfig'), join(xdg, 'git', 'config')]));
  if (env.GIT_CONFIG_SYSTEM && !env.GIT_CONFIG_NOSYSTEM) configs.push(env.GIT_CONFIG_SYSTEM);
  const keep = (paths: string[]) => [...new Set(paths)].filter((p) => !unprotectable(settled(p), realHome));
  return { programs: keep(programs), configs: keep(configs) };
}

export const gitPrograms = (dir: string, home: string, env: NodeJS.ProcessEnv = process.env): string[] => look(dir, home, env).programs;
export const gitConfigFiles = (dir: string, home: string, env: NodeJS.ProcessEnv = process.env): string[] => look(dir, home, env).configs;
// Both, from one look at git: what a fence around dir keeps.
export function gitGuards(dir: string, home: string, env: NodeJS.ProcessEnv = process.env): string[] {
  const { programs, configs } = look(dir, home, env);
  return [...new Set([...programs, ...configs])];
}

// A fence that refused writes to the home folder, or a folder above it, would refuse the agent's own state
// folders and every scratch folder below it; one that refused /dev would break every program that writes to
// /dev/null, which is also how people turn hooks off. git runs no hook from either.
const unprotectable = (path: string, home: string) => path === '/' || path === home || home.startsWith(`${path}/`) || path === '/dev' || path.startsWith('/dev/');
