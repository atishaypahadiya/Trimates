import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { existsSync, lstatSync, readdirSync, realpathSync } from 'node:fs';
import { basename, dirname } from 'node:path';
import { GIT_LOCATION, withoutInheritedGit } from './git-location.js';
import { holdsSecrets, isSecret, resolvePath, SECRET_GLOBS, tidy } from './paths.js';
import type { ToolContext } from './types.js';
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
// repo: git could run a program the command does not show, from the repository's own settings or from
// options that change them. Such a line is always asked about, with the reason, and never allowed by a rule.
export type Refusal = { kind: 'write' | 'blocked' | 'wide' | 'syntax'; message: string; path?: string; repo?: true };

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
  // -z runs a decompressor on each file; -L leads through links, as into ~/.ssh. Long options are listed below.
  rg: /^-[A-Za-z]*[Lz]/,
  // -S follows links and -d sets what a folder does; diff -r reads both trees whole, links included.
  grep: /^-[A-Za-z]*[SdD]/,
  egrep: /^-[A-Za-z]*[SdD]/,
  fgrep: /^-[A-Za-z]*[SdD]/,
  diff: /^-[A-Za-z]*r/,
  find: /^-(delete|exec|execdir|ok|okdir|fprint|fprint0|fprintf|fls)$/,
  date: /^-s$/,
};
// Long options are taken only whole and from these lists: grep and diff accept any unambiguous abbreviation,
// so --deref would otherwise pass for --dereference-recursive.
const LONG_OPTIONS: Record<string, Set<string>> = {
  grep: new Set(['color', 'colour', 'count', 'ignore-case', 'no-ignore-case', 'line-number', 'files-with-matches', 'files-without-match', 'include', 'exclude', 'exclude-dir', 'invert-match', 'word-regexp', 'line-regexp', 'fixed-strings', 'extended-regexp', 'basic-regexp', 'perl-regexp', 'max-count', 'after-context', 'before-context', 'context', 'only-matching', 'quiet', 'silent', 'no-messages', 'with-filename', 'no-filename', 'null', 'text', 'binary-files', 'recursive', 'regexp', 'null-data', 'initial-tab', 'byte-offset', 'label', 'line-buffered', 'help', 'version']),
  diff: new Set(['unified', 'context', 'brief', 'ignore-case', 'ignore-all-space', 'ignore-space-change', 'ignore-blank-lines', 'ignore-trailing-space', 'ignore-tab-expansion', 'side-by-side', 'color', 'text', 'normal', 'strip-trailing-cr', 'suppress-common-lines', 'width', 'minimal', 'label', 'expand-tabs', 'report-identical-files', 'left-column', 'help', 'version']),
};
// rg's long options that only choose what to search and how to print it. Left out: --pre and --search-zip,
// which run a program on each file, --hostname-bin and --hyperlink-format, which can run one to name the
// host, --follow, which leads through links, and --ignore-file, which reads a file it is given.
LONG_OPTIONS.rg = new Set([
  'files', 'files-with-matches', 'files-without-match', 'count', 'count-matches', 'ignore-case', 'case-sensitive', 'smart-case',
  'line-number', 'no-line-number', 'column', 'no-column', 'heading', 'no-heading', 'with-filename', 'no-filename', 'glob', 'iglob',
  'type', 'type-not', 'type-list', 'hidden', 'no-hidden', 'no-ignore', 'no-ignore-vcs', 'no-ignore-dot', 'no-ignore-parent',
  'no-ignore-global', 'no-ignore-exclude', 'no-ignore-files', 'unrestricted', 'max-count', 'max-depth', 'maxdepth', 'max-filesize',
  'after-context', 'before-context', 'context', 'only-matching', 'invert-match', 'word-regexp', 'line-regexp', 'fixed-strings',
  'regexp', 'multiline', 'multiline-dotall', 'pcre2', 'engine', 'json', 'color', 'colors', 'null', 'null-data', 'quiet', 'sort',
  'sortr', 'stats', 'text', 'binary', 'no-binary', 'trim', 'vimgrep', 'replace', 'passthru', 'no-messages', 'max-columns',
  'max-columns-preview', 'encoding', 'crlf', 'one-file-system', 'threads', 'line-buffered', 'block-buffered', 'byte-offset',
  'context-separator', 'field-match-separator', 'field-context-separator', 'path-separator', 'no-config', 'help', 'version',
]);
LONG_OPTIONS.egrep = LONG_OPTIONS.grep!;
LONG_OPTIONS.fgrep = LONG_OPTIONS.grep!;
const longName = (a: string) => a.slice(2).split('=')[0]!;

// Commands that walk a whole tree, and so must not start at the home folder or above it.
const GREPS = new Set(['grep', 'egrep', 'fgrep']);
const RECURSIVE = (cmd: string, args: string[]) =>
  cmd === 'rg' ||
  cmd === 'find' ||
  cmd === 'du' ||
  cmd === 'tree' ||
  (GREPS.has(cmd) && args.some((a) => /^(-[a-zA-Z]*[rR]|--recursive$)/.test(a))) ||
  (cmd === 'ls' && args.some((a) => /^-[a-zA-Z]*R/.test(a)));

// ps flags that print each process's environment, which is where tokens live.
function psRefusal(args: string[]): string | undefined {
  const takesValue = /^-[A-Za-z]*[oOpUuGgtMN]$/;
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    // ps reads letters without a dash as options too, wherever they stand.
    if (/^-?[A-Za-z]+$/.test(a) && /[eE]/.test(a)) return `ps ${a} prints environments, which hold credentials; use ps aux`;
    if (takesValue.test(a)) i++;
  }
  return undefined;
}

// cat-file is left out: it prints any object by id, a committed credential file included.
const GIT_READ = new Set(['status', 'log', 'diff', 'show', 'rev-parse', 'ls-files', 'ls-tree', 'blame', 'shortlog', 'describe', 'grep', 'rev-list', 'merge-base', 'name-rev', 'whatchanged', 'version', 'count-objects']);
// Subcommands that print file contents, which get exclusions for credential files and lose external programs.
const GIT_CONTENT = new Set(['log', 'diff', 'show', 'grep', 'whatchanged', 'blame']);
// Options that write a file or run a program. git takes any unambiguous abbreviation of a long option,
// so a prefix of one of these is refused too, unless it is an option's whole name.
const GIT_DANGEROUS = ['output', 'output-directory', 'ext-diff', 'textconv', 'open-files-in-pager', 'exec', 'exec-path', 'show-signature', 'upload-pack', 'receive-pack', 'config-env', 'git-dir', 'work-tree', 'namespace', 'attr-source'];
const GIT_WHOLE = new Set(['text', 'oneline', 'stat', 'name-only', 'name-status', 'no-ext-diff', 'no-textconv']);
const gitDangerous = (a: string) => {
  if (!a.startsWith('--') || a === '--') return false;
  const name = longName(a);
  return !GIT_WHOLE.has(name) && name.length > 0 && GIT_DANGEROUS.some((d) => d.startsWith(name));
};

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
  const end = rest.indexOf('--');
  const options = end === -1 ? rest : rest.slice(0, end);
  const bad = options.find(gitDangerous);
  if (bad) return `git ${sub} ${bad} writes a file or runs a program`;
  if (sub === 'grep' && options.some((a) => /^-[A-Za-z]*O/.test(a))) return 'git grep -O opens the files in a program';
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
  const long = LONG_OPTIONS[cmd];
  const unknown = long && args.find((a) => a.startsWith('--') && a !== '--' && !long.has(longName(a)));
  if (unknown) return `${cmd} ${unknown} is not an option Trimates knows to be safe`;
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
    case 'ps':
      return psRefusal(args);
    case 'hostname':
      return args.length ? 'hostname with arguments changes it' : undefined;
    case 'date':
      return args.every((a) => a.startsWith('+') || a.startsWith('-')) ? undefined : 'date with a value sets the clock';
  }
  return undefined;
}

// What a glob in the last part of a path matches, written as sh would write it: no dot files unless asked
// for, the pattern itself when nothing matches. A name that starts with - gets ./, so a file cannot pass
// itself off as an option.
function expand(word: string, cwd: string): string[] {
  const cut = word.lastIndexOf('/');
  const prefix = word.slice(0, cut + 1);
  const base = word.slice(cut + 1);
  const re = globToRegExp(base);
  let names: string[];
  try {
    names = readdirSync(resolvePath(prefix || '.', { cwd })).filter((n) => (base.startsWith('.') || !n.startsWith('.')) && re.test(n));
  } catch {
    names = [];
  }
  if (!names.length) return [word];
  return names.sort().map((n) => (prefix ? prefix + n : n.startsWith('-') ? `./${n}` : n));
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
      out.push(...expand(v, cwd).map((m) => resolvePath(m, { cwd })));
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
// A line is read whole: a credential or a search too wide refuses it at once; otherwise a risk from git's
// settings comes ahead of an ordinary write, wherever in the line either is.
export function refusal(command: string, ctx: Pick<ToolContext, 'home'> & { cwd: string }): Refusal | undefined {
  const parsed = lex(command, ctx.home);
  if ('kind' in parsed) return parsed;
  let first: Refusal | undefined;
  const risk = gitLineRisk(parsed.segments.map((words) => words.map(value)), ctx.cwd, ctx.home);
  const repo: Refusal | undefined = risk ? { kind: 'write', message: risk, repo: true } : undefined;
  for (const words of parsed.segments) {
    const [cmd, ...args] = words.map(value);
    const why = commandRefusal(cmd!, args);
    if (why) {
      first ??= { kind: 'write', message: why };
      continue;
    }
    let cwd = ctx.cwd;
    if (cmd === 'git' && args[0] === '-C' && args[1]) cwd = resolvePath(args[1], { cwd, home: ctx.home });
    const { paths, unchecked } = pathsIn(words, ctx.cwd);
    if (unchecked) return { kind: 'write', message: `the glob ${unchecked} reaches into folders Trimates cannot check` };
    // git names a file in a commit as rev:path, which no path check above sees.
    const secret = [cwd, ...paths].find((p) => isSecret(p, ctx.home));
    if (secret) return { kind: 'blocked', message: 'it reads a credential', path: secret };
    if (cmd === 'git') {
      const deep = gitDeepRefusal(args, cwd, ctx.home);
      if (deep?.kind === 'blocked') return deep;
      if (deep) first ??= deep;
    }
    if (RECURSIVE(cmd!, args)) {
      const roots = paths.filter((p) => existsSync(p));
      const wide = (roots.length ? roots : [cwd]).find((p) => holdsSecrets(p, ctx.home));
      if (wide) return { kind: 'wide', message: `searching all of ${tidy(wide, ctx.home)} would reach folders that hold credentials; search a narrower folder`, path: wide };
    }
  }
  return repo ?? first;
}

// Why any git in a line could run a program it does not show, if it could. Read whole, since one part can
// change what git meets in another:
// - the environment: any variable set, or any GIT_* one named, in a line that runs git, since git reads its
//   settings from HOME, finds itself on PATH, and loses the overrides that make hooksPath and fsmonitor
//   safe without GIT_CONFIG_*;
// - git run by another program, which may choose its folder (env -C, find -execdir, xargs);
// - an earlier part that could rewrite git's settings, unless it is git doing its usual work;
// - git's own options and the repository's settings, in every folder git could run in: where the line
//   starts, and wherever a cd in it goes. A cd in a subshell does not last, but which is which is not
//   followed here, so every one counts.
export function gitLineRisk(segments: string[][], cwd: string, home: string): string | undefined {
  const isGit = (w: string) => basename(w) === 'git';
  if (!segments.some((words) => words.some(isGit))) return undefined;
  const parts = segments.map((words) => words.slice(words.findIndex((w) => !SHELL_WORDS.has(w))));
  for (const words of parts) {
    const set = words.find((w) => /^[A-Za-z_][A-Za-z0-9_]*=/.test(w) || /^GIT_[A-Z0-9_]+$/.test(w));
    if (set) return `${set.split('=')[0]} is set in a line that runs git, which can change what git runs`;
    if (words[0] && ENV_CHANGERS.has(words[0])) return `${words[0]} changes the environment of a line that runs git, which can change what git runs`;
  }
  const dirs = [cwd];
  let changed: string | undefined;
  for (const words of parts) {
    const g = words.findIndex(isGit);
    if (g === -1) {
      const c = words.findIndex((w) => w === 'cd' || w === 'pushd');
      if (c !== -1) dirs.push(resolvePath(words.slice(c + 1).find((a) => !a.startsWith('-')) ?? home, { cwd: dirs.at(-1)!, home }));
      else if (words.length && commandRefusal(words[0]!, words.slice(1))) changed ??= words[0];
      continue;
    }
    const by = words.slice(0, g).find((w) => !PLAIN_WRAPPERS.has(basename(w)) && !w.startsWith('-') && !/^\d+(\.\d+)?[smhd]?$/.test(w));
    if (by) return `git runs under ${by}, which can choose its folder or settings`;
    const args = words.slice(g + 1);
    const risk = dirs.map((dir) => gitRisk(args, dir, home)).find(Boolean);
    if (risk) return risk;
    if (changed) return `${changed} runs before git in the same line, and could change the settings git reads`;
    if (!GIT_LEAVES_SETTINGS.has(gitSub(args) ?? '')) changed = 'git ' + (gitSub(args) ?? '');
  }
  return undefined;
}

// Shell words that only open or close a part of a line.
const SHELL_WORDS = new Set(['{', '}', '(', ')', '!', 'if', 'then', 'else', 'elif', 'fi', 'do', 'done', 'while', 'until']);
const ENV_CHANGERS = new Set(['unset', 'export', 'declare', 'typeset', 'readonly', 'local', 'set', 'source', '.', 'eval', 'alias', 'hash']);
// Programs that run git in the same folder with the same settings.
const PLAIN_WRAPPERS = new Set(['nice', 'nohup', 'time', 'timeout', 'command', 'builtin', 'exec', 'caffeinate']);
// git's usual work, which never touches its config or info/attributes; includes, which a checkout could
// change, are not allowed in the config at all.
const GIT_LEAVES_SETTINGS = new Set(['add', 'commit', 'checkout', 'switch', 'restore', 'stash', 'reset', 'merge', 'rebase', 'pull', 'fetch', 'push', 'tag', 'branch', 'cherry-pick', 'revert', 'rm', 'mv', 'clean', 'status', 'log', 'diff', 'show', 'blame', 'grep', 'ls-files', 'rev-parse', 'describe', 'shortlog', 'reflog', 'notes', 'am', 'apply', 'format-patch', 'bisect', 'gc', 'prune', 'fsck', 'count-objects']);

const gitSub = (args: string[]) => {
  let i = 0;
  while (i < args.length && args[i]!.startsWith('-')) i += args[i] === '-C' ? 2 : 1;
  return args[i];
};

// git's own options that change nothing it runs or reads.
const GIT_PLAIN = new Set(['--no-pager', '-P', '--no-optional-locks', '--no-replace-objects', '--literal-pathspecs', '--glob-pathspecs', '--noglob-pathspecs', '--icase-pathspecs']);

// Why git could run a program this command does not show, if it could: options that set its config or point
// it at another repository or program, options that run one, or the repository's own settings.
export function gitRisk(args: string[], cwd: string, home: string): string | undefined {
  let i = 0;
  let dir = cwd;
  while (i < args.length && args[i]!.startsWith('-')) {
    const a = args[i]!;
    if (a === '-C' && args[i + 1] !== undefined) {
      dir = resolvePath(args[i + 1]!, { cwd: dir, home });
      i += 2;
    } else if (GIT_PLAIN.has(a)) i++;
    else return `git ${a.split('=')[0]} can change what git runs, or which repository it reads`;
  }
  const [sub, ...rest] = args.slice(i);
  const end = rest.indexOf('--');
  const options = end === -1 ? rest : rest.slice(0, end);
  const bad = options.find(gitDangerous);
  if (sub && bad) return `git ${sub} ${bad.split('=')[0]} runs a program or writes where Trimates cannot check`;
  const inside = options.find((a) => looksInside(sub, a));
  if (sub && inside) return `git ${sub} ${inside} looks inside the repositories nested in this one, whose own settings could run programs`;
  return repoRisk(dir) ?? (sub && !SEES_NO_NESTED.has(sub) ? nestedRepoRisk(sub, dir) : undefined);
}

// Subcommands that, with the overrides and the options above, never look inside a nested repository.
// git add and diff's plumbing check whether one's work tree changed whatever diff.ignoreSubmodules says, and
// git add has no option to stop it, so any other subcommand first reads the settings of each one.
const SEES_NO_NESTED = new Set([...GIT_READ, 'branch', 'tag', 'reflog', 'config', 'version', 'help']);

// Each repository is read once, however many gitlinks lead to it, and past these Trimates asks rather than
// hold the screen: every one read costs several runs of git, and links can make one project lead to many.
const NESTED_LIMIT = 32;
const NESTED_MS = 3000;

// What a repository committed inside this one, with its own .git, sets up that git would run, and so on
// for those nested in it. A link in place of one could lead back up, so past a few levels Trimates asks.
function nestedRepoRisk(sub: string, dir: string): string | undefined {
  const seen = new Set<string>();
  const start = performance.now();
  return nestedRepoRiskIn(sub, dir, 0, seen, start);
}

function nestedRepoRiskIn(sub: string, dir: string, depth: number, seen: Set<string>, start: number): string | undefined {
  const top = git(['rev-parse', '--show-toplevel'], dir);
  if (!top) return undefined;
  const real = realpathSync.native(top);
  if (seen.has(real)) return undefined;
  seen.add(real);
  if (depth > 4) return `git ${sub} could look inside repositories nested deeper than Trimates follows`;
  if (seen.size > NESTED_LIMIT || performance.now() - start > NESTED_MS) return `git ${sub} could look inside more repositories nested in this one than Trimates reads in one go`;
  const listed = spawnSync('git', ['ls-files', '--stage', '-z'], { cwd: top, env: gitEnv(), stdio: ['ignore', 'pipe', 'ignore'], timeout: 3000, maxBuffer: 256 * 1024 ** 2 });
  if (listed.status !== 0) return `git could not list this repository’s files, so Trimates cannot check the repositories nested in it, which git ${sub} could look inside`;
  for (const entry of listed.stdout.toString().split('\0')) {
    if (!entry.startsWith('160000 ')) continue;
    const path = entry.slice(entry.indexOf('\t') + 1);
    const inner = `${top}/${path}`;
    if (!existsSync(`${inner}/.git`) || seen.has(realpathSync.native(inner))) continue;
    const why = repoRisk(inner) ?? nestedRepoRiskIn(sub, inner, depth + 1, seen, start);
    if (why) return `git ${sub} looks inside the repository nested at ${path}, where ${why}`;
  }
  return undefined;
}

// Options with which git looks inside a nested repository, or runs git there, with that repository's own
// settings, which no check here reads. They outrank the overrides every git Trimates runs gets. Taken by any
// abbreviation, as git takes them; --ignore-submodules alone means all, and --submodule alone means log, which
// still reads the nested repository's objects with its settings, so a partial clone there could fetch.
function looksInside(sub: string | undefined, a: string): boolean {
  if (!a.startsWith('--') || a === '--') return false;
  const name = longName(a);
  const value = a.includes('=') ? a.slice(a.indexOf('=') + 1) : undefined;
  if (!name) return false;
  if ('recurse-submodules'.startsWith(name)) return true;
  if ('ignore-submodules'.startsWith(name)) return value !== undefined && value !== 'all' && value !== 'dirty';
  if ('submodule'.startsWith(name)) return value !== 'short';
  // describe checks for changes with diff's plumbing, which no config keeps out of a nested work tree.
  return sub === 'describe' && ('dirty'.startsWith(name) || 'broken'.startsWith(name));
}

// The settings in a repository's own config that cannot make git run a program, or read a file Trimates has
// not checked. core.hooksPath and core.fsmonitor are here because every git Trimates runs overrides them.
const SAFE_CONFIG: RegExp[] = [
  /^core\.(repositoryformatversion|filemode|bare|logallrefupdates|ignorecase|precomposeunicode|symlinks|autocrlf|eol|safecrlf|quotepath|checkstat|trustctime|untrackedcache|splitindex|commitgraph|multipackindex|compression|loosecompression|abbrev|longpaths|sparsecheckout|sparsecheckoutcone|whitespace|preloadindex|fscache|hookspath|fsmonitor)$/i,
  /^remote\..+\.(url|pushurl|fetch|push|tagopt|prune|prunetags|mirror|skipdefaultupdate|skipfetchall|promisor|partialclonefilter|gh-resolved)$/i,
  /^branch\..+\.(remote|pushremote|merge|rebase|description|vscode-merge-base|github-pr-owner-number)$/i,
  /^submodule\..+\.(url|active|branch|shallow|ignore|fetchrecursesubmodules)$/i,
  /^(user\.(name|email|signingkey|useconfigonly)|init\.defaultbranch|pull\.(rebase|ff)|gpg\.format)$/i,
  /^push\.(default|autosetupremote|followtags|recursesubmodules|gpgsign)$/i,
  /^fetch\.(prune|prunetags|writecommitgraph|recursesubmodules|parallel|showforcedupdates|fsckobjects)$/i,
  /^lfs\.(url|pushurl|repositoryformatversion|locksverify|fetchinclude|fetchexclude|concurrenttransfers|activitytimeout|dialtimeout|tlstimeout|setlockablereadonly|skipdownloaderrors)$/i,
  /^lfs\.https?:\/\/.+\.(access|locksverify)$/i,
  /^extensions\.(objectformat|worktreeconfig|partialclone|preciousobjects|refstorage|noop)$/i,
  /^(color|advice|maintenance)\.[^.]+$/i,
  /^color\.(diff|status|branch|interactive|grep|decorate|remote|transport|push|advice)\.[^.]+$/i,
  /^(gc|pack|index|log|status|feature)\.[^.]+$/i,
  /^diff\.(renames|renamelimit|algorithm|mnemonicprefix|noprefix|colormoved|colormovedws|submodule|ignoresubmodules|context|interhunkcontext|indentheuristic|suppressblankempty|statgraphwidth|dirstat|autorefreshindex)$/i,
  /^merge\.(ff|conflictstyle|log|renames|renamelimit|stat|autostash|directoryrenames)$/i,
  /^rebase\.(autosquash|autostash|updaterefs|missingcommitscheck|abbreviatecommands|stat|forkpoint|instructionformat|rebasemerges)$/i,
  /^(commit\.(gpgsign|verbose|cleanup|status)|tag\.(gpgsign|sort|forcesignannotated)|rerere\.(enabled|autoupdate)|protocol\.version)$/i,
  /^blame\.(date|showemail|blankboundary|showroot|coloring|markunblamablelines|markignoredlines)$/i,
  /^grep\.(linenumber|column|patterntype|extendedregexp|threads|fullname|fallbacktonoindex)$/i,
];

export const CONFIG_QUERY = ['config', '--show-scope', '--includes', '--list', '-z'];

// The keys a repository sets for itself (local and worktree scope) that are not known to be safe, or
// undefined when git could not list them. What the person set in their global or system config is theirs.
export function unsafeKeys(status: number | null, stdout: string): string[] | undefined {
  if (status !== 0) return undefined;
  const parts = stdout.split('\0');
  const keys: string[] = [];
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const key = parts[i + 1]!.split('\n')[0]!;
    if ((parts[i] === 'local' || parts[i] === 'worktree') && !SAFE_CONFIG.some((safe) => safe.test(key))) keys.push(key);
  }
  return keys;
}

// The repository's own settings, read before any git command runs in it. A folder that is not there yet
// has none. env is for a caller that limits where git looks for the repository, so the settings checked are
// those of the repository its own git commands will find; it never overrides GIT_SAFETY.
export function repoRisk(dir: string, env: Record<string, string> = {}): string | undefined {
  if (!existsSync(dir)) return undefined;
  const config = spawnSync('git', CONFIG_QUERY, { cwd: dir, env: gitEnv(env), stdio: ['ignore', 'pipe', 'ignore'], timeout: 3000 });
  const listing = config.stdout?.toString() ?? '';
  const keys = unsafeKeys(config.status, listing);
  if (!keys) return 'git could not list this repository’s settings, so Trimates cannot check what it would run';
  if (keys.some((k) => /^filter\./i.test(k))) return 'this repository sets up filter programs for git to run';
  if (keys.length) return `this repository’s git config sets ${keys.slice(0, 3).join(', ')}${keys.length > 3 ? ` and ${keys.length - 3} more` : ''}, which Trimates does not run git with unasked`;
  // The empty-tree attributes stop .gitattributes, not .git/info/attributes, which git reads from the
  // repository's own .git even in a linked worktree, whose record holds none.
  const gitDir = git(['rev-parse', '--absolute-git-dir'], dir, env);
  if (!gitDir) return undefined;
  const commonDir = git(['rev-parse', '--path-format=absolute', '--git-common-dir'], dir, env);
  if (!commonDir) return 'git could not say where this repository keeps its history, so Trimates cannot check what it would run';
  if (existsSync(`${gitDir}/info/attributes`) || existsSync(`${commonDir}/info/attributes`)) return 'this repository has its own attributes, which can run programs';
  return nestedRisk(entries(listing, true), dir, env);
}

const LOOKS_INSIDE = 'this repository has git look inside the repositories nested in it, whose own settings could run programs';

// Each key and value of git config --list -z, without the scope --show-scope puts before it.
const entries = (listing: string, scoped: boolean) => listing.split('\0').filter((_, i) => !scoped || i % 2 === 1).filter(Boolean);

// submodule.<name>.ignore, from the config or from .gitmodules, outranks the diff.ignoreSubmodules every git
// Trimates runs gets, and none, untracked or a value git cannot read has it look inside the nested repository.
const weakIgnore = (listed: string[]) =>
  listed.some((e) => {
    const [key, value] = e.includes('\n') ? [e.slice(0, e.indexOf('\n')), e.slice(e.indexOf('\n') + 1)] : [e, undefined];
    return /^submodule\..+\.ignore$/i.test(key) && value !== 'all' && value !== 'dirty';
  });

// git reads .gitmodules from the work tree, or failing that from the index, or from HEAD; all three are read
// here. A blob missing from a partial clone is never fetched for it.
function nestedRisk(config: string[], dir: string, env: Record<string, string>): string | undefined {
  if (weakIgnore(config)) return LOOKS_INSIDE;
  const run = (args: string[], input?: string) =>
    spawnSync('git', args, { cwd: dir, env: gitEnv(env), input, stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'ignore'], timeout: 3000 });
  const sources: string[][] = [];
  const top = git(['rev-parse', '--show-toplevel'], dir, env);
  if (top && lstatSync(`${top}/.gitmodules`, { throwIfNoEntry: false })) sources.push(['--file', `${top}/.gitmodules`]);
  const blobs = run(['cat-file', '--batch-check'], ':.gitmodules\nHEAD:.gitmodules\n');
  if (blobs.status !== 0) return 'git could not say whether this repository has a .gitmodules, so Trimates cannot check whether git would look inside the repositories nested in it';
  for (const line of blobs.stdout.toString().split('\n')) {
    const blob = /^([0-9a-f]{40,64}) blob /.exec(line);
    if (blob) sources.push(['--blob', blob[1]!]);
  }
  for (const source of sources) {
    const listed = run(['config', '--list', '-z', ...source]);
    if (listed.status !== 0) return 'git could not read this repository’s .gitmodules, so Trimates cannot check whether git would look inside the repositories nested in it';
    if (weakIgnore(entries(listed.stdout.toString(), false))) return LOOKS_INSIDE;
  }
  return undefined;
}

// git's output in a repository it only reads, run as every git of Trimates' is: none of the repository's own
// programs (fsmonitor, filters, hooks), no pager, no lock taken. undefined when git fails or takes too long.
export function readGit(args: string[], cwd: string, maxBuffer = 64 * 1024 * 1024): string | undefined {
  const r = spawnSync('git', ['--no-pager', '--no-optional-locks', ...args], { cwd, env: gitEnv(), stdio: ['ignore', 'pipe', 'ignore'], timeout: 10_000, maxBuffer, encoding: 'utf8' });
  return r.status === 0 ? r.stdout : undefined;
}

const git = (args: string[], cwd: string, env: Record<string, string> = {}) => {
  try {
    return execFileSync('git', args, { cwd, env: gitEnv(env), stdio: ['ignore', 'pipe', 'ignore'], timeout: 3000 }).toString().trim();
  } catch {
    return '';
  }
};

// What git itself would reach that a path check cannot see: a file named inside a revision (HEAD:path,
// :path, :2:path), a revision that is really a file's contents (a blob id, or a tag that peels to one), and
// a repository that sets up filter programs.
function gitDeepRefusal(args: string[], cwd: string, home: string): Refusal | undefined {
  let i = 0;
  while (i < args.length && args[i]!.startsWith('-')) i += args[i] === '-C' ? 2 : 1;
  const sub = args[i];
  if (!sub) return undefined;
  const rest = args.slice(i + 1);
  const end = rest.indexOf('--');
  const operands = (end === -1 ? rest : rest.slice(0, end)).filter((a) => !a.startsWith('-'));
  const top = git(['rev-parse', '--show-toplevel'], cwd) || cwd;
  for (const operand of operands)
    for (const part of operand.replace(/^\^/, '').split(/\.{2,3}/)) {
      if (!part) continue;
      const colon = part.indexOf(':');
      if (colon !== -1) {
        // git reads the path after the colon from the repository's root, or from here with ./ or ../.
        const path = part.startsWith(':') ? part.replace(/^:(\d:)?/, '') : part.slice(colon + 1);
        if (!path) continue;
        const secret = [resolvePath(path, { cwd, home }), resolvePath(path, { cwd: top, home }), resolvePath(path, { cwd: home, home })].find((p) => isSecret(p, home));
        if (secret) return { kind: 'blocked', message: 'it reads a credential', path: secret };
      } else if (['show', 'diff', 'log', 'whatchanged'].includes(sub) && git(['cat-file', '-t', `${part}^{}`], cwd) === 'blob')
        return { kind: 'write', message: `${part} names a file's contents by id, which Trimates cannot check for credentials` };
    }
  return undefined;
}

const quote = (text: string) => `'${text.replace(/'/g, `'\\''`)}'`;

// git's arguments with every external program it could run turned off, and credential files left out of
// what it prints.
function gitArgs(args: string[], cwd: string, home: string): string[] {
  let i = 0;
  while (i < args.length && args[i]!.startsWith('-')) i += args[i] === '-C' ? 2 : 1;
  const sub = args[i];
  if (!sub || !GIT_CONTENT.has(sub)) return args;
  const head = args.slice(0, i + 1);
  let rest = args.slice(i + 1);
  // First, where no option given before them can take them as its value; anything given after that would
  // undo them (--ext-diff, --textconv and their abbreviations) is refused.
  const safety = sub === 'grep' || sub === 'blame' ? ['--no-textconv'] : ['--no-ext-diff', '--no-textconv'];
  const withSafety = (r: string[]) => [...head, ...safety, ...r];
  // blame names one file, already checked; a file named as rev:path is checked by the caller too.
  if (sub === 'blame' || rest.some((a) => /^[^-][^:]*:./.test(a))) return withSafety(rest);
  // git grep reads its first operand as the pattern unless -e or -f gives it.
  const patternFirst = sub === 'grep' && !rest.some((a) => /^(-e|-f|--regexp|--file)/.test(a));
  // top: from the repository's root, wherever in it git runs.
  const excludes = SECRET_GLOBS.map((g) => `:(top,exclude,glob,icase)**/${g}`);
  if (rest.includes('--')) rest = [...rest, ...excludes];
  else {
    let seenPattern = !patternFirst;
    const at = rest.findIndex((a) => {
      if (a.startsWith('-')) return false;
      if (!seenPattern) {
        seenPattern = true;
        return false;
      }
      return existsSync(resolvePath(a, { cwd, home }));
    });
    rest = at === -1 ? [...rest, '--', sub === 'grep' ? '.' : ':/', ...excludes] : [...rest.slice(0, at), '--', ...rest.slice(at), ...excludes];
  }
  return withSafety(rest);
}

// The command as Trimates will run it: rebuilt from the checked words, every one quoted and every glob already
// expanded, with rg and a recursive grep told to skip files named like credentials.
export function rebuild(parsed: Parsed, cwd: string, home: string): string {
  return parsed.segments
    .map((words) => {
      const cmd = value(words[0]!);
      let args = words.slice(1).flatMap((w) => (globby(w) ? expand(value(w), cwd) : [value(w)]));
      // GNU grep -R follows links; -r does not, and BSD grep reads them the same.
      if (GREPS.has(cmd)) args = args.map((a) => (/^-[A-Za-z]+$/.test(a) ? a.replace(/R/g, 'r') : a));
      if (cmd === 'git') args = gitArgs(args, cwd, home);
      const extra =
        cmd === 'rg'
          ? SECRET_GLOBS.map((g) => `--glob=!${g}`)
          : GREPS.has(cmd) && RECURSIVE(cmd, args)
            ? [...SECRET_GLOBS.map((g) => `--exclude=${g}`), '--exclude-dir=*secret*', '--exclude-dir=.ssh', '--exclude-dir=.aws', '--exclude-dir=.gnupg']
            : [];
      return [cmd, ...extra, ...args].map(quote).join(' ');
    })
    .reduce((acc, seg, i) => (i === 0 ? seg : `${acc} ${parsed.ops[i - 1]} ${seg}`), '');
}

// The arguments that list every filter git would run here, and whether the answer names one the repository
// set up itself. Any failure but exit 1 (nothing found) counts as one, so an old git is treated as unsafe.

// Settings for git that override a repository's own, since a downloaded repository's config could otherwise
// run a program: on git status (core.fsmonitor), on any command (core.hooksPath), to check a signature (gpg),
// or as a filter its .gitattributes names, which git then reads from the empty tree instead.
// A repository nested inside keeps its own config, which nothing here reads, and git runs inside it with that
// config to see whether its work tree changed (whose filters run), to show its diff, or to recurse into it,
// a fetch or a pull included.
// dirty still shows a nested repository whose committed commit moved, as a short line, without looking in.
const GIT_OVERRIDES: [string, string][] = [
  ['diff.ignoreSubmodules', 'dirty'],
  // git status would otherwise run git log inside each nested repository whose commit moved.
  ['status.submoduleSummary', 'false'],
  ['diff.submodule', 'short'],
  ['submodule.recurse', 'false'],
  ['core.fsmonitor', 'false'],
  ['core.hooksPath', '/dev/null'],
  ['safe.bareRepository', 'explicit'],
  ['core.attributesFile', '/dev/null'],
  ['log.showSignature', 'false'],
  ['gpg.program', 'false'],
  ['gpg.ssh.program', 'false'],
  ['gpg.x509.program', 'false'],
];
export const GIT_SAFETY: Readonly<Record<string, string>> = {
  GIT_CONFIG_COUNT: String(GIT_OVERRIDES.length),
  ...Object.fromEntries(GIT_OVERRIDES.flatMap(([k, v], i) => [
    [`GIT_CONFIG_KEY_${i}`, k],
    [`GIT_CONFIG_VALUE_${i}`, v],
  ])),
  GIT_ATTR_SOURCE: '4b825dc642cb6eb9a060e54bf8d69288fbee4904',
  // A partial clone missing an object fetches it with its own settings, an ssh command among them, on
  // whatever git command needed it; a nested one's settings are never checked.
  GIT_NO_LAZY_FETCH: '1',
  // core.attributesFile and the empty-tree source leave the system's gitattributes, which can name a filter
  // the global config sets up.
  GIT_ATTR_NOSYSTEM: '1',
};

export { GIT_LOCATION };

// What each git Trimates' own checks run gets: Trimates' environment less any variable that would point it at
// another repository or outrank the safety settings, then the caller's, then the safety settings.
export const gitEnv = (env: Record<string, string> = {}): NodeJS.ProcessEnv => ({ ...withoutInheritedGit(process.env), ...env, ...GIT_SAFETY });

// git stops on an object a partial clone has not fetched, since Trimates runs it with that fetch off: say so,
// where git says only that the object is bad or could not be fetched.
const PARTIAL_CLONE = /lazy fetching disabled|from promisor remote/;
const MISSING = /bad object|missing blob|unable to read [0-9a-f]{40}/;
export function partialCloneNote(output: string, code: number | null, cwd: string): string | undefined {
  if (code === 0 && !PARTIAL_CLONE.test(output)) return undefined;
  const partial = PARTIAL_CLONE.test(output) || (MISSING.test(output) && git(['config', '--get-regexp', '^(extensions\\.partialclone|remote\\..+\\.promisor)$'], cwd).split('\n').some((l) => /^extensions\.partialclone /i.test(l) || / true$/i.test(l)));
  if (!partial) return undefined;
  return 'this is a partial clone, and git needed objects it has not fetched yet. Trimates runs git with that fetch off, since fetching runs the repository’s own settings, an ssh command among them. The user can run the command in a terminal of their own to fetch them';
}

export const SENSITIVE_VAR = /KEY|TOKEN|SECRET|PASS(WORD)?$|PASSWD|AUTH|CRED|COOKIE|SESSION|PRIVATE/i;

// env and printenv print every variable; values with credential-like names are hidden.
export function maskEnv(text: string): string {
  return text
    .split('\n')
    .map((l) => {
      const eq = l.indexOf('=');
      return eq > 0 && SENSITIVE_VAR.test(l.slice(0, eq)) ? `${l.slice(0, eq)}=[hidden]` : l;
    })
    .join('\n');
}

const without = (env: NodeJS.ProcessEnv, name: string) => {
  const { [name]: _, ...rest } = env;
  return rest;
};

// The environment every command Trimates runs gets, in the foreground or the background: no prompts, no
// pager, no colour, and git with the repository's own programs turned off.
// CDPATH goes too: with it, cd .ssh could land in ~/.ssh, which the path checks would not see.
export const commandEnv = (env: NodeJS.ProcessEnv): NodeJS.ProcessEnv => ({
  ...withoutInheritedGit(without(env, 'CDPATH')),
  CI: '1',
  PAGER: 'cat',
  GIT_PAGER: 'cat',
  GIT_OPTIONAL_LOCKS: '0',
  GIT_TERMINAL_PROMPT: '0',
  NO_COLOR: '1',
  TERM: 'dumb',
  GH_PROMPT_DISABLED: '1',
  ...GIT_SAFETY,
});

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
      env: commandEnv(options.env),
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

// Whether a command prints the environment, whose credential-like values are then hidden.
export const printsEnvironment = (parsed: Parsed) => parsed.segments.some((s) => /^(env|printenv)$/.test(value(s[0]!)));
