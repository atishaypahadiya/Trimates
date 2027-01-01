// What a check that was seen to refuse turns on, and where it lets a request on: the two places
// that settle whether it holds. Said, never judged.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { decode } from './isolate.js';
import { parseText } from './parse.js';
import { bare, children } from './flow.js';

const isFn = (n) => /^(?:Arrow)?Function|^(?:Object|Class)Method$/.test(n.type);
// A key written out in the code would stand in the condition that compares with it.
const MAY_BE_KEY = /(['"`])(?=[^'"`]{12,}\1|[^'"`]*\d[^'"`]*\1)[^'"`]+\1/;

const programs = new Map();
function read(root, file) {
  const key = join(root, file);
  if (!programs.has(key)) { let p = null; try { const text = decode(readFileSync(key)); p = { text, program: parseText(file, text) }; } catch {} programs.set(key, p); }
  return programs.get(key);
}
export const forgetRead = () => programs.clear();

export function letsThrough(root, file, line) {
  const it = read(root, file);
  if (!it) return null;
  let way = null;
  const find = (n, up) => {
    if (!n.loc || n.loc.start.line > line || n.loc.end.line < line) { if (n.loc) return; }
    if (/^(?:ReturnStatement|ThrowStatement|CallExpression|AwaitExpression)$/.test(n.type) && n.loc.start.line === line) { way ??= [...up, n]; return; }
    for (const c of children(n)) find(c, [...up, n]);
  };
  find(it.program, []);
  if (!way) return null;
  const k = way.findLastIndex(isFn);
  if (k < 0) return null;
  const fn = way[k];
  const ifs = way.slice(k + 1).flatMap((n, j, all) => (n.type === 'IfStatement' && all[j + 1] === n.consequent ? [n] : []));
  const test = ifs.at(-1)?.test;
  const cond = test && it.text.slice(test.start, test.end).replace(/\s+/g, ' ');
  const next = bare(fn.params.at(-1));
  const on = [];
  if (next?.type === 'Identifier' && fn.params.length > 1) {
    const look = (n) => { if (n !== fn && isFn(n) && n.params.some((p) => bare(p)?.name === next.name)) return; if (n.type === 'CallExpression' && bare(n.callee)?.name === next.name && !n.arguments.length) on.push(n.loc.start.line); for (const c of children(n)) look(c); };
    look(fn);
  }
  return { cond: cond && cond.length <= 120 && !cond.includes('`') && !MAY_BE_KEY.test(cond) ? cond : null, on: [...new Set(on)].sort((a, b) => a - b) };
}
