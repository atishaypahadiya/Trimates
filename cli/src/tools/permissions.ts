import { existsSync } from 'node:fs';
import { basename } from 'node:path';
import { holdsSecrets, isSecret, resolvePath } from './paths.js';
import { refusal } from './shell.js';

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

// The commands inside a sh -c or eval string.
function innerCommands(words: string[], home: string): string[][][] {
  const [first, ...args] = unwrap(words);
  if (!first) return [];
  const cmd = basename(first);
  if (!((SHELLS.has(cmd) && flagsOf(args).includes('c')) || cmd === 'eval')) return [];
  return args.filter((a) => !a.startsWith('-')).map((inner) => looseSegments(inner, home));
}

const GLOB = /[*?[]/;

// A word that names files in a way no check can see through: a pattern whose fixed part is a credential
// folder, the home folder or above it; or a path built from a variable.
function unchecked(words: string[], cwd: string, home: string): { deny?: string; ask?: string } {
  for (const w of words) {
    const v = w.startsWith('-') && w.includes('=') ? w.slice(w.indexOf('=') + 1) : w;
    if (/\$\{?[A-Za-z_]/.test(v) && v.includes('/')) return { ask: v };
    if (!GLOB.test(v) || !(v.includes('/') || v.startsWith('~'))) continue;
    const fixed = v.slice(0, v.search(GLOB));
    const dir = resolvePath(fixed.slice(0, fixed.lastIndexOf('/') + 1) || '.', { cwd, home });
    if (isSecret(dir, home) || holdsSecrets(dir, home)) return { deny: v };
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

// What a rule allowing this command would be called, or nothing when no safe one exists.
export function rulePrefix(words: string[]): string | undefined {
  const [first, ...args] = words;
  if (!first || NEVER_A_RULE.has(basename(first)) || RESERVED.has(first) || /[/*?[$]/.test(first)) return undefined;
  if (INTERPRETERS.has(first)) {
    // python3 manage.py, never python3 -c.
    const script = args[0];
    return script && !script.startsWith('-') ? `${first} ${script}` : undefined;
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

// Which tier a command is in, judged on what it would really run.
export function assess(command: string, where: { cwd: string; home: string }): Assessment {
  const strict = refusal(command, where);
  if (!strict) return { tier: 1 };
  if (strict.kind === 'blocked') return { tier: 'denied', message: strict.message, path: strict.path! };
  if (strict.kind === 'wide') return { tier: 'denied', message: strict.message };
  const segments = looseSegments(command, where.home);
  if (!segments.length) return { tier: 'denied', message: 'the command is empty' };
  let variable = false;
  for (const words of [...segments, ...segments.flatMap((s) => innerCommands(s, where.home).flat())]) {
    const secret = namedPaths(words, where.cwd, where.home).find((p) => isSecret(p, where.home));
    if (secret) return { tier: 'denied', message: 'it touches a credential', path: secret };
    const hidden = unchecked(words, where.cwd, where.home);
    if (hidden.deny) return { tier: 'denied', message: `the pattern ${hidden.deny} could reach credentials, which Trimates cannot check` };
    if (hidden.ask) variable = true;
  }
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
    if (!this.prefixes.size || /[`<>()$*?[]/.test(command)) return false;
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
