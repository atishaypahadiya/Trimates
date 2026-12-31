import { posix } from 'node:path';
import type { Files } from './shipped-settings.js';

// Which files of the project a specifier may name.

const key = (f: string) => f.replace(/\.[cm]?[jt]sx?$/i, '').replace(/\/index$/, '');
const inside = (f: string, dir: string) => !dir || f.startsWith(`${dir}/`);

// The project's own packages, by name, with their folders.
export type Packages = Map<string, string>;
export function packagesOf(files: Files): Packages {
  const at = files.files.filter((f) => /(?:^|\/)package\.json$/.test(f) && !/node_modules/.test(f));
  files.load?.(at);
  const out: Packages = new Map();
  for (const f of at) {
    try {
      const { name } = JSON.parse(files.read(f) ?? '{}') as { name?: unknown };
      if (typeof name === 'string' && name) out.set(name, f.slice(0, Math.max(0, f.length - '/package.json'.length)));
    } catch {}
  }
  return out;
}

// Where an alias points is set in some other file, so it is matched by the end of the path.
export function filesNamed(among: string[], packages: Packages, from: string, spec: string): string[] {
  if (/^\.{1,2}(?:\/|$)/.test(spec)) {
    const at = key(posix.join(posix.dirname(from), spec).replace(/\/$/, ''));
    return among.filter((f) => key(f) === at);
  }
  const own = [...packages].find(([name]) => spec === name || spec.startsWith(`${name}/`));
  if (own) return among.filter((f) => inside(f, own[1]));
  const ends = (t: string) => among.filter((f) => key(f) === t || key(f).endsWith(`/${t}`));
  const path = key(spec.replace(/^(?:[@~$]\/|[~$#]\/?)/, ''));
  if (path.includes('/') || path !== key(spec)) {
    const found = ends(path);
    const rest = path.slice(path.indexOf('/') + 1);
    // @src/x: a scope of npm looks the same, and then one word is too little to go by.
    return found.length || !rest.includes('/') ? found : ends(rest);
  }
  return [];
}
