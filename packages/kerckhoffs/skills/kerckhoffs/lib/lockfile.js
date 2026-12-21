// The packages a lockfile pins, with versions and where each is written:
// [{ name, version, line }], or null for a format not read (bun.lockb, a
// binary file; bun.lock). package-lock.json and npm-shrinkwrap.json
// (lockfile v1 to v3), yarn.lock (v1 and berry) and pnpm-lock.yaml.

import { posix } from 'node:path';

const lineAt = (text, index) => text.slice(0, index).split('\n').length;

export function lockedPackages(file, text) {
  const base = posix.basename(file);
  const out = [];
  if (base === 'package-lock.json' || base === 'npm-shrinkwrap.json') {
    const lock = JSON.parse(text);
    for (const [key, v] of Object.entries(lock.packages ?? {})) {
      const i = key.lastIndexOf('node_modules/');
      if (i < 0 || v?.link || typeof v?.version !== 'string') continue;
      const at = text.indexOf(JSON.stringify(key));
      out.push({ name: v.name ?? key.slice(i + 'node_modules/'.length), version: v.version, line: at >= 0 ? lineAt(text, at) : 1 });
    }
    if (!out.length) {
      const visit = (deps) => { for (const [n, v] of Object.entries(deps ?? {})) { if (typeof v?.version === 'string') { const at = text.indexOf(JSON.stringify(n)); out.push({ name: n, version: v.version, line: at >= 0 ? lineAt(text, at) : 1 }); } visit(v?.dependencies); } };
      visit(lock.dependencies);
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
