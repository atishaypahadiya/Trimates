import { existsSync, readdirSync, realpathSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { holdsSecrets, isSecret, resolvePath } from './paths.js';
import { gitLineRisk, refusal } from './shell.js';
import { globToRegExp } from './walk.js';

// Tier 1 runs at once, tier 2 asks, tier 3 asks with a warning and never becomes a rule. denied never runs.
export type Assessment =
  | { tier: 1 }
  | { tier: 2; prefix?: string }
  | { tier: 3; why: string }
  | { tier: 'denied'; message: string; path?: string };

export type Decision = 'once' | 'always' | 'no';
// title: the question, when it is not about running a command; cwd is left out when empty.
// always: the words of the "don't ask again" answer, where the prefix alone would not say what it covers.
// facts: a short line each, label then text, drawn in place of the command and the reason, for a question
// whose commands say less than what it reads, runs, changes and costs.
export type PermissionRequest = { command: string; cwd: string; reason?: string; tier: 2 | 3; why?: string; prefix?: string; title?: string; always?: string; facts?: [string, string][] };

const SHELLS = new Set(['sh', 'bash', 'zsh', 'fish', 'dash', 'ksh', 'csh', 'tcsh']);
const INTERPRETERS = new Set(['python', 'python3', 'node', 'ruby', 'perl', 'php', 'bun', 'deno', ...SHELLS]);
// Tools whose first operand says what they do, so a rule names both: "npm test", not "npm".
const SUBCOMMANDS = new Set(['git', 'npm', 'npx', 'pnpm', 'yarn', 'bunx', 'cargo', 'go', 'docker', 'kubectl', 'gh', 'pip', 'pip3', 'brew', 'make', 'uv', 'poetry', 'swift', 'dotnet', 'mvn', 'gradle', 'terraform', 'rails', 'bundle', 'mix', 'flutter', 'dart', 'just']);
// Words that run whatever follows them, so a rule for them would allow anything.
const WRAPPERS = new Set(['command', 'builtin', 'exec', 'nohup', 'time', 'nice', 'env', 'xargs', 'timeout', 'caffeinate', 'watch']);
const NEVER_A_RULE = new Set(['sudo', 'su', 'doas', 'eval', 'source', '.', ...WRAPPERS]);
// Wrapper options whose value is always the next word, which is then not the command. One whose value is
// optional, as xargs -i, is left out: the next word may be the command.
const WRAPPER_VALUES: Record<string, string[]> = {
  env: ['-C', '--chdir', '-u', '--unset'],
  timeout: ['-s', '--signal', '-k', '--kill-after'],
  nice: ['-n', '--adjustment'],
  xargs: ['-I', '-n', '-P', '-L', '-d', '-E', '-s', '-a', '--arg-file', '--delimiter', '--max-args', '--max-procs'],
  watch: ['-n', '--interval'],
  caffeinate: ['-t', '-w'],
};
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
      const takesValue = WRAPPER_VALUES[basename(w)] ?? [];
      i++;
      // Their own flags and the values some take, and timeout's duration.
      while (i < words.length && (words[i]!.startsWith('-') || /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[i]!) || /^\d+[smhd]?$/.test(words[i]!))) {
        i += takesValue.includes(words[i]!) ? 2 : 1;
      }
    } else break;
  }
  return words.slice(i);
}

const flagsOf = (args: string[]) => args.filter((a) => /^-[A-Za-z]/.test(a)).map((a) => a.slice(1)).join('');
const has = (args: string[], ...long: string[]) => args.some((a) => long.includes(a));

// Why one command can do lasting damage, or nothing.
function danger(words: string[], next: string[] | undefined, cwd: string): string | undefined {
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
  if (INTERPRETERS.has(cmd) && readsScriptFromInput(cmd, args, cwd)) return 'runs a script it reads from its input, which Trimates cannot check';
  if ((cmd === 'curl' || cmd === 'wget') && next) {
    const into = basename(unwrap(next)[0] ?? '');
    if (INTERPRETERS.has(into) || into === 'sudo') return 'runs a script straight from the internet';
  }
  // A shell given a string runs it: what is in the string counts.
  for (const segs of innerCommands(words, '')) for (let i = 0; i < segs.length; i++) {
    const why = danger(segs[i]!, segs[i + 1], cwd);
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

// /dev/stdin by any spelling: /dev//stdin, ../../dev/fd/0, or a link to one. Anything under /dev or /proc
// counts, since none of it is a script on disk.
function isInput(script: string, cwd: string): boolean {
  let path = resolve(cwd, script);
  try {
    path = realpathSync.native(path);
  } catch {}
  return INPUT_DEVICE.test(path) || /^\/(?:dev|proc)\//.test(path) || /^\/private\/var\/run\/fd\//.test(path);
}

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
function readsScriptFromInput(cmd: string, args: string[], cwd: string): boolean {
  if (args.some((a) => /^--?(version|help)$/.test(a) || a === '-V' || a === '-h')) return false;
  if (SHELLS.has(cmd) && flagsOf(args).includes('c')) return false;
  if (args.some((a) => (INLINE[cmd] ?? []).includes(a) || (INLINE[cmd] ?? []).some((f) => f.length === 2 && a.startsWith(f) && a.length > 2))) return false;
  if (cmd === 'deno' || (cmd.startsWith('python') && args.includes('-m'))) return false;
  const script = scriptOperand(cmd, args);
  return script === undefined || script === '-' || isInput(script, cwd) || (SHELLS.has(cmd) && args.includes('-s'));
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
// The most words one word may stand for once its braces are written out.
const MAX_WORDS = 256;

// Every word sh makes of one with braces, {a,b} and {1..3} nested or not, before it expands ~ and patterns.
// undefined when there are more than MAX_WORDS.
export function expandBraces(word: string): string[] | undefined {
  for (let i = 0; i < word.length; i++) {
    if (word[i] !== '{' || word[i - 1] === '$') continue;
    let depth = 0;
    let j = i;
    const commas: number[] = [];
    for (; j < word.length; j++) {
      const c = word[j];
      if (c === '{') depth++;
      else if (c === '}' && --depth === 0) break;
      else if (c === ',' && depth === 1) commas.push(j);
    }
    // A { that never closes is a plain character; one after it may still open a group.
    if (j >= word.length) continue;
    const inner = word.slice(i + 1, j);
    let alternatives: string[];
    if (commas.length) alternatives = [i, ...commas].map((at, k) => word.slice(at + 1, k < commas.length ? commas[k] : j));
    else {
      const range = /^(-?\d+|[A-Za-z])\.\.(-?\d+|[A-Za-z])(?:\.\.(-?\d+))?$/.exec(inner);
      if (!range) continue;
      const numeric = /\d/.test(range[1]!);
      const [from, to] = numeric ? [Number(range[1]), Number(range[2])] : [range[1]!.charCodeAt(0), range[2]!.charCodeAt(0)];
      const step = Math.abs(Number(range[3] ?? 1)) || 1;
      if (Math.abs(to - from) / step + 1 > MAX_WORDS) return undefined;
      alternatives = [];
      for (let k = from; from <= to ? k <= to : k >= to; k += from <= to ? step : -step) alternatives.push(numeric ? String(k) : String.fromCharCode(k));
    }
    const out: string[] = [];
    for (const alt of alternatives) {
      const more = expandBraces(word.slice(0, i) + alt + word.slice(j + 1));
      if (!more || out.push(...more) > MAX_WORDS) return undefined;
    }
    return out;
  }
  return [word];
}
// How many names a pattern may be checked against before it is refused unchecked.
const MAX_MATCHES = 5000;

// The files a pattern names, as sh would expand it: no dot files unless the part starts with a dot. undefined
// when there are too many to check.
function globMatches(pattern: string, cwd: string, home: string): string[] | undefined {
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
      for (const n of names) if ((part.startsWith('.') || !n.startsWith('.')) && re.test(n)) next.push(join(dir, n));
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
    const pattern = v;
    if (!GLOB.test(pattern)) continue;
    const fixed = pattern.slice(0, pattern.search(GLOB));
    const dir = resolvePath(fixed.slice(0, fixed.lastIndexOf('/') + 1) || '.', { cwd, home });
    if ((v.includes('/') || v.startsWith('~')) && (isSecret(dir, home) || holdsSecrets(dir, home))) return { deny: v };
    const matches = globMatches(pattern, cwd, home);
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
    // Every word, not only the command's own: env -C moves what it runs.
    for (let i = 0; i < words.length; i++) {
      const a = words[i]!;
      const eq = a.indexOf('=');
      if (eq > 0 && DIR_OPTIONS.has(a.slice(0, eq))) add(a.slice(eq + 1));
      else if (DIR_OPTIONS.has(a) && words[i + 1]) add(words[++i]!);
      else if (/^-C./.test(a)) add(a.slice(2));
    }
  }
  return [...dirs];
}

// env's options that only set up what it runs; any other, -S above all, could change what runs.
const ENV_SAFE = new Set(['-', '--', '-i', '--ignore-environment', '-u', '--unset', '-C', '--chdir', '-0', '--null', '-v', '--debug']);
const ENV_VALUE = new Set(['-u', '--unset', '-C', '--chdir']);
function unknownEnvOption(words: string[]): boolean {
  for (let i = 0; i < words.length; i++) {
    if (basename(words[i]!) !== 'env') continue;
    for (let j = i + 1; j < words.length; j++) {
      const w = words[j]!;
      if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(w)) continue;
      if (!w.startsWith('-') || w === '--') break;
      if (/^(-u|-C).|^--(unset|chdir)=/.test(w)) continue;
      if (!ENV_SAFE.has(w)) return true;
      if (ENV_VALUE.has(w)) j++;
    }
  }
  return false;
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
const UNKNOWN = '\0';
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
  // Braces are written out first, as sh does: every word they make is checked.
  const written = all.map((words) => words.flatMap((w) => expandBraces(w) ?? [UNKNOWN]));
  if (written.some((words) => words.includes(UNKNOWN))) return { tier: 'denied', message: 'its braces make more words than Trimates can check' };
  // env -S splits its string by rules of its own, which these words do not follow.
  if (written.some(unknownEnvOption)) return { tier: 'denied', message: 'env has an option Trimates does not know, such as -S, which splits its string in ways Trimates cannot check' };
  // CDPATH (cdpath in zsh) sends cd somewhere else. Commands run without it, so only one that sets it here
  // could; the words are read with quotes and escapes gone.
  const cdpath = /cdpath/i.test(command) || written.some((words) => words.some((w) => /cdpath/i.test(w)));
  const dirs = COMPUTED_CD.test(command) || cdpath ? undefined : folders(written, where.cwd, where.home);
  if (!dirs) return { tier: 'denied', message: 'it changes to a folder Trimates cannot know in advance, so its paths cannot be checked' };
  for (const words of written)
    for (const dir of dirs) {
      const secret = namedPaths(words, dir, where.home).find((p) => isSecret(p, where.home));
      if (secret) return { tier: 'denied', message: 'it touches a credential', path: secret };
      const hidden = unchecked(words, dir, where.home);
      if (hidden.deny) return { tier: 'denied', message: `the pattern ${hidden.deny} could reach credentials, which Trimates cannot check` };
      if (hidden.ask) variable = true;
    }
  // A repository's own git settings, or git options that change them: asked every time, with the reason.
  // Read from the loose words, which a subshell or a group does not stop, and from inside sh -c.
  const repo = strict.repo ? strict.message : gitLineRisk(all, where.cwd, where.home);
  if (repo) return { tier: 3, why: repo };
  // sh < script, bash <<< "…" and bash <(…) run what comes in, which the words above do not show.
  if (REDIRECTED_SCRIPT.test(command)) return { tier: 3, why: 'runs a script it reads from its input, which Trimates cannot check' };
  for (let i = 0; i < segments.length; i++) {
    const why = danger(segments[i]!, segments[i + 1], where.cwd);
    if (why) return { tier: 3, why };
  }
  // A path from a variable is shown and asked about, but never becomes a rule.
  const prefix = variable ? undefined : rulePrefix(segments[0]!);
  return prefix ? { tier: 2, prefix } : { tier: 2 };
}

// "Yes, and don't ask again" answers, for this session only. A command is let through when every command
// in it is read-only or starts with an allowed prefix, and nothing in it substitutes or redirects.
// What the person allowed for the session: command prefixes, and apart from them, addresses web_fetch may
// read on this computer or network. Kept apart so an approved address can never pass for a command: a
// repository can hold a program at ./http:/intranet.test, which the shell runs as http://intranet.test.
//
// The mode, which shift+tab cycles: ask puts every command past reading to the person; auto runs without
// asking what a "don't ask again" answer could have covered, and still asks about the rest and anything it
// warns about; read-only runs nothing past reading. Credentials stay refused in every mode.
export type Mode = 'ask' | 'auto' | 'read-only';
export const MODES: readonly Mode[] = ['ask', 'auto', 'read-only'];

export class SessionRules {
  private readonly prefixes = new Set<string>();
  private readonly origins = new Set<string>();
  // Coding agents the person said to ask without asking them first, this session.
  private readonly agents = new Set<string>();
  // Inspectors of pages the person said to run without asking, each for one address, this session.
  private readonly inspectors = new Set<string>();
  mode: Mode = 'ask';
  // Auto mode's yes: a tier 2 command whose every part reads, or has a prefix a rule could hold, with
  // nothing substituted, redirected or globbed, which no rule could cover either. Each part on its own, so a
  // harmless first command never stands for a second: touch a && ./run.sh still asks.
  autoApproves(command: string, where: { cwd: string; home: string }): boolean {
    if (this.mode !== 'auto' || /[`<>()$*?[{]/.test(command)) return false;
    const a = assess(command, where);
    if (a.tier !== 2 || a.prefix === undefined) return false;
    return looseSegments(command, where.home).every((words) => !refusal(words.map((w) => `'${w.replace(/'/g, `'\\''`)}'`).join(' '), where) || rulePrefix(words) !== undefined);
  }
  add(prefix: string) {
    this.prefixes.add(prefix);
  }
  list(): string[] {
    return [...this.prefixes];
  }
  addOrigin(origin: string) {
    this.origins.add(origin);
  }
  hasOrigin(origin: string): boolean {
    return this.origins.has(origin);
  }
  listOrigins(): string[] {
    return [...this.origins];
  }
  addAgent(name: string) {
    this.agents.add(name);
  }
  hasAgent(name: string): boolean {
    return this.agents.has(name);
  }
  listAgents(): string[] {
    return [...this.agents];
  }
  addInspector(key: string) {
    this.inspectors.add(key);
  }
  hasInspector(key: string): boolean {
    return this.inspectors.has(key);
  }
  listInspectors(): string[] {
    return [...this.inspectors];
  }
  clear() {
    this.prefixes.clear();
    this.origins.clear();
    this.agents.clear();
    this.inspectors.clear();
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
