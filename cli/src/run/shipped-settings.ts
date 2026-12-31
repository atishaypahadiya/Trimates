import type { CommitFiles } from './commit-files.js';
import { dockerPlaces, follow } from './dockerfile.js';
import { saidKind, settingSaid } from './recipe-said.js';

export type Files = Pick<CommitFiles, 'files' | 'read'> & Partial<Pick<CommitFiles, 'load'>>;

export const NOT_SHIPPED = /(?:^|[./_-])(?:dev(?:elopment)?|local|override|test(?:ing)?|ci|example|sample)(?=[./_-]|$)/i;
const PLATFORM = /(?:^|\/)(?:fly(?:\.prod(?:uction)?)?\.toml|render\.ya?ml|railway\.(?:json|toml)|app\.ya?ml)$/;
export const MAX_CHARS = 512 * 1024;
const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export const word = (name: string) => new RegExp(`(?<![A-Za-z0-9_$])${escaped(name)}(?![A-Za-z0-9_$])`);
const inside = (f: string, dir: string) => !dir || f.startsWith(`${dir}/`);

// The values the project's own production files give a setting: its Dockerfile, its compose file, and what a platform
// reads. One written for work, or as a sample, is none of them.
export function valuesShipped(files: Files, dir: string, name: string): Set<string> {
  const out = new Set<string>();
  for (const place of dockerPlaces(files, dir)) {
    if (NOT_SHIPPED.test(place.file) || (place.namedBy && NOT_SHIPPED.test(place.namedBy))) continue;
    const f = follow(files, place);
    if (!('why' in f) && Object.hasOwn(f.env, name)) out.add(f.env[name]!);
  }
  const near = (f: string) => { const at = f.slice(0, Math.max(0, f.lastIndexOf('/'))); return !at || at === dir || dir.startsWith(`${at}/`) || inside(at, dir); };
  for (const file of files.files) {
    const compose = saidKind(file) === 'compose';
    if ((!compose && !PLATFORM.test(file)) || NOT_SHIPPED.test(file) || !near(file)) continue;
    const text = files.read(file);
    if (text === undefined || text.length > MAX_CHARS || !text.includes(name)) continue;
    const plain = new RegExp(`^\\s*(?:-\\s*)?["']?${escaped(name)}["']?\\s*[:=]\\s*(?:"([^"]*)"|'([^']*)'|([^\\s#]+))`);
    text.split('\n').forEach((line, i) => {
      if (!word(name).test(line)) return;
      const v = compose ? settingSaid('compose', text, i + 1, name) : ((m) => m?.[1] ?? m?.[2] ?? m?.[3])(plain.exec(line));
      if (v !== undefined) out.add(/^\$\{\w+:?-([^}]*)\}$/.exec(v)?.[1] ?? v);
    });
  }
  return out;
}

// Whether the project's own files say it runs in production mode: its Dockerfile, compose file, platform or start script.
export function saysProduction(files: Files, dir: string): boolean {
  if (valuesShipped(files, dir, 'NODE_ENV').has('production')) return true;
  try {
    const { scripts } = JSON.parse(files.read(dir ? `${dir}/package.json` : 'package.json') ?? '{}') as { scripts?: Record<string, unknown> };
    return typeof scripts?.start === 'string' && /(?:^|[\s;&])NODE_ENV=["']?production\b/.test(scripts.start);
  } catch {
    return false;
  }
}
