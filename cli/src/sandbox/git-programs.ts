import { spawnSync } from 'node:child_process';
import { accessSync, closeSync, constants, existsSync, fstatSync, openSync, readdirSync, readSync, realpathSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, delimiter, dirname, isAbsolute, join, resolve } from 'node:path';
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
    return realpathSync.native(path);
  } catch {
    return undefined;
  }
};

const tilde = (path: string, home: string) => (path === '~' ? home : path.startsWith('~/') ? join(home, path.slice(2)) : path);

// The program a bare name starts, as the shell finds it on PATH, and the same name in each temporary folder on
// PATH before it, where a fenced program could put one that would be found first.
function onPath(name: string, path: string | undefined): string[] {
  const out: string[] = [];
  const scratch = scratchRoots({});
  for (const dir of (path ?? '').split(delimiter)) {
    if (!isAbsolute(dir)) continue;
    const file = join(dir, name);
    try {
      if (statSync(file).isFile()) {
        accessSync(file, constants.X_OK);
        out.push(file);
        return out;
      }
    } catch {}
    const real = settled(dir);
    if (scratch.some((r) => real === r || real.startsWith(`${r}/`))) out.push(file);
  }
  return out;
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

type Entry = { key: string; value: string };

// git config -z: each entry is the key, a newline and the value, and a key alone is git's true. With
// --show-scope --show-origin, two fields come before each.
function entries(listing: string, fields: number): (Entry & { scope?: string; origin?: string })[] {
  const parts = listing.split('\0');
  const out: (Entry & { scope?: string; origin?: string })[] = [];
  for (let i = 0; i + fields < parts.length; i += fields + 1) {
    const entry = parts[i + fields]!;
    const nl = entry.indexOf('\n');
    out.push({ ...(fields ? { scope: parts[i]!, origin: parts[i + 1]! } : {}), key: (nl === -1 ? entry : entry.slice(0, nl)).toLowerCase(), value: nl === -1 ? 'true' : entry.slice(nl + 1) });
  }
  return out;
}

// What the person's environment sets for git as config: git reads these as the command scope, after every file.
function fromEnv(env: NodeJS.ProcessEnv): Entry[] {
  const out: Entry[] = [];
  const count = Number(env.GIT_CONFIG_COUNT);
  for (let i = 0; Number.isInteger(count) && i < Math.min(count, 1000); i++) {
    const key = env[`GIT_CONFIG_KEY_${i}`];
    if (key) out.push({ key: key.toLowerCase(), value: env[`GIT_CONFIG_VALUE_${i}`] ?? '' });
  }
  for (const m of (env.GIT_CONFIG_PARAMETERS ?? '').matchAll(/'([^']*)'(?:='((?:[^'\\]|\\.)*)')?/g)) out.push({ key: m[1]!.toLowerCase(), value: m[2] ?? 'true' });
  // Programs git starts from the environment, in place of the settings that name them.
  for (const name of ['GIT_SSH_COMMAND', 'GIT_SSH', 'GIT_EDITOR', 'GIT_SEQUENCE_EDITOR', 'GIT_PAGER', 'GIT_ASKPASS', 'SSH_ASKPASS', 'GIT_EXTERNAL_DIFF', 'VISUAL', 'EDITOR', 'PAGER']) {
    if (env[name]) out.push({ key: 'core.editor', value: env[name]! });
  }
  return out;
}

// Every hook git runs, by name, from its hooks folder (githooks(5)).
const HOOKS = ['applypatch-msg', 'pre-applypatch', 'post-applypatch', 'pre-commit', 'pre-merge-commit', 'prepare-commit-msg', 'commit-msg', 'post-commit', 'pre-rebase', 'post-checkout', 'post-merge', 'pre-push', 'pre-receive', 'update', 'proc-receive', 'post-receive', 'post-update', 'reference-transaction', 'push-to-checkout', 'pre-auto-gc', 'post-rewrite', 'sendemail-validate', 'fsmonitor-watchman', 'p4-changelist', 'p4-prepare-changelist', 'p4-post-changelist', 'p4-pre-submit', 'post-index-change'];

// The first line of a small file git wrote, read without following a link; undefined when it is not one.
export function gitLine(file: string): string | undefined {
  let fd: number;
  try {
    fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch {
    return undefined;
  }
  try {
    const st = fstatSync(fd);
    if (!st.isFile() || st.size > 4096) return undefined;
    const buf = Buffer.alloc(st.size);
    readSync(fd, buf, 0, st.size, 0);
    return buf.toString('utf8').split('\n')[0];
  } catch {
    return undefined;
  } finally {
    closeSync(fd);
  }
}

const isFile = (path: string) => {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
};

// A config file's text, a link followed as git follows it, when it is a file of at most a megabyte.
function smallFile(file: string, cap = 1024 * 1024): string | undefined {
  let fd: number;
  try {
    fd = openSync(file, constants.O_RDONLY | constants.O_NONBLOCK);
  } catch {
    return undefined;
  }
  try {
    const st = fstatSync(fd);
    if (!st.isFile() || st.size > cap) return undefined;
    const buf = Buffer.alloc(st.size);
    readSync(fd, buf, 0, st.size, 0);
    return buf.toString('utf8');
  } catch {
    return undefined;
  } finally {
    closeSync(fd);
  }
}

// The repository a folder is in, as git finds it, read from the files: git's own answer needs a config it
// can read.
function findRepo(dir: string, home: string): { repo?: { top?: string; gitDir: string; commonDir: string }; passed: string[] } {
  // A folder git takes for a repository: HEAD, and objects and refs folders, each followed if a link.
  const isRepo = (d: string) => {
    try {
      return statSync(join(d, 'HEAD')).isFile() && statSync(join(d, 'objects')).isDirectory() && statSync(join(d, 'refs')).isDirectory();
    } catch {
      return false;
    }
  };
  const common = (gitDir: string) => {
    const named = firstLine(join(gitDir, 'commondir'))?.trim();
    return named ? resolve(gitDir, named) : gitDir;
  };
  // A .git git passed over: guarded too, since one written into it would be taken next time.
  const passed: string[] = [];
  for (let d = resolve(dir); ; d = dirname(d)) {
    const dot = join(d, '.git');
    let gitDir: string | undefined;
    try {
      // Followed, as git follows a .git that is a link.
      if (statSync(dot).isDirectory()) {
        if (isRepo(dot) || existsSync(join(dot, 'commondir'))) gitDir = realOr(dot) ?? dot;
        else passed.push(dot);
      } else gitDir = firstLine(dot)?.match(/^gitdir:\s*(.+?)\s*$/)?.[1] ?? (passed.push(dot), undefined);
    } catch {}
    if (gitDir) {
      gitDir = resolve(d, gitDir);
      return { repo: { top: d, gitDir, commonDir: common(gitDir) }, passed };
    }
    if (isRepo(d)) return { repo: { gitDir: d, commonDir: common(d) }, passed };
    // Above the home folder nothing is theirs.
    if (d === home || dirname(d) === d) return { passed };
  }
}

// The first line of a small file, a link followed as git follows it; undefined when it is not one. It does
// not wait on a FIFO.
function firstLine(file: string): string | undefined {
  return smallFile(file, 4096)?.split('\n')[0];
}

// The person's own checkouts of the repository: the folder its .git is in, and each worktree git keeps a
// record of, wherever it sits.
export function checkouts(commonDir: string): string[] {
  const found = basename(commonDir) === '.git' ? [dirname(commonDir)] : [];
  let records: string[] = [];
  try {
    records = readdirSync(join(commonDir, 'worktrees'));
  } catch {}
  for (const id of records) {
    const named = gitLine(join(commonDir, 'worktrees', id, 'gitdir'))?.trim();
    if (named && isAbsolute(named)) found.push(dirname(named));
  }
  return found;
}

// What git would run in dir, from every config file it could read there, those an include names whatever its
// condition, and the environment; the files themselves; and the repository's own folders. Where git cannot
// read a file, the file is still kept, and what it includes: this fails closed, and never throws.
function look(dir: string, home: string, env: NodeJS.ProcessEnv): { programs: string[]; configs: string[]; repo: string[]; links: string[] } {
  const realHome = realOr(home) ?? home;
  const places = Object.fromEntries(CONFIG_PLACES.flatMap((k) => (env[k] === undefined ? [] : [[k, env[k]!]])));
  // The person's git finds a repository the home folder itself is kept in (dotfiles), so that one's config
  // counts too; above the home folder nothing is theirs.
  const ceiling = [dirname(realHome), env.GIT_CEILING_DIRECTORIES].filter(Boolean).join(delimiter);
  const run = (args: string[], alone = false) => {
    try {
      // A file read alone is read by a git that loads no config of the person's as it starts, from a folder
      // that is in no repository: git reads the global config, and the includes in it, before any command.
      const own: Record<string, string> = alone ? { GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' } : { HOME: realHome, ...places, GIT_CEILING_DIRECTORIES: ceiling };
      const r = spawnSync('git', ['--no-pager', '--no-optional-locks', ...args], { cwd: alone ? '/' : dir, env: gitEnv(own), stdio: ['ignore', 'pipe', 'ignore'], timeout: TIMEOUT_MS });
      return r.status === 0 ? r.stdout.toString() : undefined;
    } catch {
      return undefined;
    }
  };
  // Where the files say the repository is, where the environment points git, and where git itself finds it:
  // all of them, so that no way of reading it leaves one out.
  const repos: { top?: string; gitDir: string; commonDir: string }[] = [];
  const found = existsSync(dir) ? findRepo(dir, realHome) : { passed: [] };
  if (found.repo) repos.push(found.repo);
  if (env.GIT_DIR) {
    const gitDir = resolve(dir, env.GIT_DIR);
    const named = gitLine(join(gitDir, 'commondir'))?.trim();
    repos.push({ ...(env.GIT_WORK_TREE ? { top: resolve(dir, env.GIT_WORK_TREE) } : {}), gitDir, commonDir: named ? resolve(gitDir, named) : gitDir });
  }

  const xdg = env.XDG_CONFIG_HOME || join(realHome, '.config');
  const files = new Set<string>(env.GIT_CONFIG_GLOBAL !== undefined ? [env.GIT_CONFIG_GLOBAL] : [join(realHome, '.gitconfig'), join(xdg, 'git', 'config')]);
  // The system config, where this git was built to read it, unless the person's git is told to read none.
  if (!env.GIT_CONFIG_NOSYSTEM) {
    const system = env.GIT_CONFIG_SYSTEM ?? run(['var', 'GIT_CONFIG_SYSTEM'], true)?.trim();
    // A git older than 2.42 cannot say: /etc/gitconfig, and the one under the prefix git was installed in.
    const prefix = system ? undefined : run(['--exec-path'], true)?.trim().replace(/\/(lib|libexec)\/git-core$/, '');
    for (const f of system ? [system] : ['/etc/gitconfig', ...(prefix && prefix !== '/usr' ? [join(prefix, 'etc', 'gitconfig')] : [])]) files.add(f);
  }
  const repoFiles = () => {
    for (const r of repos) for (const f of [join(r.commonDir, 'config'), join(r.gitDir, 'config.worktree')]) files.add(f);
  };
  repoFiles();

  // Each file on its own, its includes not followed but read as files of their own, whatever their condition.
  const all: Entry[] = [...fromEnv(env)];
  const read = new Set<string>();
  const readFiles = () => {
    for (const file of files) {
      if (read.has(file)) continue;
      read.add(file);
      if (read.size > 200) return;
      // Kept whatever it is; read only when it is a file, as a FIFO would hold the read up.
      if (!isAbsolute(file) || !isFile(file)) continue;
      const own = run(['config', '--file', file, '--no-includes', '--list', '-z'], true);
      let included: string[];
      if (own !== undefined) {
        const got = entries(own, 0);
        all.push(...got);
        included = got.filter((e) => /^include(if\..+)?\.path$/.test(e.key)).map((e) => e.value);
      } else {
        // A file git cannot read: every path = line in it, as it could be once mended.
        included = [...(smallFile(file) ?? '').matchAll(/^\s*path\s*=\s*"?(.+?)"?\s*$/gim)].map((m) => m[1]!);
      }
      for (const named of included) {
        const p = tilde(named, realHome);
        files.add(isAbsolute(p) ? p : resolve(dirname(file), p));
      }
    }
  };
  readFiles();

  // git's own reading follows every include in force, and would wait on a config that is not a file until
  // its time ran out: asked only when each is a file, or not there.
  if ([...files].every((f) => !existsSync(f) || isFile(f))) {
    const said = existsSync(dir) ? run(['rev-parse', '--path-format=absolute', '--absolute-git-dir', '--git-common-dir'])?.split('\n').filter(Boolean) : undefined;
    if (said?.length === 2) repos.unshift({ top: run(['rev-parse', '--show-toplevel'])?.trim() || undefined, gitDir: said[0]!, commonDir: said[1]! });
    repoFiles();
    // Trimates' own overrides come in the command scope and turn these off for its own git, not the person's.
    const listing = run(['config', '--list', '--show-scope', '--show-origin', '-z']);
    const listed = listing ? entries(listing, 2).filter((e) => e.scope !== 'command') : [];
    const from = repos[0]?.top ?? repos[0]?.gitDir ?? dir;
    for (const e of listed) if (e.origin?.startsWith('file:')) files.add(isAbsolute(e.origin.slice(5)) ? e.origin.slice(5) : resolve(from, e.origin.slice(5)));
    all.push(...listed);
    readFiles();
  }

  const repo = repos[0];
  // git runs hooks and config commands from the top of the working tree, or from .git in a bare repository,
  // so a relative path in either is taken from there; outside a repository, from where git runs.
  const base = repo?.top ?? repo?.gitDir ?? (existsSync(dir) ? resolve(dir) : undefined);
  const absolute = (path: string): string | undefined => {
    const p = tilde(path, realHome);
    if (isAbsolute(p)) return p;
    return base ? resolve(base, p) : undefined;
  };
  // The paths a word reads as: by ~ or with a /, after an option's = (--root=/x), glued to a short option
  // (-I/x), and each folder of a list (A=/x:/y).
  const pathsIn = (word: string): string[] => {
    const w = word.includes('=') ? word.slice(word.indexOf('=') + 1) : word;
    const glued = /^-[A-Za-z](?=[/~])/.test(w) ? w.slice(2) : w;
    const pieces = glued.includes(':') ? [glued, ...glued.split(':')] : [glued];
    return pieces.flatMap((p) => (p === '~' || p.startsWith('~/') || p.includes('/') ? [absolute(p)] : [])).filter((p): p is string => p !== undefined);
  };

  const programs: string[] = [];
  // Every value, not the last alone: git runs each credential helper it is given, and one set earlier and
  // overridden later costs nothing to guard.
  for (const { key, value: raw } of all) {
    if (key === 'core.hookspath') {
      const path = raw && absolute(raw);
      if (path) programs.push(path);
      continue;
    }
    const bang = BANG.test(key);
    if (!(COMMAND.test(key) || (bang && raw.trimStart().startsWith('!')))) continue;
    const value = bang ? raw.trimStart().slice(1) : raw.trim();
    if (!bang && BOOLEAN.test(value)) continue;
    const said = words(value, env, realHome);
    for (const path of [...anyPaths(value), ...anyPaths(expand(value, env, realHome))]) {
      const found = absolute(path);
      if (found) programs.push(found);
    }
    // A bare name is found on PATH; a credential helper's is git's git-credential-<name>.
    const first = said.find((w) => !/^\w+=/.test(w));
    if (first && pathsIn(first).length === 0) {
      const helper = key.startsWith('credential.') && key.endsWith('.helper');
      programs.push(...onPath(helper ? `git-credential-${first}` : first, env.PATH));
    }
    // A word with spaces in it is a quoted path, or a command a shell inside runs (sh -c): both are guarded,
    // the command by its own words.
    const paths = (ws: string[], depth: number): void => {
      for (const word of ws) {
        programs.push(...pathsIn(word));
        if (/\s/.test(word) && depth < 8) paths(words(word, env, realHome), depth + 1);
      }
    };
    paths(said, 0);
  }

  // A folder every program needs, as a hooks folder, is kept by the hooks git would run from it.
  const scratch = scratchRoots(env);
  // A path that leads where nothing can be refused, by a link of its own, keeps that link from being swapped.
  const links = new Set<string>();
  const keep = (paths: string[]) =>
    [...new Set(paths)].flatMap((p) => {
      const at = settled(p);
      if (unprotectable(at, realHome, scratch)) {
        if (resolve(p) !== at && !unprotectable(resolve(p), realHome, scratch)) links.add(resolve(p));
        return programs.includes(p) && all.some((e) => e.key === 'core.hookspath' && absolute(e.value) === p) && !at.startsWith('/dev') && at !== '/' ? HOOKS.map((h) => join(at, h)) : [];
      }
      return [p];
    });
  const own = repos.flatMap((r) => [r.gitDir, r.commonDir, ...(r.top ? [r.top] : []), ...checkouts(r.commonDir)]).concat(found.passed);
  const kept = { programs: keep(programs), configs: keep([...files]), repo: keep(own) };
  return { ...kept, links: [...links] };
}

export const gitPrograms = (dir: string, home: string, env: NodeJS.ProcessEnv = process.env): string[] => look(dir, home, env).programs;
export const gitConfigFiles = (dir: string, home: string, env: NodeJS.ProcessEnv = process.env): string[] => look(dir, home, env).configs;
// All of it, from one look: what a fence around dir keeps, and the links it keeps as themselves.
export function gitFence(dir: string, home: string, env: NodeJS.ProcessEnv = process.env): { protect: string[]; links: string[] } {
  const { programs, configs, repo, links } = look(dir, home, env);
  return { protect: [...new Set([...programs, ...configs, ...repo])], links };
}
export const gitGuards = (dir: string, home: string, env: NodeJS.ProcessEnv = process.env): string[] => gitFence(dir, home, env).protect;

// The folders the fence leaves writable to every program, as named and as they really are, and the
// temporary folder this process and the environment name.
function scratchRoots(env: NodeJS.ProcessEnv): string[] {
  const named = ['/tmp', '/var/tmp', '/var/folders', '/private/tmp', '/private/var/tmp', '/private/var/folders', tmpdir(), ...(env.TMPDIR ? [env.TMPDIR] : [])];
  return [...new Set(named.flatMap((p) => [p.replace(/\/+$/, '') || '/', settled(p)]))];
}

// A fence that refused writes to the home folder, a temporary folder every program writes to, or a folder
// above either, would refuse the agent's own state folders and every scratch folder; one that refused /dev
// would break every program that writes to /dev/null, which is also how people turn hooks off.
const unprotectable = (path: string, home: string, scratch: string[]) => path === '/' || path === '/dev' || path.startsWith('/dev/') || [home, ...scratch].some((r) => r === path || r.startsWith(`${path}/`));
