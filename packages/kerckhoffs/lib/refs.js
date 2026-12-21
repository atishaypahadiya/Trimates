// Where a project's source of truth names a variable or holds a value: for
// guided fixes, which must list every place a person has to change.
//
// A project is a directory with a package.json. Its files are every file
// below it except build output, dependencies and version control
// (OUTPUT_DIRS), nested projects (a directory with its own package.json)
// symlinks, which are never followed, and what the scan excludes
// (lib/scope.js). Env files are included: a
// variable's definition is a place to change too.

import { readdirSync, readFileSync, existsSync, statSync } from 'node:fs';
import { join, posix } from 'node:path';
import { excluded } from './scope.js';

export const OUTPUT_DIRS = new Set(['node_modules', '.git', 'dist', 'build', 'out', '.next', '.svelte-kit', '.output', '.vercel', '.netlify', '.astro', 'coverage']);
const MAX = 1 << 20;

// Files of the project at proj (relative to root, '' or '.' for the root),
// as paths relative to root.
export function projectFiles(root, proj) {
  const base = proj === '.' ? '' : proj;
  const out = [];
  const visit = (rel) => {
    let entries;
    try { entries = readdirSync(join(root, rel), { withFileTypes: true }); } catch { return; }
    for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const p = rel ? `${rel}/${e.name}` : e.name;
      if (e.isSymbolicLink() || excluded(join(root, p))) continue;
      if (e.isDirectory()) {
        if (OUTPUT_DIRS.has(e.name) || existsSync(join(root, p, 'package.json'))) continue;
        visit(p);
      } else if (e.isFile()) out.push(p);
    }
  };
  visit(base);
  return out;
}

function text(root, file) {
  try {
    if (statSync(join(root, file)).size > MAX) return null;
    const t = readFileSync(join(root, file), 'utf8');
    return t.includes('\0') ? null : t;
  } catch { return null; }
}

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Every place in the project a name occurs as a whole word:
// [{ file, line, column, symbol }].
export function references(root, proj, names) {
  if (!names.length) return [];
  const re = new RegExp(`(?<![A-Za-z0-9_$])(?:${names.map(escape).join('|')})(?![A-Za-z0-9_$])`, 'g');
  const out = [];
  for (const file of projectFiles(root, proj)) {
    const t = text(root, file);
    if (t === null) continue;
    t.split('\n').forEach((line, i) => {
      for (const m of line.matchAll(re)) out.push({ file, line: i + 1, column: m.index + 1, symbol: m[0] });
    });
  }
  return out;
}

// Every place in the project a value occurs: [{ file, line, column }]. The
// value is compared in memory and never returned.
export function occurrences(root, proj, value) {
  const out = [];
  for (const file of projectFiles(root, proj)) {
    const t = text(root, file);
    if (t === null) continue;
    t.split('\n').forEach((line, i) => {
      for (let k = line.indexOf(value); k !== -1; k = line.indexOf(value, k + 1)) out.push({ file, line: i + 1, column: k + 1 });
    });
  }
  return out;
}

// The environment variables a line of code reads: import.meta.env.X,
// process.env.X, process.env['X'], and names imported from SvelteKit's
// $env modules.
export function envReads(line) {
  const names = new Set();
  for (const m of line.matchAll(/(?:import\.meta\.env|process\.env)\s*(?:\.\s*([A-Za-z_][A-Za-z0-9_]*)|\[\s*['"]([A-Za-z_][A-Za-z0-9_]*)['"]\s*\])/g)) names.add(m[1] ?? m[2]);
  const sk = line.match(/import\s*\{([^}]*)\}\s*from\s*['"]\$env\/(?:static|dynamic)\/(?:public|private)['"]/);
  if (sk) for (const n of sk[1].split(',')) { const x = n.trim().split(/\s+as\s+/)[0]; if (x) names.add(x); }
  return [...names];
}

// The project a file belongs to: its nearest ancestor directory (relative
// to root) with a package.json, or null.
export function projectOf(root, file) {
  for (let d = posix.dirname(file); ; d = posix.dirname(d)) {
    if (existsSync(join(root, d === '.' ? '' : d, 'package.json'))) return d;
    if (d === '.' || d === '') return null;
  }
}

// Locations deduplicated by file and line, in order; a later duplicate's
// symbol is kept on the first.
export function uniqueLines(locs) {
  const seen = new Map();
  const out = [];
  for (const l of locs) {
    const k = `${l.file}:${l.line}`;
    const first = seen.get(k);
    if (!first) { const c = { ...l }; seen.set(k, c); out.push(c); } else if (l.symbol && !first.symbol) first.symbol = l.symbol;
  }
  return out;
}
