import { spawn } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { scrub } from '../term/errors.js';
import { blocked, failed } from './fs.js';
import { holdsSecrets, isSecret, resolvePath, SECRET_GLOBS, tidy } from './paths.js';
import type { Tool, ToolContext, ToolOutcome } from './types.js';
import { globToRegExp } from './walk.js';

export const NEEDS_WRITE = 'Command requires write/execution permission (not enabled in read-only mode yet).';
export const DEFAULT_TIMEOUT_MS = 15_000;
export const MAX_TIMEOUT_MS = 60_000;
// A command that ignores SIGTERM gets this long before SIGKILL.
export const KILL_GRACE_MS = 2000;
const MAX_OUTPUT = 1024 ** 2;

type Piece = { text: string; quoted: boolean };
export type Word = Piece[];
export type Parsed = { segments: Word[][]; ops: string[] };
export type Refusal = { kind: 'write' | 'blocked' | 'wide' | 'syntax'; message: string; path?: string };

const value = (w: Word) => w.map((p) => p.text).join('');
const GLOB = /[*?[]/;
const globby = (w: Word) => w.some((p) => !p.quoted && GLOB.test(p.text));

// The command as words and the operators between commands, as sh would read it, or what makes it unsafe to
// read at all: every expansion, substitution, redirection, background job or subshell is refused outright,
// so nothing the command does is hidden from the check.
export function lex(command: string, home: string): Parsed | Refusal {
  const segments: Word[][] = [[]];
  const ops: string[] = [];
  let word: Word | undefined;
  const refuse = (message: string): Refusal => ({ kind: 'write', message });
  const add = (text: string, quoted: boolean) => {
    word ??= [];
    const last = word.at(-1);
    if (last && last.quoted === quoted) last.text += text;
    else word.push({ text, quoted });
  };
  const end = () => {
    if (word) segments.at(-1)!.push(word);
    word = undefined;
  };
  const op = (o: string) => {
    end();
    if (!segments.at(-1)!.length) return false;
    ops.push(o);
    segments.push([]);
    return true;
  };
  for (let i = 0; i < command.length; i++) {
    const c = command[i]!;
    if (c === ' ' || c === '\t') end();
    else if (c === '\n' || c === '\r') return refuse('it runs more than one line');
    else if (c === '|' || c === ';' || c === '&') {
      const two = command[i + 1] === c && c !== ';' ? c + c : c;
      if (two === '&') return refuse('it runs something in the background');
      if (!op(two)) return { kind: 'syntax', message: `nothing comes before ${two}` };
      i += two.length - 1;
    } else if (c === '>' || c === '<') return refuse('it redirects input or output');
    else if (c === '$') return refuse('it expands a variable or runs a substitution');
    else if (c === '`') return refuse('it runs a command substitution');
    else if (c === '(' || c === ')') return refuse('it runs a subshell');
    else if (c === '#' && !word) return refuse('it has a comment');
    else if (c === '\\') {
      if (i + 1 >= command.length) return { kind: 'syntax', message: 'it ends in a backslash' };
      add(command[++i]!, true);
    } else if (c === "'") {
      const close = command.indexOf("'", i + 1);
      if (close === -1) return { kind: 'syntax', message: 'a quote is not closed' };
      add(command.slice(i + 1, close), true);
      i = close;
    } else if (c === '"') {
      let j = i + 1;
      let text = '';
      for (; j < command.length && command[j] !== '"'; j++) {
        const d = command[j]!;
        if (d === '$' || d === '`') return refuse('it expands something inside double quotes');
        if (d === '\\' && '"\\'.includes(command[j + 1] ?? '')) text += command[++j];
        else text += d;
      }
      if (j >= command.length) return { kind: 'syntax', message: 'a quote is not closed' };
      add(text, true);
      i = j;
    } else if (c === '~' && !word && (i + 1 === command.length || ' \t/|;&'.includes(command[i + 1]!))) add(home, true);
    else if (c === '~' && !word) return refuse('it names another user\'s home folder');
    else add(c, false);
  }
  end();
  if (!segments.at(-1)!.length) return { kind: 'syntax', message: ops.length ? `nothing comes after ${ops.at(-1)}` : 'the command is empty' };
  return { segments, ops };
}

// Commands that only read, with any arguments, apart from the few named below.
const READERS = new Set([
  'ls', 'pwd', 'cat', 'head', 'tail', 'wc', 'file', 'stat', 'du', 'df', 'which', 'type', 'uname', 'sw_vers', 'ps', 'lsof', 'grep', 'egrep', 'fgrep',
  'rg', 'echo', 'printf', 'sort', 'cut', 'tr', 'basename', 'dirname', 'realpath', 'readlink', 'whoami', 'id', 'tree', 'sleep', 'true', 'false', 'diff',
  'cmp', 'comm', 'md5', 'shasum', 'column', 'nl', 'jq', 'od', 'hexdump', 'strings', 'uptime', 'date', 'hostname', 'find', 'git', 'node', 'python3',
  'python', 'npm', 'gh', 'env', 'printenv',
]);
// Flags with which an otherwise read-only command writes or runs something.
const WRITING_FLAGS: Record<string, RegExp> = {
  sort: /^(-[A-Za-z]*o|--output|--compress-program)/,
  tree: /^-[A-Za-z]*o$/,
  file: /^-C$/,
  rg: /^--pre/,
  find: /^-(delete|exec|execdir|ok|okdir|fprint|fprint0|fprintf|fls)$/,
  date: /^-s$/,
};
// Commands that walk a whole tree, and so must not start at the home folder or above it.
const RECURSIVE = (cmd: string, args: string[]) =>
  cmd === 'rg' || cmd === 'find' || cmd === 'du' || cmd === 'tree' || ((cmd === 'grep' || cmd === 'egrep' || cmd === 'fgrep') && args.some((a) => /^(-[a-zA-Z]*[rR]|--recursive|--dereference-recursive)/.test(a))) || (cmd === 'ls' && args.some((a) => /^-[a-zA-Z]*R/.test(a)));

const GIT_READ = new Set(['status', 'log', 'diff', 'show', 'rev-parse', 'ls-files', 'ls-tree', 'blame', 'shortlog', 'describe', 'cat-file', 'grep', 'rev-list', 'merge-base', 'name-rev', 'whatchanged', 'version', 'count-objects']);

function gitRefusal(args: string[]): string | undefined {
  let i = 0;
  while (i < args.length && args[i]!.startsWith('-')) {
    const a = args[i]!;
    if (a === '--no-pager' || a === '-P' || a === '--no-optional-locks') i++;
    else if (a === '-C') i += 2;
    else return `git ${a} is not allowed in read-only mode`;
  }
  const [sub, ...rest] = args.slice(i);
  if (!sub) return undefined;
  if (rest.some((a) => /^(--output|--ext-diff)/.test(a))) return 'it writes its output to a file or runs an external diff';
  if (GIT_READ.has(sub)) return undefined;
  const has = (re: RegExp) => rest.some((a) => re.test(a));
  const positional = rest.filter((a) => !a.startsWith('-'));
  switch (sub) {
    case 'branch': {
      const READ = /^(-a|-r|-v|-vv|--all|--remotes|--verbose|-l|--list|--show-current|--contains|--no-contains|--merged|--no-merged|--points-at|--column|--no-column|--no-color|--color(=.*)?|--sort=.*|--format=.*)$/;
      if (rest.every((a) => !a.startsWith('-') || READ.test(a)) && (!positional.length || has(/^(-l|--list|--contains|--no-contains|--merged|--no-merged|--points-at)$/))) return undefined;
      break;
    }
    case 'tag':
      if (rest.every((a) => !a.startsWith('-') || /^(-l|--list|-n\d*|--contains|--no-contains|--merged|--no-merged|--points-at|--sort=.*|--format=.*)$/.test(a)) && (!positional.length || has(/^(-l|--list)$/))) return undefined;
      break;
    case 'remote':
      if (!rest.length || (rest.length === 1 && /^(-v|--verbose)$/.test(rest[0]!)) || rest[0] === 'get-url') return undefined;
      break;
    case 'stash':
    case 'worktree':
      if (rest[0] === 'list' || (sub === 'stash' && rest[0] === 'show')) return undefined;
      break;
    case 'reflog':
      if (!rest.length || rest[0] === 'show') return undefined;
      break;
    case 'config':
      if (has(/^(--get|--get-all|--get-regexp|--list|-l)$/) && rest.every((a) => !a.startsWith('-') || /^(--get|--get-all|--get-regexp|--list|-l|--global|--local|--system|--show-origin|--show-scope|--name-only|-z|--null)$/.test(a))) return undefined;
      break;
  }
  return `git ${sub} ${rest.join(' ')}`.trim() + ' can change the repository';
}

function commandRefusal(cmd: string, args: string[]): string | undefined {
  if (cmd.includes('/')) return `${cmd} runs a program by its path`;
  if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(cmd)) return 'it sets an environment variable for the command';
  if (!READERS.has(cmd)) return `${cmd} is not a command Trimates knows to be read-only`;
  const flag = WRITING_FLAGS[cmd];
  if (flag && args.some((a) => flag.test(a))) return `${cmd} ${args.find((a) => flag.test(a))} writes or runs something`;
  switch (cmd) {
    case 'git':
      return gitRefusal(args);
    case 'node':
    case 'python':
    case 'python3':
      return args.length === 1 && /^(--version|-v|-V)$/.test(args[0]!) ? undefined : `${cmd} runs code; only ${cmd} --version is read-only`;
    case 'npm':
      return args.length && /^(ls|list|ll|la|--version|-v)$/.test(args[0]!) ? undefined : `npm ${args[0] ?? ''} can install or run scripts`.trim();
    case 'gh':
      return /^(pr|issue|run|release)$/.test(args[0] ?? '') && /^(view|list|status|diff|checks)$/.test(args[1] ?? '') ? undefined : args[0] === 'repo' && args[1] === 'view' ? undefined : `gh ${args.slice(0, 2).join(' ')} is not a read-only gh command`;
    case 'env':
      return args.length ? 'env with arguments runs a command' : undefined;
    case 'printenv':
      if (!args.every((a) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(a))) return 'printenv takes only variable names';
      return args.find((a) => SENSITIVE_VAR.test(a)) ? `printenv ${args.find((a) => SENSITIVE_VAR.test(a))} would print a credential` : undefined;
    case 'jq':
      // jq can read the environment itself, past the masking env and printenv get.
      return args.some((a) => /\benv\b|\$ENV/.test(a)) ? 'jq reading the environment would print credentials' : undefined;
    case 'hostname':
      return args.length ? 'hostname with arguments changes it' : undefined;
    case 'date':
      return args.every((a) => a.startsWith('+') || a.startsWith('-')) ? undefined : 'date with a value sets the clock';
  }
  return undefined;
}

// What a glob in the last part of a path would match, as sh expands it: no dot files unless asked for.
function expand(word: string, cwd: string): string[] {
  const abs = resolvePath(word, { cwd });
  const dir = dirname(abs);
  if (GLOB.test(dir)) return [];
  const base = abs.slice(dir.length + 1);
  const re = globToRegExp(base);
  try {
    return readdirSync(dir)
      .filter((n) => (base.startsWith('.') || !n.startsWith('.')) && re.test(n))
      .map((n) => join(dir, n));
  } catch {
    return [];
  }
}

// The words a command reads as files or folders: every operand that looks like a path or names one that
// exists, and the value of every --flag=value. A glob is expanded here the way sh will expand it.
function pathsIn(words: Word[], cwd: string): { paths: string[]; unchecked?: string } {
  const out: string[] = [];
  for (let i = 1; i < words.length; i++) {
    const w = words[i]!;
    const v = value(w);
    if (globby(w)) {
      if (GLOB.test(dirname(v))) return { paths: out, unchecked: v };
      out.push(...expand(v, cwd));
      continue;
    }
    const candidate = v.startsWith('-') ? (v.includes('=') ? v.slice(v.indexOf('=') + 1) : '') : v;
    if (!candidate) continue;
    if (candidate.includes('/') || candidate.startsWith('.') || existsSync(resolvePath(candidate, { cwd }))) out.push(resolvePath(candidate, { cwd }));
  }
  return { paths: out };
}

// Why a command cannot run in read-only mode, or nothing when it can. Fails closed: whatever is not known
// to be safe is refused.
export function refusal(command: string, ctx: Pick<ToolContext, 'home'> & { cwd: string }): Refusal | undefined {
  const parsed = lex(command, ctx.home);
  if ('kind' in parsed) return parsed;
  for (const words of parsed.segments) {
    const [cmd, ...args] = words.map(value);
    const why = commandRefusal(cmd!, args);
    if (why) return { kind: 'write', message: why };
    let cwd = ctx.cwd;
    if (cmd === 'git' && args[0] === '-C' && args[1]) cwd = resolvePath(args[1], { cwd, home: ctx.home });
    const { paths, unchecked } = pathsIn(words, ctx.cwd);
    if (unchecked) return { kind: 'write', message: `the glob ${unchecked} reaches into folders Trimates cannot check` };
    // git names a file in a commit as rev:path, which no path check above sees.
    const inCommits = cmd === 'git' ? args.filter((a) => /^[^-][^:]*:./.test(a)).map((a) => resolvePath(a.slice(a.indexOf(':') + 1), { cwd, home: ctx.home })) : [];
    const secret = [cwd, ...paths, ...inCommits].find((p) => isSecret(p, ctx.home));
    if (secret) return { kind: 'blocked', message: 'it reads a credential', path: secret };
    if (RECURSIVE(cmd!, args)) {
      const roots = paths.filter((p) => existsSync(p));
      const wide = (roots.length ? roots : [cwd]).find((p) => holdsSecrets(p, ctx.home));
      if (wide) return { kind: 'wide', message: `searching all of ${tidy(wide, ctx.home)} would reach folders that hold credentials; search a narrower folder`, path: wide };
    }
  }
  return undefined;
}

// sh quoting: every literal in single quotes, glob characters left bare so sh still expands them.
function quote(word: Word): string {
  let out = '';
  let literal = '';
  const flush = () => {
    if (literal) out += `'${literal.replace(/'/g, `'\\''`)}'`;
    literal = '';
  };
  for (const p of word)
    for (const t of p.quoted ? [p.text] : p.text.split(/([*?[\]])/))
      if (!p.quoted && /^[*?[\]]$/.test(t)) {
        flush();
        out += t;
      } else literal += t;
  flush();
  return out || "''";
}

// The command as Trimates will run it: rebuilt from the checked words, with rg and a recursive grep told to
// skip files named like credentials.
export function rebuild(parsed: Parsed): string {
  return parsed.segments
    .map((words) => {
      const [cmd, ...args] = words.map(value);
      const extra =
        cmd === 'rg'
          ? SECRET_GLOBS.map((g) => `--glob=!${g}`)
          : RECURSIVE(cmd!, args) && /grep$/.test(cmd!)
            ? [...SECRET_GLOBS.map((g) => `--exclude=${g}`), '--exclude-dir=*secret*', '--exclude-dir=.ssh', '--exclude-dir=.aws', '--exclude-dir=.gnupg']
            : [];
      return [quote(words[0]!), ...extra.map((e) => quote([{ text: e, quoted: true }])), ...words.slice(1).map(quote)].join(' ');
    })
    .reduce((acc, seg, i) => (i === 0 ? seg : `${acc} ${parsed.ops[i - 1]} ${seg}`), '');
}

const SENSITIVE_VAR = /KEY|TOKEN|SECRET|PASS(WORD)?$|PASSWD|AUTH|CRED|COOKIE|SESSION|PRIVATE/i;

// env and printenv print every variable; values with credential-like names are hidden.
function maskEnv(text: string): string {
  return text
    .split('\n')
    .map((l) => {
      const eq = l.indexOf('=');
      return eq > 0 && SENSITIVE_VAR.test(l.slice(0, eq)) ? `${l.slice(0, eq)}=[hidden]` : l;
    })
    .join('\n');
}

export function killGroup(pid: number, signal: NodeJS.Signals) {
  try {
    process.kill(-pid, signal);
  } catch {}
}

// Runs a checked command in its own process group, so a timeout or Escape ends everything it started.
export function runCommand(command: string, cwd: string, options: { signal: AbortSignal; timeoutMs: number; env: NodeJS.ProcessEnv }): Promise<{ code: number | null; output: string; timedOut: boolean; aborted: boolean; truncated: boolean }> {
  return new Promise((resolve) => {
    const child = spawn('/bin/sh', ['-c', command], {
      cwd,
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...options.env, CI: '1', PAGER: 'cat', GIT_PAGER: 'cat', GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', NO_COLOR: '1', TERM: 'dumb', GH_PROMPT_DISABLED: '1' },
    });
    let output = '';
    let truncated = false;
    let timedOut = false;
    let aborted = false;
    let killer: NodeJS.Timeout | undefined;
    const stop = () => {
      killGroup(child.pid!, 'SIGTERM');
      killer = setTimeout(() => killGroup(child.pid!, 'SIGKILL'), KILL_GRACE_MS);
    };
    const take = (chunk: Buffer) => {
      if (output.length >= MAX_OUTPUT) return void (truncated = true);
      output += chunk.toString('utf8');
    };
    child.stdout.on('data', take);
    child.stderr.on('data', take);
    const timer = setTimeout(() => {
      timedOut = true;
      stop();
    }, options.timeoutMs);
    const onAbort = () => {
      aborted = true;
      stop();
    };
    options.signal.addEventListener('abort', onAbort, { once: true });
    if (options.signal.aborted) onAbort();
    child.on('close', (code) => {
      clearTimeout(timer);
      clearTimeout(killer);
      options.signal.removeEventListener('abort', onAbort);
      // Whatever it left running in its group goes too.
      killGroup(child.pid!, 'SIGKILL');
      resolve({ code, output, timedOut, aborted, truncated });
    });
  });
}

const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);

export const shellTool: Tool = {
  spec: {
    name: 'run_readonly_shell',
    description:
      'Run a read-only shell command, such as ls, cat, head, rg, grep, find, wc, du, ps, lsof, which or a read-only git command (status, log, diff, show, branch, ls-files, remote -v). Pipes are fine. Commands that write, delete, install, redirect output, expand variables or run code are refused. Use it when the dedicated tools do not cover what you need.',
    parameters: {
      type: 'object',
      properties: {
        command: { type: 'string', description: 'The command, as typed into a shell.' },
        cwd: { type: 'string', description: 'Folder to run it in. Default: the working directory.' },
        timeout_ms: { type: 'integer', description: `Stop it after this long, up to ${MAX_TIMEOUT_MS}. Default ${DEFAULT_TIMEOUT_MS}.` },
      },
      required: ['command'],
    },
  },
  label: (input, ctx) => ({ verb: 'Ran', target: `${str(input.command) ?? ''} · ${tidy(resolvePath(str(input.cwd) ?? '.', ctx), ctx.home)}` }),
  async run(input, ctx): Promise<ToolOutcome> {
    const command = str(input.command);
    const cwd = resolvePath(str(input.cwd) ?? '.', ctx);
    const target = `${command ?? ''} · ${tidy(cwd, ctx.home)}`;
    if (!command) return failed('Ran', target, 'run_readonly_shell needs a command.');
    const why = refusal(command, { cwd, home: ctx.home });
    if (why?.kind === 'blocked') return blocked('Ran', why.path!, ctx.home);
    if (why?.kind === 'wide') return failed('Not run', target, `Not run: ${why.message}.`);
    if (why) return { output: `${NEEDS_WRITE} Not run: ${why.message}.`, isError: true, failed: true, verb: 'Not run', target, summary: 'needs write permission, not enabled yet', detail: [why.message] };
    const timeoutMs = typeof input.timeout_ms === 'number' && input.timeout_ms > 0 ? Math.min(MAX_TIMEOUT_MS, input.timeout_ms) : DEFAULT_TIMEOUT_MS;
    const parsed = lex(command, ctx.home) as Parsed;
    const r = await runCommand(rebuild(parsed), cwd, { signal: ctx.signal, timeoutMs, env: ctx.env });
    let text = scrub(r.output, ctx.env).replace(/\s+$/, '');
    if (/^(env|printenv)$/.test(value(parsed.segments[0]![0]!)) || parsed.segments.some((s) => /^(env|printenv)$/.test(value(s[0]!)))) text = maskEnv(text);
    const rows = text ? text.split('\n') : [];
    const ended = r.aborted ? 'stopped' : r.timedOut ? `stopped after ${Math.round(timeoutMs / 1000)}s` : `exit ${r.code}`;
    const summary = `${ended} · ${rows.length ? `${rows.length} ${rows.length === 1 ? 'line' : 'lines'}` : 'no output'}`;
    const note = r.timedOut ? `\n[stopped after ${timeoutMs} ms; ask for a longer timeout_ms if it needs more]` : r.truncated ? '\n[output cut at 1 MB]' : '';
    return { output: `${text || '(no output)'}\n[${ended}]${note}`, verb: 'Ran', target, summary, detail: rows, ...(r.code !== 0 ? { isError: true } : {}) };
  },
};
