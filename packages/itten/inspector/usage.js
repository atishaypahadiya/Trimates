// Command lines, read strictly (docs/CONTRACT.md, "Exit codes"). A command
// given a flag it does not know, a flag without its value, or more
// arguments than it takes prints what is wrong and exits 64 (EX_USAGE in
// sysexits.h) before it does anything: no report, no browser.
//
// The exit codes every Itten command shares with Kerckhoffs and Erlang:
//   0   complete, and no failing finding
//   1   failing findings, whether the run is complete or partial
//   2   refused: a guard declined to run, and nothing was judged
//   3   partial, and no failing finding
//   64  bad usage or bad input (a system file that is not valid)
//   70  the run failed inside the tool; nothing was judged
//   75  temporarily blocked: nothing was judged, and trying again may work
//       (the server gave no answer, reset, or answered 5xx)
// Precedence: 70, then 1, then 75, then 3.
// A file named on the command line is read before any work starts: one
// that is missing, unreadable or the wrong kind, or an --out path that
// cannot be written, is bad input (64), and nothing is written.
// Errors and warnings fail a run; info never does.

import { readFileSync, statSync, accessSync, constants, realpathSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export const EXIT = { ok: 0, failing: 1, refused: 2, partial: 3, usage: 64, input: 64, internal: 70, blocked: 75 };

// The code for a report/1, the number of its failing findings, and whether
// the report says the run was blocked (report.blocked). In order: 70 for a
// failure inside the tool (the command's own catch); 1 when a finding
// fails; 75 only when nothing was judged; 3 for a partial run, also one
// whose every job after the first load was dropped.
export const exitCode = (status, failing, blocked = false) => (
  status === 'refused' ? (blocked ? EXIT.blocked : EXIT.refused)
    : failing > 0 ? EXIT.failing : status === 'partial' ? EXIT.partial : EXIT.ok);

export class UsageError extends Error {}

// flags: { name: 'flag' (no value) | 'value' (one, required) | 'optional'
// (a value or none) | 'list' (a value, may repeat) }. positional: [min, max].
export function parse(argv, { flags = {}, positional = [0, 0] } = {}) {
  const o = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--') || a === '--') { o._.push(a); continue; }
    const k = a.slice(2), kind = flags[k];
    if (!kind) throw new UsageError(`unknown flag ${a}`);
    const next = argv[i + 1] !== undefined && !argv[i + 1].startsWith('--') ? argv[i + 1] : undefined;
    if (kind === 'flag') o[k] = true;
    else if (kind === 'optional') { o[k] = next ?? true; if (next !== undefined) i++; }
    else {
      if (next === undefined) throw new UsageError(`${a} needs a value`);
      i++;
      if (kind === 'list') (o[k] ??= []).push(next); else o[k] = next;
    }
  }
  if (o._.length < positional[0]) throw new UsageError(positional[0] === 1 ? 'an argument is missing' : `${positional[0]} arguments are needed`);
  if (o._.length > positional[1]) throw new UsageError(`unexpected argument "${o._[positional[1]]}"`);
  return o;
}

// --help: the usage line, the flags and where they are described, on stdout.
export function helpText(spec = {}) {
  const shape = { flag: '', value: ' <value>', optional: ' [<value>]', list: ' <value> (may repeat)' };
  const flags = Object.entries(spec.flags ?? {}).map(([k, kind]) => `  --${k}${shape[kind] ?? ''}`);
  return [`Usage: ${spec.usage ?? spec.name ?? 'itten'}`, ...(flags.length ? ['Flags:', ...flags, '  --help'] : ['Flags: --help']), ...(spec.docs ? [`See ${spec.docs}.`] : [])].join('\n');
}
export function help(spec) {
  console.log(helpText(spec));
  process.exit(EXIT.ok);
}

// Whether this module is the command that was run. The real paths are compared, so a command
// started through a linked folder (itten/ a symbolic link to a checkout elsewhere) runs.
export function startedAsCommand(moduleUrl) {
  try { return !!process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(moduleUrl)); } catch { return false; }
}

// With ITTEN_PARENT, the id of the program that started this one, a command ends with that program: nobody else would end it
// where the parent was killed, and its browser would go on with a page that never stands still. process.exit ends the browser too.
function endWithParent(given = process.env.ITTEN_PARENT) {
  if (!/^[1-9]\d*$/.test(given ?? '')) return;
  const first = process.ppid;
  if (first === 1 && given !== '1') process.exit(EXIT.internal);
  setInterval(() => { if (process.ppid !== first) process.exit(EXIT.internal); }, 1000).unref();
}

// --help, or parse(), or the message, the usage line and exit 64.
export function readArgs(argv, spec = {}) {
  endWithParent();
  if (argv.includes('--help')) help(spec);
  try { return parse(argv, spec); } catch (e) {
    if (!(e instanceof UsageError)) throw e;
    bad(spec, e.message);
  }
}
export function bad(spec, message) {
  console.error(`${spec.name ?? 'itten'}: ${message}`);
  if (spec.usage) console.error(`Usage: ${spec.usage}`);
  process.exit(EXIT.usage);
}

// Bad input: one line, naming the file and what is wrong; no usage line,
// since the command was spelled right.
export function badInput(spec, message) {
  console.error(`${spec.name ?? 'itten'}: ${message}`);
  process.exit(EXIT.input);
}

const unreadable = (e) => ({ ENOENT: 'does not exist', ENOTDIR: 'does not exist', EACCES: 'cannot be read (permission denied)', EPERM: 'cannot be read (permission denied)', EISDIR: 'is a folder, not a file' })[e.code] ?? `cannot be read (${e.code ?? e.message})`;

// A text file the flag `label` names; `kind` is what it should hold.
export function inputText(spec, label, path, kind = 'text') {
  let bytes;
  try { bytes = readFileSync(path); } catch (e) { badInput(spec, `${label} ${path} ${unreadable(e)}`); }
  let text;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { text = null; }
  if (text === null || text.includes('\0')) badInput(spec, `${label} ${path} is a binary file, not ${kind}`);
  return text;
}

export function inputJSON(spec, label, path) {
  const text = inputText(spec, label, path, 'JSON');
  try { return JSON.parse(text); } catch { badInput(spec, `${label} ${path} is not JSON`); }
}

export function inputFolder(spec, label, path) {
  let st;
  try { st = statSync(path); } catch (e) { badInput(spec, `${label} ${path} ${e.code === 'ENOENT' || e.code === 'ENOTDIR' ? 'does not exist' : unreadable(e)}`); }
  if (!st.isDirectory()) badInput(spec, `${label} ${path} is a file, not a folder`);
  try { accessSync(path, constants.R_OK | constants.X_OK); } catch { badInput(spec, `${label} ${path} cannot be read (permission denied)`); }
}

// An output path, checked without writing anything: what is there must be
// the right kind and writable, or else the nearest folder that exists must
// take new entries.
export function outputPath(spec, label, path, { folder = true } = {}) {
  const full = resolve(path);
  let st = null;
  try { st = statSync(full); } catch (e) { if (e.code !== 'ENOENT' && e.code !== 'ENOTDIR') badInput(spec, `${label} ${path} cannot be written (${e.code})`); }
  if (st) {
    if (folder && !st.isDirectory()) badInput(spec, `${label} ${path} is a file, not a folder`);
    if (!folder && st.isDirectory()) badInput(spec, `${label} ${path} is a folder, not a file`);
    try { accessSync(full, constants.W_OK | (folder ? constants.X_OK : 0)); } catch { badInput(spec, `${label} ${path} cannot be written (permission denied)`); }
    return;
  }
  let up = dirname(full);
  for (;;) {
    try { st = statSync(up); break; } catch { if (dirname(up) === up) badInput(spec, `${label} ${path} cannot be written`); up = dirname(up); }
  }
  if (!st.isDirectory()) badInput(spec, `${label} ${path} cannot be written: ${up} is a file`);
  try { accessSync(up, constants.W_OK | constants.X_OK); } catch { badInput(spec, `${label} ${path} cannot be written: ${up} is not writable`); }
}

// A file that cannot be written once the run has finished is still a
// failure inside the run (70), but Node's own one-line message says all
// there is to say; any other failure keeps its stack.
export const failureText = (spec, e) => (e && typeof e.code === 'string' && e.syscall && e.path ? `${spec.name ?? 'itten'}: ${e.message}` : String(e?.stack || e));
