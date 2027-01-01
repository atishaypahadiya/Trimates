import type { Shape } from './report.js';
import type { ReadyEdit, Was } from './types.js';

// The edits an inspector's report gives for a finding, checked field by field. Where they may go, and whether the text
// is still what it was, is run/ready.ts's to say as it applies them.
// A design fix can stand in every file of an app: inspector/app.js gives no more than this for one finding.
export const MAX_EDITS = 400;
export const MAX_EDIT_TEXT = 20_000;
const MAX_ALL_TEXT = 200_000;
const MAX_PLACE = 1_000_000;

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
export const only = (o: Record<string, unknown>, keys: readonly string[]) => Object.keys(o).every((k) => keys.includes(k));
const int = (v: unknown, least: number, most = MAX_PLACE): v is number => Number.isInteger(v) && (v as number) >= least && (v as number) <= most;
const text = (v: unknown): v is string => typeof v === 'string' && v.length <= MAX_EDIT_TEXT;
export const isPath = (v: unknown): v is string => typeof v === 'string' && /^[^\p{C}\p{Zl}\p{Zp}]{1,500}$/u.test(v);

function wasOf(v: unknown, lines: boolean): Was | undefined {
  const w = obj(v);
  if (!only(w, lines ? ['digest', 'lines', 'once', 'end', 'head', 'tail'] : ['digest']) || typeof w.digest !== 'string' || !/^[0-9a-f]{64}$/.test(w.digest)) return undefined;
  if (!lines) return { digest: w.digest };
  const marks = (['once', 'end', 'head', 'tail'] as const).filter((k) => w[k] !== undefined);
  return text(w.lines) && marks.every((k) => w[k] === true) ? { digest: w.digest, lines: w.lines, ...Object.fromEntries(marks.map((k) => [k, true as const])) } : undefined;
}

// A field that is not known makes an edit one Trimates does not understand, so it is not taken.
function editOf(v: unknown): ReadyEdit | undefined {
  const e = obj(v);
  const was = e.was === undefined ? undefined : wasOf(e.was, 'file' in e);
  if (e.was !== undefined && !was) return undefined;
  if (only(e, ['create', 'content'])) return isPath(e.create) && text(e.content) ? { create: e.create, content: e.content } : undefined;
  if (only(e, ['remove', 'was'])) return isPath(e.remove) ? { remove: e.remove, ...(was ? { was } : {}) } : undefined;
  if (!only(e, ['file', 'line', 'column', 'length', 'replace', 'was'])) return undefined;
  return isPath(e.file) && int(e.line, 1) && int(e.column, 1) && int(e.length, 0, MAX_EDIT_TEXT) && text(e.replace) ? { file: e.file, line: e.line, column: e.column, length: e.length, replace: e.replace, ...(was ? { was } : {}) } : undefined;
}

// All the words an edit holds, for whoever must see that none is a secret.
export const textsOf = (edits: ReadyEdit[]): string[] => edits.flatMap((e) => ('create' in e ? [e.create, e.content] : 'remove' in e ? [e.remove] : [e.file, e.replace, e.was?.lines ?? '']));

export function editsOf(v: unknown): ReadyEdit[] | undefined {
  if (!Array.isArray(v) || !v.length || v.length > MAX_EDITS) return undefined;
  const edits = v.map(editOf);
  if (!edits.every((e) => e !== undefined)) return undefined;
  return textsOf(edits).reduce((n, t) => n + t.length, 0) <= MAX_ALL_TEXT ? edits : undefined;
}

export const takeReady = (tool: string): Shape => (written, f) => {
  const fix = obj(obj(written[tool]).fix);
  const ready = fix.kind === 'auto' ? editsOf(fix.edits) : undefined;
  // What stood there is Trimates' own to read, from the commit, and never the report's to say.
  return ready && !ready.some((e) => 'was' in e) ? { ...f, ready } : f;
};
