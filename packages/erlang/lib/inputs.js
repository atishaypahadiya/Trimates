// Files and directories named on a command line. One that is missing,
// unreadable or the wrong kind is bad usage: one line on stderr naming it and
// what is wrong, exit 64, before any work starts (docs/CONTRACT.md). Shared
// by the erlang command and the harness scripts.
import { readFileSync, statSync, accessSync, constants } from 'node:fs';
import { dirname, relative, resolve, isAbsolute } from 'node:path';

export const EXIT_USAGE = 64;

const shown = (path) => { const r = relative(process.cwd(), resolve(path)); return r === '' ? '.' : r.startsWith('..') || isAbsolute(r) ? resolve(path) : r; };

// Why a path cannot be used, from the error the file system gave.
export function whyNot(e) {
  switch (e?.code) {
    case 'ENOENT': return 'does not exist';
    case 'EACCES': case 'EPERM': return 'cannot be read (permission denied)';
    case 'EISDIR': return 'is a directory, not a file';
    case 'ENOTDIR': return 'is under a path that is not a directory';
    default: return `cannot be read (${e?.code ?? e?.message ?? e})`;
  }
}

export function badInput(label, what) {
  process.stderr.write(`${label}: ${what}\n`);
  process.exit(EXIT_USAGE);
}

// The problem with a JSON file that must hold an object, or null: { value }
// when it is good.
export function jsonObject(path) {
  let bytes;
  try { bytes = readFileSync(path); } catch (e) { return { problem: `${shown(path)} ${whyNot(e)}` }; }
  let text;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return { problem: `${shown(path)} is not text (it is not UTF-8), so it is not JSON` }; }
  let value;
  try { value = JSON.parse(text.replace(/^\uFEFF/, '')); } catch (e) { return { problem: `${shown(path)} is not JSON (${e.message.replace(/\s+/g, ' ')})` }; }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return { problem: `${shown(path)} holds ${Array.isArray(value) ? 'a JSON array' : value === null ? 'null' : `a JSON ${typeof value}`}, not an object` };
  return { value };
}

export function readJsonObject(label, path) {
  const r = jsonObject(path);
  if (r.problem) badInput(label, r.problem);
  return r.value;
}

export function directoryProblem(path) {
  try { return statSync(path).isDirectory() ? null : `${shown(path)} is a file, not a directory`; } catch (e) { return `${shown(path)} ${whyNot(e)}`; }
}

// Why a report cannot be written at path, or null: the path is a directory,
// or the nearest folder that exists above it is a file or cannot be written.
export function outProblem(path) {
  const at = resolve(path);
  let st = null;
  try { st = statSync(at); } catch (e) { if (e.code !== 'ENOENT' && e.code !== 'ENOTDIR') return `${shown(path)} cannot be written (${e.code})`; }
  if (st?.isDirectory()) return `${shown(path)} is a directory, not a file`;
  if (st) { try { accessSync(at, constants.W_OK); return null; } catch { return `${shown(path)} cannot be written (permission denied)`; } }
  let dir = dirname(at);
  for (;;) {
    let ds = null;
    try { ds = statSync(dir); } catch (e) { if (e.code !== 'ENOENT' && e.code !== 'ENOTDIR') return `${shown(path)} is under ${shown(dir)}, which cannot be used (${e.code})`; }
    if (ds) {
      if (!ds.isDirectory()) return `${shown(path)} is under ${shown(dir)}, which is a file, not a directory`;
      try { accessSync(dir, constants.W_OK | constants.X_OK); return null; } catch { return `${shown(path)} cannot be written: ${shown(dir)} does not allow it (permission denied)`; }
    }
    const up = dirname(dir);
    if (up === dir) return null;
    dir = up;
  }
}
