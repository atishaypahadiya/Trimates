// The stages of a Dockerfile, and what of each is in the image that is
// shipped. A stage that is built only to copy a result out of leaves nothing
// else behind: neither its files nor its build arguments.

import { posix } from 'node:path';
import { globMatcher } from './git.js';

// The environment files next build reads, which output: 'standalone' copies.
const NEXT_READS = /^\.env(?:\.production)?(?:\.local)?$/;
const absolute = (dir, p) => (p.startsWith('/') ? posix.normalize(p) : posix.normalize(posix.join(dir, p))).replace(/(.)\/+$/, '$1');
const under = (dir, path) => (dir === '/' ? path.slice(1) : path === dir ? '' : path.startsWith(`${dir}/`) ? path.slice(dir.length + 1) : null);

// ops: the instructions, in order. copyArgs reads those of a COPY. targets:
// the stages a compose file asks for by name.
export function stagesOf(ops, copyArgs, targets = []) {
  const stages = [];
  const at = new Map();
  const find = (name) => { const k = stages.findIndex((s) => s.name === name.toLowerCase()); return k >= 0 ? k : /^\d+$/.test(name) && stages[name] ? Number(name) : -1; };
  let dir = '/';
  for (const op of ops) {
    if (op.op === 'FROM') {
      const m = op.args.replace(/^(?:--\S+\s+)*/, '').match(/^(\S+)(?:\s+as\s+(\S+))?/i);
      const parent = m ? find(m[1]) : -1;
      stages.push({ name: (m?.[2] ?? '').toLowerCase(), parent, copies: [], runs: [], used: false });
      if (parent >= 0) stages[parent].used = true;
      dir = parent >= 0 ? stages[parent].dir : '/';
      stages.at(-1).dir = dir;
      continue;
    }
    const stage = stages.at(-1);
    at.set(op, { stage: stages.length - 1, dir });
    if (!stage) continue;
    if (op.op === 'WORKDIR') { dir = absolute(dir, op.args.replace(/^["']|["']$/g, '')); stage.dir = dir; }
    if (op.op === 'RUN') {
      stage.runs.push(op.args);
      for (const m of op.args.matchAll(/--mount=\S*\bfrom=([^\s,]+)/g)) { const k = find(m[1]); if (k >= 0) stages[k].used = true; }
    }
    if (op.op === 'COPY') {
      const { flags, sources, dest } = copyArgs(op.args);
      const from = flags.from ? find(flags.from[0]) : -1;
      if (from >= 0) { stages[from].used = true; stage.copies.push({ from, sources, dest: absolute(dir, dest), into: dest.endsWith('/') || sources.length > 1 }); }
    }
  }
  const last = stages.length - 1;
  const asked = new Set([last, ...targets.map((t) => find(t))]);
  // A stage nothing else takes from is an image of its own to somebody who names it.
  const ends = (k) => (asked.has(k) ? 'yes' : stages[k].used ? 'no' : 'other');
  const better = (a, b) => (a === 'yes' || b === 'yes' ? 'yes' : a === 'other' || b === 'other' ? 'other' : 'no');

  // Whether what is set in a stage is in the history of a shipped image: 'yes', 'other', 'no'.
  const history = (k) => stages.reduce((r, s, i) => (s.parent === k ? better(r, history(i)) : r), ends(k));

  // Whether a file at path in stage k is in a shipped image.
  function file(k, path, seen = new Set()) {
    const key = `${k}|${path}`;
    if (seen.has(key)) return 'no';
    seen.add(key);
    let r = ends(k);
    const name = posix.basename(path);
    if (r !== 'yes' && (path.includes('$') || stages[k].runs.some((t) => t.includes(name) || /\bcp\s+(?:-\S+\s+)+\.\/?\s/.test(t)))) r = 'other';
    stages.forEach((s, i) => {
      if (s.parent === k) r = better(r, file(i, path, seen));
      for (const c of s.copies) {
        if (c.from !== k) continue;
        for (const source of c.sources) {
          const from = absolute('/', source);
          if (from.includes('$')) { r = better(r, 'other'); continue; }
          const app = /^(.*)\/\.next\/standalone$/.exec(from);
          if (app && NEXT_READS.test(name) && posix.dirname(path) === (app[1] || '/')) { r = better(r, file(i, posix.join(c.dest, name), seen)); continue; }
          const rel = taken(from, path);
          if (rel !== null) r = better(r, file(i, rel === '' ? (c.into ? posix.join(c.dest, name) : c.dest) : posix.join(c.dest, rel), seen));
        }
      }
    });
    return r;
  }
  return {
    history: (op) => { const s = at.get(op); return s.stage < 0 ? 'no' : history(s.stage); },
    name: (op) => stages[at.get(op).stage]?.name || null,
    file: (op, source, path) => {
      const s = at.get(op);
      if (s.stage < 0) return 'yes';
      const { sources, dest } = copyArgs(op.args);
      const rel = taken(absolute('/', source), `/${path}`);
      const to = absolute(s.dir, dest);
      return file(s.stage, rel ? posix.join(to, rel) : dest.endsWith('/') || dest === '.' || sources.length > 1 ? posix.join(to, posix.basename(path)) : to);
    },
  };
}

// What is left of path below a copied source: '' for the file itself, null when the source does not take it.
function taken(source, path) {
  const rel = under(source, path);
  if (rel !== null || !/[*?[]/.test(source)) return rel;
  const test = globMatcher(source.slice(1));
  const parts = path.slice(1).split('/');
  for (let k = 1; k <= parts.length; k++) if (test(parts.slice(0, k).join('/'))) return parts.slice(k).join('/');
  return null;
}
