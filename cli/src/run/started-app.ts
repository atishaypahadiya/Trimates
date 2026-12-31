import { readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { readGit } from '../tools/shell.js';
import type { Answered } from './answered.js';

// Which app a run started, and which app each finding is in. A finding may be proved or ruled out only when it is
// in the app that was started: another app's headers say nothing of it. Folders are relative to the run's folder,
// '' being the folder itself; started is why not when Trimates cannot tell.
// answered: what it was that answered, which is not always a server.
export type AppScope = { answered?: Answered; started: string | { why: string }; ownerOf: (file: string) => string };

// What the VM saw answering on the app's port (vmrun/guest/guest.sh, listeners()), checked: every socket the
// app's processes listen on, and those processes with their parents, each folder and argument as the guest read
// it. The app wrote all of it, so none of it is ever shown: it only points at folders Trimates already knows.
// exe: the program itself, which is the kernel's to say.
export type SeenProc = { pid: number; ppid: number; cwd: string; argv: string[]; exe?: string };
export type Seen = { port: number; sockets: { port: number; pids: number[] }[]; procs: SeenProc[] };

// Where the VM puts the repository; the run's folder is inside it at the run's dir.
export const GUEST_ROOT = '/srv/app';

const MAX_SOCKETS = 64;
const MAX_PROCS = 64;
const MAX_ARGS = 256;

const isPid = (x: unknown): x is number => Number.isInteger(x) && (x as number) >= 0 && (x as number) < 2 ** 32;
const isPort = (x: unknown): x is number => Number.isInteger(x) && (x as number) > 0 && (x as number) < 65536;

function unbase64(x: unknown, max: number): string | undefined {
  if (typeof x !== 'string' || x.length > Math.ceil(max / 3) * 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(x)) return undefined;
  return Buffer.from(x, 'base64').toString('utf8');
}

// The guest's record in the one shape it writes, or undefined: anything else is no evidence at all.
export function readSeen(x: unknown): Seen | undefined {
  if (!x || typeof x !== 'object') return undefined;
  const r = x as { port?: unknown; sockets?: unknown; procs?: unknown };
  if (!isPort(r.port) || !Array.isArray(r.sockets) || !Array.isArray(r.procs) || r.sockets.length > MAX_SOCKETS || r.procs.length > MAX_PROCS) return undefined;
  const sockets: Seen['sockets'] = [];
  for (const s of r.sockets as unknown[]) {
    const o = s as { port?: unknown; pids?: unknown } | null;
    if (!o || !isPort(o.port) || !Array.isArray(o.pids) || o.pids.length > MAX_PROCS || !o.pids.every(isPid)) return undefined;
    sockets.push({ port: o.port, pids: o.pids as number[] });
  }
  const procs: SeenProc[] = [];
  for (const p of r.procs as unknown[]) {
    const o = p as { pid?: unknown; ppid?: unknown; cwd?: unknown; argv?: unknown; exe?: unknown } | null;
    if (!o || !isPid(o.pid) || !isPid(o.ppid)) return undefined;
    const cwd = unbase64(o.cwd, 4096);
    const argv = unbase64(o.argv, 16384);
    const exe = o.exe === undefined ? undefined : unbase64(o.exe, 4096);
    if (cwd === undefined || argv === undefined || (o.exe !== undefined && exe === undefined)) return undefined;
    // readlink without -n ends the folder with a newline.
    procs.push({ pid: o.pid, ppid: o.ppid, cwd: cwd.replace(/\n$/, ''), argv: argv.split('\0').filter((a) => a !== '').slice(0, MAX_ARGS), ...(exe ? { exe } : {}) });
  }
  return { port: r.port, sockets, procs };
}

type Pkg = { name?: string; scripts: Record<string, string> };

// Only tracked package.json files count: one the build or an install wrote is not an app of the repository's.
// undefined when git could not list them, which is never read as a repository with none.
function packages(folder: string): Map<string, Pkg> | undefined {
  const out = new Map<string, Pkg>();
  const listed = readGit(['-c', 'core.quotePath=false', 'ls-files', '-z', '--', 'package.json', ':(glob)**/package.json'], folder);
  if (listed === undefined) return undefined;
  for (const file of listed.split('\0').filter(Boolean)) {
    if (file.split('/').includes('node_modules')) continue;
    const dir = posix.dirname(file) === '.' ? '' : posix.dirname(file);
    try {
      const j = JSON.parse(readFileSync(join(folder, file), 'utf8')) as { name?: unknown; scripts?: unknown };
      const scripts = j.scripts && typeof j.scripts === 'object' && !Array.isArray(j.scripts) ? (Object.fromEntries(Object.entries(j.scripts).filter(([, v]) => typeof v === 'string')) as Record<string, string>) : {};
      out.set(dir, { ...(typeof j.name === 'string' ? { name: j.name } : {}), scripts });
    } catch {
      out.set(dir, { scripts: {} });
    }
  }
  return out;
}

const clean = (p: string) => posix.normalize(p.replace(/^\{|\}$/g, '')).replace(/^\.\/|\/$/g, '').replace(/^\.$/, '');

// An argument that is a path: one word, not a URL, with a folder in it or a source file's extension.
const PATHLIKE = /^[^\s:]*(\/|\.(?:[cm]?[jt]sx?|py|rb|php)$)/;
const valueOf = (arg: string) => /^--?[\w-]+=(.*)$/.exec(arg)?.[1] ?? arg;

// The app, or why it can't be told.
type Opinion = { app: string } | { why: string };
// left: the steps still to be read. The repository writes the scripts, so the reading is bounded in all, not
// only in depth: one script can start many others.
type Ctx = { pkgs: Map<string, Pkg>; ownerOf: (f: string) => string; left: number };
const STEPS = 200;
const MAX_COMMAND = 4096;
const TOO_MUCH = 'runs more scripts than Trimates reads';

// Which app the VM's evidence says answered on the port. From the process holding the port up through its
// parents, the first that points into one app decides: by its working folder, or by a path among its arguments,
// as wrangler names apps/web/dist from the top folder. One that points at two apps, or another server of the
// app's unit that is another app's, leaves it unknown.
function fromSeen(seen: Seen, root: string, { ownerOf }: Ctx): Opinion {
  const procs = new Map(seen.procs.map((p) => [p.pid, p]));
  // A path inside the run's folder, relative to it; undefined outside it, or inside node_modules, where every
  // app's tools live and so none is named.
  const inFolder = (path: string) => {
    const p = posix.normalize(path);
    if (p !== root && !p.startsWith(`${root}/`)) return undefined;
    const rel = p.slice(root.length + 1);
    return rel.split('/').includes('node_modules') ? undefined : rel;
  };
  const pointsAt = (p: SeenProc): Set<string> => {
    const apps = new Set<string>();
    const cwd = inFolder(p.cwd);
    // Being at the top says nothing: tools run from there for every app.
    if (cwd !== undefined && ownerOf(cwd) !== '') apps.add(ownerOf(cwd));
    for (const a of p.argv) {
      const word = valueOf(a);
      if (!PATHLIKE.test(word)) continue;
      const at = inFolder(word.startsWith('/') ? word : posix.join(p.cwd, word));
      if (at !== undefined && at !== '') apps.add(ownerOf(at));
    }
    return apps;
  };
  const chain = (pid: number): SeenProc[] => {
    const out: SeenProc[] = [];
    for (let p = procs.get(pid); p && out.length < MAX_PROCS && !out.includes(p); p = procs.get(p.ppid)) out.push(p);
    return out;
  };
  // The first process up the chain that names an app decides; a chain that names only the top folder is its.
  const appOf = (pid: number): string | 'several' | undefined => {
    let top = false;
    for (const p of chain(pid)) {
      const apps = pointsAt(p);
      const named = [...apps].filter((a) => a !== '');
      if (named.length > 1) return 'several';
      if (named.length === 1) return named[0]!;
      if (apps.has('')) top = true;
    }
    return top ? '' : undefined;
  };

  // The guest stops at MAX_PROCS: a record that reached it, or names a server it does not describe, may have
  // left out the server that matters.
  if (seen.procs.length >= MAX_PROCS || seen.sockets.some((s) => s.pids.some((pid) => !procs.has(pid)))) return { why: 'the VM’s record of the servers it saw is not complete' };
  const holders = [...new Set(seen.sockets.filter((s) => s.port === seen.port).flatMap((s) => s.pids))];
  if (!holders.length) return { why: `no process of the app listened on port ${seen.port} in the VM` };
  const found = new Set(holders.map(appOf));
  if (found.has('several')) return { why: `the server on port ${seen.port} in the VM points at more than one app` };
  if (found.has(undefined) || found.size > 1) return { why: `the processes on port ${seen.port} in the VM do not name one folder of the repository` };
  const app = [...found][0] as string;

  // Any other server of the app's unit that is another app's: a proxy in front of two apps, two apps side by
  // side, or one app's server starting another's. A worker of the same app, which names nothing or the same
  // app, is no other.
  const family = new Set(holders.flatMap((h) => chain(h).map((p) => p.pid)));
  for (const s of seen.sockets) {
    if (s.port === seen.port) continue;
    for (const pid of s.pids) {
      if (family.has(pid)) continue;
      const other = appOf(pid);
      if (other !== undefined && other !== app) return { why: `another server in the VM, on port ${s.port}, is ${other === 'several' ? 'more than one app' : appName(other)}'s` };
    }
  }
  return { app };
}

// The start command, read as the shell runs it: a second opinion only. Reasons here follow the command's text.

const SEVERAL = /^(turbo|nx|lerna|concurrently|npm-run-all|run-p|run-s|--workspaces|-ws|-r|--recursive|--parallel)$/;
const TARGET = new Set(['--prefix', '-C', '--dir', '-w', '--workspace', '--filter', '-F']);
const BUILTIN = new Set(['install', 'i', 'ci', 'add', 'test', 'build']);
// Steps that serve nothing: they wait, say something, or set the shell up.
const IDLE = new Set(['wait', 'sleep', 'true', ':', 'echo', 'printf', 'exit', 'set', 'export', 'unset', 'trap', 'curl', 'wget', 'test', '[']);
// What a server's output is piped through.
const FILTERS = new Set(['tee', 'cat', 'grep', 'sed', 'awk', 'head', 'tail', 'logger', 'pino-pretty', 'ts']);
// Words before a program that leave it the program.
const PREFIX = new Set(['exec', 'nohup', 'time', 'env', 'command']);

// The words of a command, its operators as words of their own and its redirections left out; undefined when it
// uses grouping, substitution, a here-document or control flow, which this does not follow.
function tokens(command: string): string[] | undefined {
  const c = command.replace(/\$\{(\w+)\}/g, '$$$1');
  if (/[`(){}]|<</.test(c) || /(^|[\s;&|])(if|then|for|while|until|case|function|do|done)(?=$|[\s;&|])/.test(c)) return undefined;
  const out: string[] = [];
  let cur = '';
  let has = false;
  const push = () => {
    if (has) out.push(cur);
    cur = '';
    has = false;
  };
  for (let i = 0; i < c.length; ) {
    const ch = c[i]!;
    if (ch === "'" || ch === '"') {
      const j = c.indexOf(ch, i + 1);
      if (j < 0) return undefined;
      cur += c.slice(i + 1, j);
      has = true;
      i = j + 1;
    } else if (ch === '\\') {
      cur += c[i + 1] ?? '';
      has = true;
      i += 2;
    } else if (ch === '\n' || ch === ';') {
      push();
      out.push(';');
      i++;
    } else if (/\s/.test(ch)) {
      push();
      i++;
    } else if ((ch === '&' || ch === '|') && c[i + 1] === ch) {
      push();
      out.push(ch + ch);
      i += 2;
    } else if (ch === '|') {
      push();
      out.push('|');
      i += c[i + 1] === '&' ? 2 : 1;
    } else if (ch === '&' && has && /^\d*[<>]+$/.test(cur)) {
      cur += ch;
      i++;
    } else if (ch === '&' && c[i + 1] === '>') {
      push();
      cur = '&>';
      has = true;
      i += 2;
    } else if (ch === '&') {
      push();
      out.push('&');
      i++;
    } else if (ch === '<' || ch === '>') {
      if (!/^\d*[<>]*$/.test(cur)) push();
      cur += ch;
      has = true;
      i++;
    } else {
      cur += ch;
      has = true;
      i++;
    }
  }
  push();
  // A redirection's file goes with it: >log, 2>&1, or > and then its file.
  const words: string[] = [];
  for (let i = 0; i < out.length; i++) {
    const w = out[i]!;
    if (/^(\d*|&)[<>]/.test(w)) {
      if (/^(\d*|&)[<>]+$/.test(w)) i++;
      continue;
    }
    words.push(w);
  }
  return words;
}

type Step = { words: string[]; cwd: string | undefined };

// A command's words without the settings and wrappers before its program.
function bare(words: string[]): string[] {
  let i = 0;
  while (i < words.length && (/^\w+=/.test(words[i]!) || PREFIX.has(words[i]!))) i++;
  if (words[i] === 'timeout') i += 2;
  return words.slice(i);
}

// The steps of a command that may still be running once it has started: the last step of each list put in the
// background, and the last step of the last list run in the foreground. cd is followed, and a background list's
// stays in it, as in the subshell bash runs it in.
function servers(words: string[], cwd: string): Step[] | { why: string } {
  const lists: { bg: boolean; steps: string[][] }[] = [];
  let steps: string[][] = [];
  let step: string[] = [];
  for (const w of words) {
    if (w === '&&' || w === '||' || w === ';' || w === '&') {
      steps.push(step);
      step = [];
      if (w === ';' || w === '&') {
        lists.push({ bg: w === '&', steps });
        steps = [];
      }
    } else step.push(w);
  }
  steps.push(step);
  lists.push({ bg: false, steps });

  const out: Step[] = [];
  let last: Step | undefined;
  let here: string | undefined = cwd;
  for (const list of lists) {
    let at: string | undefined = here;
    let server: Step | undefined;
    for (const s of list.steps.filter((x) => x.length)) {
      const pipeline: string[][] = [[]];
      for (const w of s) {
        if (w === '|') pipeline.push([]);
        else pipeline.at(-1)!.push(w);
      }
      if (pipeline.length === 1 && pipeline[0]![0] === 'cd') {
        const to = pipeline[0]![1];
        at = to !== undefined && at !== undefined && !/^[/~-]/.test(to) ? clean(posix.join(at, to)) : undefined;
        if (at?.startsWith('..')) at = undefined;
        continue;
      }
      const real = pipeline.map(bare).filter((p) => p.length && !IDLE.has(p[0]!) && !FILTERS.has(p[0]!));
      if (real.length > 1) return { why: 'pipes one program into another' };
      if (real.length) server = { words: real[0]!, cwd: at };
    }
    if (list.bg) {
      if (server) out.push(server);
    } else {
      here = at;
      if (server) last = server;
    }
  }
  if (last) out.push(last);
  return out;
}

function startedBy(command: string, cwd: string, ctx: Ctx, depth: number): Opinion {
  if (command.length > MAX_COMMAND) return { why: TOO_MUCH };
  const words = tokens(command);
  if (!words) return { why: 'uses shell syntax Trimates does not follow' };
  const found = servers(words, cwd);
  if ('why' in found) return found;
  if (!found.length) return { why: 'has no part that reads as a server' };
  const apps = new Set<string>();
  for (const s of found) {
    if (--ctx.left < 0) return { why: TOO_MUCH };
    const one = stepApp(s, ctx, depth);
    if ('why' in one) return one;
    apps.add(one.app);
  }
  return apps.size > 1 ? { why: 'starts more than one app' } : { app: [...apps][0]! };
}

function stepApp({ words, cwd }: Step, ctx: Ctx, depth: number): Opinion {
  if (cwd === undefined) return { why: "changes to a folder Trimates can't follow" };
  const { pkgs, ownerOf } = ctx;
  const byName = (x: string) => {
    const d = clean(posix.join(cwd, x));
    if (pkgs.has(d)) return d;
    return [...pkgs].find(([, p]) => p.name === x)?.[0];
  };
  const [program, ...args] = words;
  // The form a Dockerfile gives a command of several steps.
  if (/^(?:\/(?:usr\/)?bin\/)?(?:sh|bash|dash|ash)$/.test(program ?? '') && /^-[a-z]*c$/.test(args[0] ?? '')) {
    if (args[1] === undefined || args[1].includes('$')) return { why: 'uses shell syntax Trimates does not follow' };
    return depth >= 3 ? { why: TOO_MUCH } : startedBy(args[1], cwd, ctx, depth + 1);
  }
  if (words.some((w) => SEVERAL.test(w))) return { why: 'starts more than one app' };
  if (program === 'yarn' && args[0] === 'workspace') {
    const app = args[1] === undefined ? undefined : byName(args[1]);
    return app === undefined ? { why: 'names no app Trimates can find' } : { app };
  }
  // Bun runs a file by its name, with or without run, and its own options come before it.
  if (program === 'bun') {
    const file = args.filter((a) => a !== 'run' && !a.startsWith('-'))[0];
    if (file !== undefined && /[/.]/.test(file) && pkgs.get(ownerOf(cwd))?.scripts[file] === undefined) return fromArgs(args, cwd, ctx);
  }
  if (program !== 'npm' && program !== 'pnpm' && program !== 'yarn' && program !== 'bun') return fromArgs(args, cwd, ctx);
  const targets: string[] = [];
  const rest: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    const eq = /^(--?[\w-]+)=(.*)$/.exec(a);
    if (eq && TARGET.has(eq[1]!)) targets.push(eq[2]!);
    else if (TARGET.has(a) && args[i + 1] !== undefined) targets.push(args[++i]!);
    else rest.push(a);
  }
  if (targets.length > 1) return { why: 'starts more than one app' };
  // npm and the others run a script in the nearest package at or above the folder they start in.
  let pkg = ownerOf(cwd);
  let at = cwd;
  if (targets.length === 1) {
    const t = byName(targets[0]!);
    if (t === undefined) return { why: 'names no app Trimates can find' };
    pkg = t;
    at = t;
  }
  const sub = rest[0] === 'run' || rest[0] === 'run-script' ? rest[1] : rest[0];
  if (sub === undefined || sub.startsWith('-') || BUILTIN.has(sub)) return { app: pkg };
  if (sub === 'exec' || sub === 'dlx' || sub === 'x') return fromArgs(rest.slice(1), at, ctx);
  const script = pkgs.get(pkg)?.scripts[sub];
  if (script === undefined) {
    // npm's own start, when package.json has none.
    if (sub === 'start' && program === 'npm') return fromArgs(['server.js'], pkg, ctx);
    // `pnpm vite` runs a binary, not a script; only npm says that a missing script is an error.
    return program === 'npm' ? { why: 'runs a script package.json does not have' } : { app: pkg };
  }
  return depth >= 3 ? { app: pkg } : startedBy(script, pkg, ctx, depth + 1);
}

// A program run in cwd: the app a path among its arguments is in, or else the app its folder is in.
function fromArgs(args: string[], cwd: string, { ownerOf }: Ctx): Opinion {
  const apps = new Set<string>();
  for (const a of args) {
    const word = valueOf(a);
    if (!PATHLIKE.test(word) || word.startsWith('/')) continue;
    const at = clean(posix.join(cwd, word));
    if (at.startsWith('..') || at === '' || at.split('/').includes('node_modules')) continue;
    apps.add(ownerOf(at));
  }
  const named = [...apps].filter((a) => a !== '');
  if (named.length > 1) return { why: 'runs files of more than one app' };
  if (named.length === 1) return { app: named[0]! };
  if (ownerOf(cwd) !== '' || apps.has('')) return { app: ownerOf(cwd) };
  return { why: 'names no app of the several in this folder' };
}

const UNLISTED = 'git could not list the packages in the repository';
function context(folder: string): Ctx & { dirs: string[]; listed: boolean } {
  const read = packages(folder);
  const pkgs = read ?? new Map<string, Pkg>();
  const dirs = [...pkgs.keys()].sort((a, b) => b.length - a.length);
  const ownerOf = (file: string) => {
    const f = clean(file);
    return dirs.find((d) => d !== '' && (f === d || f.startsWith(`${d}/`))) ?? '';
  };
  return { pkgs, ownerOf, dirs, left: STEPS, listed: read !== undefined };
}

// What the start command alone says, as `${start} ${why}` when it can't say.
export function readStart(folder: string, start: string): Opinion {
  const ctx = context(folder);
  if (!ctx.listed) return { why: `${start} could not be read, since ${UNLISTED}` };
  const read = startedBy(start, '', ctx, 0);
  return 'why' in read ? { why: `${start} ${read.why}` } : read;
}

// seen: what the VM saw answer on the app's port, or undefined when it said nothing Trimates can read. dir: the
// run's folder within the repository, which the VM puts under GUEST_ROOT.
export function appScope(folder: string, start: string, seen: Seen | undefined, dir = ''): AppScope {
  const ctx = context(folder);
  const { ownerOf } = ctx;
  if (!ctx.listed) return { started: { why: UNLISTED }, ownerOf };
  // A folder with one package, or none, holds one app: whatever starts, starts it.
  if (ctx.dirs.filter((d) => d !== '').length === 0) return { started: '', ownerOf };
  if (!seen) return { started: { why: 'the VM did not say which process answered on the app’s port' }, ownerOf };
  const vm = fromSeen(seen, dir ? posix.join(GUEST_ROOT, dir) : GUEST_ROOT, ctx);
  if ('why' in vm) return { started: vm, ownerOf };
  const read = startedBy(start, '', ctx, 0);
  if ('why' in read) return { started: { why: `the VM saw ${appName(vm.app)} answer, but ${start} ${read.why}` }, ownerOf };
  if (read.app !== vm.app) return { started: { why: `the VM saw ${appName(vm.app)} answer, but ${start} reads as starting ${appName(read.app)}` }, ownerOf };
  return { started: vm.app, ownerOf };
}

// The same, for an app Trimates started in its own folder: appDir, within the run's folder, with start run there.
// It is that app only when the VM saw it answer and the command reads as starting it, so a verdict is never taken
// from another app's server.
// from: the folder start runs in when it is not the app's own. start is undefined when the project's own file has
// already said which app it starts, and what the VM saw answer decides.
export function appScopeFor(folder: string, appDir: string, seen: Seen | undefined, dir: string, start: string | undefined, from = appDir): AppScope {
  const ctx = context(folder);
  const { ownerOf } = ctx;
  if (!ctx.listed) return { started: { why: UNLISTED }, ownerOf };
  const want = ownerOf(appDir);
  if (ctx.dirs.filter((d) => d !== '').length === 0) return { started: '', ownerOf };
  if (!seen) return { started: { why: 'the VM did not say which process answered' }, ownerOf };
  const vm = fromSeen(seen, dir ? posix.join(GUEST_ROOT, dir) : GUEST_ROOT, ctx);
  if ('why' in vm) return { started: vm, ownerOf };
  if (vm.app !== want) return { started: { why: `the VM saw ${appName(vm.app)} answer, not ${appName(want)}` }, ownerOf };
  // The command is the repository's or the person's, and these reasons reach the model: it is not quoted in them.
  if (start === undefined) return { started: want, ownerOf };
  const read = startedBy(start, clean(from), ctx, 0);
  if ('why' in read) return { started: { why: `the VM saw ${appName(vm.app)} answer, but its start command ${read.why}` }, ownerOf };
  return read.app === want ? { started: want, ownerOf } : { started: { why: `the VM saw ${appName(vm.app)} answer, but its start command reads as starting ${appName(read.app)}` }, ownerOf };
}

export const appName = (dir: string) => (dir === '' ? 'the top-level package' : dir);
