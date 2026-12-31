// Where a project keeps its Prisma schemas: one file or several, at the root
// or in one app of many.

import { readdirSync } from 'node:fs';
import { join, posix } from 'node:path';
import { OUTPUT_DIRS } from './sources.js';
import { excluded } from './scope.js';

// The folder a schema and its migrations share.
export function prismaHome(rel) {
  const parts = posix.dirname(rel).split('/');
  const at = parts.indexOf('prisma');
  return at === -1 ? posix.dirname(rel) : parts.slice(0, at + 1).join('/');
}

export function prismaFiles(root) {
  const out = [];
  const walk = (dir, rel) => {
    let entries;
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const abs = join(dir, e.name);
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (excluded(abs)) continue;
      if (e.isDirectory() && !OUTPUT_DIRS.has(e.name) && !e.name.startsWith('.')) walk(abs, r);
      else if (e.isFile() && e.name.endsWith('.prisma')) out.push(r);
    }
  };
  walk(root, '');
  // The one at the root is the project's own where two name the same model.
  const depth = (r) => prismaHome(r).split('/').length;
  return out.sort((a, b) => depth(b) - depth(a) || (a < b ? -1 : 1));
}
