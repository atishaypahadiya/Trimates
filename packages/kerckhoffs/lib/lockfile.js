// The packages a lockfile pins, with versions and where each is written:
// [{ name, version, line }], or null for a format not read (bun.lockb, a
// binary file; bun.lock). package-lock.json and npm-shrinkwrap.json
// (lockfile v1 to v3), yarn.lock (v1 and berry) and pnpm-lock.yaml.

import { posix } from 'node:path';

const lineAt = (text, index) => text.slice(0, index).split('\n').length;

// The line of each package in a lockfile of version 1, by its path. A name
// stands there twice: where it is pinned, and under requires of each package
// that asks for it, and the first of the two may be the asking.
function pinLines(text) {
  const lines = new Map();
  const open = [];
  let key = null;
  let line = 1;
  for (const [t] of text.matchAll(/"(?:[^"\\]|\\.)*"(\s*:)?|[{}[\]\n]/g)) {
    if (t === '\n') line++;
    else if (t === '{' || t === '[') {
      open.push(key?.name ?? '');
      if (open.length % 2 && open.every((k, i) => !i || i % 2 === 0 || k === 'dependencies')) lines.set(JSON.stringify(open.filter((_, i) => i && i % 2 === 0)), key?.line ?? 1);
      key = null;
    } else if (t === '}' || t === ']') open.pop();
    else if (t.endsWith(':')) { key = { name: JSON.parse(t.slice(0, -1).trimEnd()), line }; line += t.split('\n').length - 1; }
  }
  return lines;
}

export function lockedPackages(file, text) {
  const base = posix.basename(file);
  const out = [];
  if (base === 'package-lock.json' || base === 'npm-shrinkwrap.json') {
    const lock = JSON.parse(text);
    for (const [key, v] of Object.entries(lock.packages ?? {})) {
      const i = key.lastIndexOf('node_modules/');
      if (i < 0 || v?.link || typeof v?.version !== 'string') continue;
      const at = text.search(new RegExp(`${JSON.stringify(key).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*:`));
      out.push({ name: v.name ?? key.slice(i + 'node_modules/'.length), version: v.version, line: at >= 0 ? lineAt(text, at) : 1 });
    }
    if (!out.length) {
      const lines = pinLines(text);
      const visit = (deps, above) => {
        for (const [n, v] of Object.entries(deps ?? {})) {
          const path = [...above, n];
          if (typeof v?.version === 'string') out.push({ name: n, version: v.version, line: lines.get(JSON.stringify(path)) ?? 1 });
          visit(v?.dependencies, path);
        }
      };
      visit(lock.dependencies, []);
    }
    return out;
  }
  if (base === 'yarn.lock') {
    const lines = text.split('\n');
    let names = null;
    let start = 0;
    lines.forEach((l, i) => {
      if (l && !/^\s|^#|^__metadata:/.test(l) && l.trimEnd().endsWith(':')) {
        names = [...new Set(l.trimEnd().slice(0, -1).split(/,\s*/).map((s) => s.replace(/^"|"$/g, '')).map((s) => s.slice(0, s.indexOf('@', 1))).filter(Boolean))];
        start = i + 1;
        return;
      }
      const m = l.match(/^\s+version:?\s+"?([^"\s]+)"?/);
      if (m && names) { for (const name of names) out.push({ name, version: m[1], line: start }); names = null; }
    });
    return out;
  }
  if (base === 'pnpm-lock.yaml') {
    // Package keys: /name@1.2.3: (v6), name@1.2.3: (v9), /name/1.2.3: (v5),
    // with peer suffixes in parentheses or after an underscore.
    for (const m of text.matchAll(/^ {2}['"]?\/?((?:@[^/\s'"]+\/)?[^@/\s'"(]+)[@/](\d[^:\s'"()_]*)[^:\n]*['"]?:\s*$/gm)) out.push({ name: m[1], version: m[2], line: lineAt(text, m.index) });
    return [...new Map(out.map((p) => [`${p.name}@${p.version}`, p])).values()];
  }
  return null;
}

// What the package manager that wrote a lockfile calls adding a package, and
// where it is told a version for a package that another one pulls in.
const TOOLS = [
  [/^(?:package-lock|npm-shrinkwrap)\.json$/, 'npm install', 'an overrides entry'],
  [/^pnpm-lock\.yaml$/, 'pnpm add', 'an overrides entry for pnpm'],
  [/^yarn\.lock$/, 'yarn add', 'a resolutions entry'],
  [/^bun\.lockb?$/, 'bun add', 'an overrides entry'],
];
export function installing(file) {
  const [, add, over] = TOOLS.find(([re]) => re.test(posix.basename(file))) ?? TOOLS[0];
  return { add, over, npm: add === 'npm install' };
}
