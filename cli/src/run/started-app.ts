import { readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { readGit } from '../tools/shell.js';

// Which app a run started, and which app each finding is in. A finding may be proved or ruled out only when it is
// in the app that was started: another app's headers say nothing of it. Folders are relative to the run's folder,
// '' being the folder itself; started is why not when Trimates cannot tell.
export type AppScope = { started: string | { why: string }; ownerOf: (file: string) => string };

type Pkg = { name?: string; scripts: Record<string, string> };

// Only tracked package.json files count: one the build or an install wrote is not an app of the repository's.
function packages(folder: string): Map<string, Pkg> {
  const out = new Map<string, Pkg>();
  const listed = readGit(['-c', 'core.quotePath=false', 'ls-files', '-z', '--', 'package.json', ':(glob)**/package.json'], folder);
  if (listed === undefined) return out;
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

// Commands and flags that start every package, or several at once.
const SEVERAL = /(^|\s)(turbo|nx|lerna|concurrently|npm-run-all|run-p|run-s|--workspaces|-ws|-r|--recursive|--parallel)(\s|=|$)/;
const TARGET = /(?:^|\s)(?:--prefix|-C|--dir|-w|--workspace|--filter|-F)(?:=|\s+)(\S+)/g;
const SCRIPT = /^(?:npm|pnpm|yarn|bun)\s+(?:(?:run|run-script)\s+)?(\S+)/;
const BUILTIN = new Set(['install', 'i', 'ci', 'add', 'exec', 'dlx', 'x', 'test', 'build']);

type Found = string | 'several' | 'missing-app' | 'missing-script' | 'unknown';
const FILE = /^[\w.@][\w./@-]*(\/[\w.@-]+|\.(?:[cm]?[jt]s|py|rb|php))$/;

// at: the package whose script this is, which the script runs in; undefined for the command the person gave.
function startedBy(command: string, pkgs: Map<string, Pkg>, ownerOf: (f: string) => string, depth: number, at?: string): Found {
  const c = command.trim();
  const byName = (x: string) => {
    const d = clean(x);
    if (pkgs.has(d)) return d;
    return [...pkgs].find(([, p]) => p.name === x)?.[0];
  };
  const cd = /^cd\s+(\S+)\s*&&/.exec(c);
  if (cd) return byName(cd[1]!) ?? 'missing-app';
  const yarnWs = /^yarn\s+workspace\s+(\S+)/.exec(c);
  if (yarnWs) return byName(yarnWs[1]!) ?? 'missing-app';
  if (SEVERAL.test(c)) return 'several';
  const targets = [...c.matchAll(TARGET)].map((m) => m[1]!);
  if (targets.length > 1) return 'several';
  if (targets.length === 1) return byName(targets[0]!) ?? 'missing-app';
  const s = SCRIPT.exec(c);
  const here = at ?? '';
  if (s && !BUILTIN.has(s[1]!) && !s[1]!.startsWith('-')) {
    const script = pkgs.get(here)?.scripts[s[1]!];
    // `pnpm vite` runs a binary, not a script; only npm says that a missing script is an error.
    if (script === undefined) return /^npm\s/.test(c) ? 'missing-script' : here;
    return depth >= 3 ? here : startedBy(script, pkgs, ownerOf, depth + 1, here);
  }
  // A program given a file of the repository runs the app that file is in.
  const file = c.split(/\s+/).slice(1).find((w) => FILE.test(w));
  if (file) return ownerOf(posix.join(here, file));
  return at ?? 'unknown';
}

export function appScope(folder: string, start: string): AppScope {
  const pkgs = packages(folder);
  const dirs = [...pkgs.keys()].sort((a, b) => b.length - a.length);
  const ownerOf = (file: string) => {
    const f = clean(file);
    return dirs.find((d) => d !== '' && (f === d || f.startsWith(`${d}/`))) ?? '';
  };
  // A folder with one package, or none, holds one app: whatever starts, starts it.
  if (dirs.filter((d) => d !== '').length === 0) return { started: '', ownerOf };
  const found = startedBy(start, pkgs, ownerOf, 0);
  const why =
    found === 'several'
      ? `${start} starts more than one app`
      : found === 'missing-app'
        ? `${start} names no app Trimates can find`
        : found === 'missing-script'
          ? `${start} runs a script package.json does not have`
          : found === 'unknown'
            ? `${start} names no app of the several in this folder`
            : undefined;
  return { started: why ? { why } : found, ownerOf };
}

export const appName = (dir: string) => (dir === '' ? 'the top-level package' : dir);
