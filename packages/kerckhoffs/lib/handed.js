// What the code says of its routes, written down by one run and read by the
// next: a run that only sends requests would otherwise follow the whole
// project again, in a copy that has little memory beside the app. Only names,
// places and reasons, never a value the code holds.

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { jsFiles } from './routes.js';

export const SCHEMA = 'kerckhoffs-handed/1';
export const MOST = 16 * 2 ** 20;

// Each way a request may be meant (lib/app/send.js), asked as nobody and as somebody signed in.
const MEANT = ['id', 'account', 'json', 'read', 'post'];
const AS = [false, true];

const digest = (root, file) => { try { return createHash('sha256').update(readFileSync(join(root, file))).digest('hex'); } catch { return null; } };

export function written(root, facts, version) {
  const { routes, wide, unread, gaps, anchor, inFront, large, reading } = facts;
  const text = JSON.stringify({
    schema: SCHEMA, version,
    files: Object.fromEntries(jsFiles(root).map((f) => [f, digest(root, f)])),
    routes: routes.map(({ may, answersAt, ...r }) => ({ ...r, ...(answersAt ? { answersAt: [...answersAt] } : {}), ...(may ? { held: Object.fromEntries(MEANT.map((what) => [what, AS.map((as) => may(what, as))])) } : {}) })),
    wide: wide(), unread: unread.map(({ method, path, file, line, why }) => ({ method, path, file, line, why })), gaps, anchor, inFront: inFront(), large, reading,
  });
  return Buffer.byteLength(text) > MOST ? null : text;
}

// { facts }, or { why } where it is not of this code and this version: then the code is followed as without it.
export function taken(root, text, version) {
  let h;
  try { h = JSON.parse(text); } catch { return { why: 'it is not JSON' }; }
  if (h?.schema !== SCHEMA || h.version !== version) return { why: 'another version of Kerckhoffs wrote it' };
  if (![h.routes, h.wide, h.unread, h.gaps, h.large].every(Array.isArray) || !h.files || !h.inFront || !h.reading?.left) return { why: 'it is not whole' };
  const other = Object.entries(h.files).find(([f, was]) => digest(root, f) !== was);
  if (other) return { why: `${other[0]} is not as it was when it was written` };
  return { facts: {
    routes: h.routes.map(({ held, answersAt, ...r }) => ({ ...r, ...(answersAt ? { answersAt: new Set(answersAt) } : {}), ...(held ? { may: (what, as = false) => {
      if (!Object.hasOwn(held, what)) throw new Error(`nothing was handed over of a request meant as ${what}`);
      return held[what][as ? 1 : 0];
    } } : {}) })),
    wide: () => h.wide, unread: h.unread, gaps: h.gaps, anchor: h.anchor, inFront: () => h.inFront, large: h.large, reading: h.reading,
  } };
}
