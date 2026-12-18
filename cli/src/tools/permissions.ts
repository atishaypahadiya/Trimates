import { existsSync, readdirSync } from 'node:fs';
import { basename, join } from 'node:path';
import { holdsSecrets, isSecret, resolvePath } from './paths.js';
import { refusal } from './shell.js';
import { globToRegExp } from './walk.js';

// Tier 1 runs at once, tier 2 asks, tier 3 asks with a warning and never becomes a rule. denied never runs.
export type Assessment =
  | { tier: 1 }
  | { tier: 2; prefix?: string }
  | { tier: 3; why: string }
  | { tier: 'denied'; message: string; path?: string };

export type Decision = 'once' | 'always' | 'no';
export type PermissionRequest = { command: string; cwd: string; reason?: string; tier: 2 | 3; why?: string; prefix?: string };

const SHELLS = new Set(['sh', 'bash', 'zsh', 'fish', 'dash', 'ksh', 'csh', 'tcsh']);
const INTERPRETERS = new Set(['python', 'python3', 'node', 'ruby', 'perl', 'php', 'bun', 'deno', ...SHELLS]);
// Tools whose first operand says what they do, so a rule names both: "npm test", not "npm".
const SUBCOMMANDS = new Set(['git', 'npm', 'npx', 'pnpm', 'yarn', 'bunx', 'cargo', 'go', 'docker', 'kubectl', 'gh', 'pip', 'pip3', 'brew', 'make', 'uv', 'poetry', 'swift', 'dotnet', 'mvn', 'gradle', 'terraform', 'rails', 'bundle', 'mix', 'flutter', 'dart', 'just']);
// Words that run whatever follows them, so a rule for them would allow anything.
const WRAPPERS = new Set(['command', 'builtin', 'exec', 'nohup', 'time', 'nice', 'env', 'xargs', 'timeout', 'caffeinate', 'watch']);
const NEVER_A_RULE = new Set(['sudo', 'su', 'doas', 'eval', 'source', '.', ...WRAPPERS]);
// sh's own words, which start a block rather than run a command; the command is what follows.
const RESERVED = new Set(['{', '}', '!', 'if', 'then', 'else', 'elif', 'fi', 'do', 'done', 'while', 'until', 'for', 'in', 'case', 'esac', 'select', 'function', 'coproc', '[[', ']]']);

// The words of every command in a line, read loosely: quotes removed, and every operator, redirection,
// subshell and substitution taken as the start of another command, so nothing hidden inside one is missed.
export function looseSegments(command: string, home: string): string[][] {
  const segments: string[][] = [[]];
  let word: string | undefined;
  const end = () => {
    if (word !== undefined) segments.at(-1)!.push(word);
    word = undefined;
  };
  const split = () => {
    end();
    if (segments.at(-1)!.length) segments.push([]);
  };
  const add = (text: string) => (word = (word ?? '') + text);
  for (let i = 0; i < command.length; i++) {
    const c = command[i]!;
    if (c === ' ' || c === '\t') end();
    else if ('|;&\n\r()`'.includes(c)) split();
    else if (c === '$' && command[i + 1] === '(') {
      split();
      i++;
    } else if (c === '>' || c === '<') end();
    else if (c === '\\') add(command[++i] ?? '');
    else if (c === "'") {
      const close = command.indexOf("'", i + 1);
      add(command.slice(i + 1, close === -1 ? undefined : close));
      i = close === -1 ? command.length : close;
    } else if (c === '"') {
      let j = i + 1;
      // Inside a substitution, words are words again.
      let inside = false;
      for (; j < command.length && command[j] !== '"'; j++) {
        const d = command[j]!;
        if (d === '\\') add(command[++j] ?? '');
        else if (d === '`' || (d === '$' && command[j + 1] === '(') || (inside && d === ')')) {
          // What a substitution inside quotes runs is a command of its own.
          split();
          inside = d === '`' ? !inside : d === '$';
          if (d === '$') j++;
        } else if (inside && (d === ' ' || d === '\t')) end();
        else if (inside && '|;&'.includes(d)) split();
        else add(d);
      }
      i = j;
    } else if (c === '~' && word === undefined && (i + 1 === command.length || '/ \t'.includes(command[i + 1]!))) add(home);
    else add(c);
  }
  end();
  return segments
    .filter((s) => s.length)
    .map((s) => s.map((w) => w.replace(/^\$\{?HOME\}?(?=\/|$)/, home)));
}

// The command a segment runs, past variable assignments and words like nohup or env that run what follows.
function unwrap(words: string[]): string[] {
  let i = 0;
  while (i < words.length) {
    const w = words[i]!;
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(w) || RESERVED.has(w)) i++;
    // for x in a b: the loop's words are not a command.
    else if (i > 0 && RESERVED.has(words[i - 1]!) && (words[i - 1] === 'for' || words[i - 1] === 'select')) i = words.length;
    else if (WRAPPERS.has(basename(w))) {
      i++;
      // Their own flags, and timeout's duration.
      while (i < words.length && (words[i]!.startsWith('-') || /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[i]!) || /^\d+[smhd]?$/.test(words[i]!))) i++;
    } else break;
  }
  return words.slice(i);
}

const flagsOf = (args: string[]) => args.filter((a) => /^-[A-Za-z]/.test(a)).map((a) => a.slice(1)).join('');
const has = (args: string[], ...long: string[]) => args.some((a) => long.includes(a));

// Why one command can do lasting damage, or nothing.
function danger(words: string[], next?: string[]): string | undefined {
  const [first, ...args] = unwrap(words);
  if (!first) return undefined;
  const cmd = basename(first);
  const flags = flagsOf(args);
  if (cmd === 'sudo' || cmd === 'su' || cmd === 'doas') return 'runs as another user, with their permissions';
  if (cmd === 'rm' && (/[rR]/.test(flags) || has(args, '--recursive')) && (/f/.test(flags) || has(args, '--force'))) return 'deletes files recursively without asking';
  if (cmd === 'dd' || /^mkfs/.test(cmd) || /^newfs/.test(cmd) || cmd === 'diskutil' || cmd === 'fdisk') return 'writes to a disk directly';
  if (cmd === 'chmod' && (/R/.test(flags) || has(args, '--recursive'))) return 'changes permissions on a whole tree';
  if (cmd === 'chown' || cmd === 'chgrp') return 'changes who owns files';
  if (cmd === 'launchctl') return 'changes what macOS starts and keeps running';
  if ((cmd === 'kill' || cmd === 'killall' || cmd === 'pkill') && args.some((a) => /^-(9|KILL|SIGKILL)$/.test(a) || a === 'KILL')) return 'kills processes without letting them clean up';
  if (cmd === 'git') {
    const sub = args.find((a) => !a.startsWith('-'));
    const rest = args.slice(args.indexOf(sub!) + 1);
    const restFlags = flagsOf(rest);
    if (sub === 'push' && (/f/.test(restFlags) || rest.some((a) => /^--force/.test(a) || /^\+/.test(a)))) return 'overwrites history others may have pulled';
    if (sub === 'reset' && has(rest, '--hard')) return 'throws away uncommitted changes';
    if (sub === 'clean' && /f/.test(restFlags) && /d/.test(restFlags)) return 'deletes every untracked file and folder';
  }
  if (INTERPRETERS.has(cmd) && readsScriptFromInput(cmd, args)) return 'runs a script it reads from its input, which Trimates cannot check';
  if ((cmd === 'curl' || cmd === 'wget') && next) {
    const into = basename(unwrap(next)[0] ?? '');
    if (INTERPRETERS.has(into) || into === 'sudo') return 'runs a script straight from the internet';
  }
  // A shell given a string runs it: what is in the string counts.
  for (const segs of innerCommands(words, '')) for (let i = 0; i < segs.length; i++) {
    const why = danger(segs[i]!, segs[i + 1]);
    if (why) return why;
  }
  return undefined;
}

// Code given on the command line, which is at least visible in the box.
const INLINE: Record<string, string[]> = { python: ['-c'], python3: ['-c'], node: ['-e', '--eval', '-p', '--print'], bun: ['-e', '--eval', '-p', '--print'], ruby: ['-e'], perl: ['-e', '-E'], php: ['-r'] };

// Options whose value is the next word, so that word is not the script.
const VALUE_OPTIONS: Record<string, string[]> = {
  sh: ['-o', '+o', '-O', '+O', '--rcfile', '--init-file'],
  python: ['-W', '-X', '-Q'],
  node: ['-r', '--require', '--import', '-C', '--conditions', '--loader', '--experimental-loader'],
  ruby: ['-I', '-r'],
  perl: ['-I', '-M', '-m'],
};
const valueOptions = (cmd: string) => VALUE_OPTIONS[SHELLS.has(cmd) ? 'sh' : cmd.replace(/3$/, '')] ?? [];
// The standard input under another name.
const INPUT_DEVICE = /^\/(?:dev\/(?:stdin|fd\/\d+)|proc\/[^/]+\/fd\/\d+)$/;

// The script an interpreter would run, past its options and their values.
function scriptOperand(cmd: string, args: string[]): string | undefined {
  const takesValue = valueOptions(cmd);
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (takesValue.includes(a)) i++;
    else if (a === '-' || !/^[-+]/.test(a)) return a;
  }
  return undefined;
}

// sh, python3 or node with no script named, or told to read it from input: what they run comes from a
// pipe or a redirection, unseen.
function readsScriptFromInput(cmd: string, args: string[]): boolean {
  if (args.some((a) => /^--?(version|help)$/.test(a) || a === '-V' || a === '-h')) return false;
  if (SHELLS.has(cmd) && flagsOf(args).includes('c')) return false;
  if (args.some((a) => (INLINE[cmd] ?? []).includes(a) || (INLINE[cmd] ?? []).some((f) => f.length === 2 && a.startsWith(f) && a.length > 2))) return false;
  if (cmd === 'deno' || (cmd.startsWith('python') && args.includes('-m'))) return false;
  const script = scriptOperand(cmd, args);
  return script === undefined || script === '-' || INPUT_DEVICE.test(script) || (SHELLS.has(cmd) && args.includes('-s'));
}

// The commands inside a sh -c or eval string.
function innerCommands(words: string[], home: string): string[][][] {
  const [first, ...args] = unwrap(words);
  if (!first) return [];
  const cmd = basename(first);
  if (!((SHELLS.has(cmd) && flagsOf(args).includes('c')) || cmd === 'eval')) return [];
  return args.filter((a) => !a.startsWith('-')).map((inner) => looseSegments(inner, home));
}

// Every command at every depth of sh -c and eval strings. Past MAX_DEPTH nothing is checked, so it is refused.
const MAX_DEPTH = 4;
function everyCommand(segments: string[][], home: string, depth = 0): string[][] | undefined {
  const out = [...segments];
  for (const s of segments) {
    const inner = innerCommands(s, home);
    if (!inner.length) continue;
    if (depth >= MAX_DEPTH) return undefined;
    for (const segs of inner) {
      const deeper = everyCommand(segs, home, depth + 1);
      if (!deeper) return undefined;
      out.push(...deeper);
    }
  }
  return out;
}

const GLOB = /[*?[]/;
// sh writes {a,b} and {1..3} out before it globs; as a check, each such group may as well be anything.
const BRACES = /\{[^{}]*(?:,|\.\.)[^{}]*\}/g;
// How many names a pattern may be checked against before it is refused unchecked.
const MAX_MATCHES = 5000;

// The files a pattern names, as sh would expand it: no dot files unless the part starts with a dot. undefined
// when there are too many to check.
// A part that had braces in it may name a dot file, so dot files count for it.
function globMatches(pattern: string, cwd: string, home: string, braced: Set<number> = new Set()): string[] | undefined {
  const parts = pattern.split('/');
  const first = parts.findIndex((p) => GLOB.test(p));
  const root = resolvePath(parts.slice(0, first).join('/') + (first === 0 ? '' : '/') || '.', { cwd, home });
  let paths = [root];
  let seen = 0;
  for (const [i, part] of parts.entries()) {
    if (i < first || !part) continue;
    if (!GLOB.test(part)) {
      paths = paths.map((p) => join(p, part));
      continue;
    }
    const re = globToRegExp(part);
    const next: string[] = [];
    for (const dir of paths) {
      let names: string[];
      try {
        names = readdirSync(dir);
      } catch {
        continue;
      }
      seen += names.length;
      if (seen > MAX_MATCHES) return undefined;
      for (const n of names) if ((part.startsWith('.') || braced.has(i) || !n.startsWith('.')) && re.test(n)) next.push(join(dir, n));
    }
    paths = next;
  }
  return paths;
}

// A word that names files in a way no check can see through: a pattern that matches a credential, or that
// starts in a credential folder, the home folder or above it; or a path built from a variable.
function unchecked(words: string[], cwd: string, home: string): { deny?: string; ask?: string } {
  for (const w of words) {
    const v = w.startsWith('-') && w.includes('=') ? w.slice(w.indexOf('=') + 1) : w;
    if (/\$\{?[A-Za-z_]/.test(v) && v.includes('/')) return { ask: v };
    // A group that holds a folder, as in {~/.ssh/id_rsa,x}, names paths no single pattern stands for.
    if ((v.match(BRACES) ?? []).some((g) => g.includes('/') || g.includes('~'))) return { deny: v };
    const pattern = v.replace(BRACES, '*');
    if (!GLOB.test(pattern)) continue;
    const fixed = pattern.slice(0, pattern.search(GLOB));
    const dir = resolvePath(fixed.slice(0, fixed.lastIndexOf('/') + 1) || '.', { cwd, home });
    if ((v.includes('/') || v.startsWith('~')) && (isSecret(dir, home) || holdsSecrets(dir, home))) return { deny: v };
    const braced = new Set(v.split('/').flatMap((part, i) => (part.replace(BRACES, '*') !== part ? [i] : [])));
    const matches = globMatches(pattern, cwd, home, braced);
    if (!matches || matches.some((m) => isSecret(m, home))) return { deny: v };
  }
  return {};
}

// The words of a command that name files: anything with a slash, starting with a dot, or naming something
// that exists here, and the value of a --flag=value or curl's @file.
function namedPaths(words: string[], cwd: string, home: string): string[] {
  return words.flatMap((w) => {
    const v = w.startsWith('-') ? (w.includes('=') ? w.slice(w.indexOf('=') + 1) : '') : w.replace(/^@/, '');
    if (!v) return [];
    const path = resolvePath(v, { cwd, home });
    return v.includes('/') || v.startsWith('.') || v.startsWith('~') || existsSync(path) ? [path] : [];
  });
}

// Options that make a command read its paths from another folder.
const DIR_OPTIONS = new Set(['-C', '--directory', '--cwd', '--chdir', '--working-dir', '--working-directory']);

// Every folder a relative path in this line could be read from: where it starts, and every cd, pushd and
// -C in it, each taken from every folder before it. undefined when one cannot be known in advance.
function folders(all: string[][], cwd: string, home: string): string[] | undefined {
  const dirs = new Set([cwd]);
  const add = (target: string) => {
    for (const d of [...dirs]) dirs.add(resolvePath(target, { cwd: d, home }));
  };
  for (const words of all) {
    const [first, ...args] = unwrap(words);
    const cmd = basename(first ?? '');
    if (cmd === 'cd' || cmd === 'pushd' || cmd === 'popd') {
      const target = args.find((a) => a === '-' || !a.startsWith('-'));
      if (cmd === 'popd' || target === '-' || target?.includes('$')) return undefined;
      if (target === undefined) dirs.add(home);
      else add(target);
    }
    for (let i = 0; i < args.length; i++) {
      const a = args[i]!;
      const eq = a.indexOf('=');
      if (eq > 0 && DIR_OPTIONS.has(a.slice(0, eq))) add(a.slice(eq + 1));
      else if (DIR_OPTIONS.has(a) && args[i + 1]) add(args[++i]!);
    }
  }
  return [...dirs];
}

// What a rule allowing this command would be called, or nothing when no safe one exists.
export function rulePrefix(words: string[]): string | undefined {
  const [first, ...args] = words;
  if (!first || NEVER_A_RULE.has(basename(first)) || RESERVED.has(first) || /[/*?[$]/.test(first)) return undefined;
  if (INTERPRETERS.has(first)) {
    // python3 manage.py, never python3 -c, nor a script that is really the input.
    const script = args[0];
    return script && !script.startsWith('-') && !INPUT_DEVICE.test(script) ? `${first} ${script}` : undefined;
  }
  if (SUBCOMMANDS.has(first)) {
    const sub = args.find((a) => !a.startsWith('-'));
    if (!sub) return undefined;
    // npm run build, not every npm run.
    if ((sub === 'run' || sub === 'exec' || sub === 'run-script') && args[args.indexOf(sub) + 1]) return `${first} ${sub} ${args[args.indexOf(sub) + 1]}`;
    return `${first} ${sub}`;
  }
  return first;
}

// An option's value may follow it, so a script named after options may be taken for one: the warning errs that way.
const REDIRECTED_SCRIPT = new RegExp(`(?:^|[\\s|;&(\`/])(?:${[...INTERPRETERS].join('|')})(?:\\s+[-+]\\S*(?:\\s+[^-+<\\s]\\S*)?)*\\s*\\d*<`);
// cd "$(…)" and cd `…`: the folder is only known when it runs.
const COMPUTED_CD = /(?:^|[\s;&|(])(?:cd|pushd)\s+["']?[$`]/;

// Which tier a command is in, judged on what it would really run.
export function assess(command: string, where: { cwd: string; home: string }): Assessment {
  const strict = refusal(command, where);
  if (!strict) return { tier: 1 };
  if (strict.kind === 'blocked') return { tier: 'denied', message: strict.message, path: strict.path! };
  if (strict.kind === 'wide') return { tier: 'denied', message: strict.message };
  const segments = looseSegments(command, where.home);
  if (!segments.length) return { tier: 'denied', message: 'the command is empty' };
  let variable = false;
  const all = everyCommand(segments, where.home);
  if (!all) return { tier: 'denied', message: 'it nests sh -c or eval too deep to check' };
  const dirs = COMPUTED_CD.test(command) ? undefined : folders(all, where.cwd, where.home);
  if (!dirs) return { tier: 'denied', message: 'it changes to a folder Trimates cannot know in advance, so its paths cannot be checked' };
  for (const words of all)
    for (const dir of dirs) {
      const secret = namedPaths(words, dir, where.home).find((p) => isSecret(p, where.home));
      if (secret) return { tier: 'denied', message: 'it touches a credential', path: secret };
      const hidden = unchecked(words, dir, where.home);
      if (hidden.deny) return { tier: 'denied', message: `the pattern ${hidden.deny} could reach credentials, which Trimates cannot check` };
      if (hidden.ask) variable = true;
    }
  // sh < script, bash <<< "…" and bash <(…) run what comes in, which the words above do not show.
  if (REDIRECTED_SCRIPT.test(command)) return { tier: 3, why: 'runs a script it reads from its input, which Trimates cannot check' };
  for (let i = 0; i < segments.length; i++) {
    const why = danger(segments[i]!, segments[i + 1]);
    if (why) return { tier: 3, why };
  }
  // A path from a variable is shown and asked about, but never becomes a rule.
  const prefix = variable ? undefined : rulePrefix(segments[0]!);
  return prefix ? { tier: 2, prefix } : { tier: 2 };
}

// "Yes, and don't ask again" answers, for this session only. A command is let through when every command
// in it is read-only or starts with an allowed prefix, and nothing in it substitutes or redirects.
export class SessionRules {
  private readonly prefixes = new Set<string>();
  add(prefix: string) {
    this.prefixes.add(prefix);
  }
  list(): string[] {
    return [...this.prefixes];
  }
  clear() {
    this.prefixes.clear();
  }
  allows(command: string, where: { cwd: string; home: string }): boolean {
    if (!this.prefixes.size || /[`<>()$*?[{]/.test(command)) return false;
    const a = assess(command, where);
    if (a.tier !== 2) return a.tier === 1;
    const segments = looseSegments(command, where.home);
    return segments.every((words) => {
      const text = words.join(' ');
      if (!refusal(words.map((w) => `'${w.replace(/'/g, `'\\''`)}'`).join(' '), where)) return true;
      return [...this.prefixes].some((p) => text === p || text.startsWith(`${p} `));
    });
  }
}
