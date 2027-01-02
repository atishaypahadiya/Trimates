import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { editsOf, MAX_EDIT_TEXT } from '../inspectors/ready.js';
import type { Finding, ReadyEdit } from '../inspectors/types.js';
import { asData, secretName } from '../tools/paths.js';
import type { CommitFiles } from './commit-files.js';

// The inspectors' own edits, put into a run's checkout with no model asked. A report is written from the code under
// test, so an edit goes only where a fix has business, and only onto the text it was made for.

const OUTPUT = new Set(['dist', 'build', 'out', '.next', '.nuxt', '.svelte-kit', '.output', '.vercel', '.netlify', '.astro', '.turbo', '.cache', 'coverage']);
const GIT = new Set(['.git', '.gitattributes', '.gitmodules']);
const CI = /(?:^|\/)(?:\.github\/(?:workflows|actions)|\.circleci|\.buildkite|\.gitlab-ci\.ya?ml|azure-pipelines[^/]*\.ya?ml|bitbucket-pipelines\.ya?ml|\.travis\.ya?ml|\.drone\.ya?ml|\.woodpecker(?:\.ya?ml)?|jenkinsfile)(?:\/|$)/;

const pathOf = (e: ReadyEdit) => ('create' in e ? e.create : 'remove' in e ? e.remove : e.file);

export const holdsCredentials = (path: string): boolean => path.toLowerCase().split('/').some((p) => secretName(p) || p.startsWith('.env') || p.endsWith('.env'));

function refusedPath(path: string): string | undefined {
  const at = asData(path);
  // The disk folds case, so .GIT is .git.
  const parts = path.toLowerCase().split('/');
  if (path.includes('\\') || parts.some((p) => p === '' || p === '.' || p === '..')) return `${at} is not a path inside the checkout`;
  if (parts.some((p) => GIT.has(p))) return `${at} is git's own, which no fix changes`;
  if (holdsCredentials(path)) return `${at} is named as one that holds credentials`;
  if (parts.includes('node_modules')) return `${at} is in an installed package`;
  if (parts.some((p) => OUTPUT.has(p))) return `${at} is build output, which the next build writes again`;
  if (parts.includes('.claude')) return `${at} is a coding agent's settings`;
  if (CI.test(parts.join('/'))) return `${at} is what CI runs`;
  return undefined;
}

const digestOf = (text: string) => createHash('sha256').update(text).digest('hex');
const startOf = (text: string) => (text.startsWith('\uFEFF') ? 1 : 0);

// The inspectors do not count the first line of a file with a byte order mark alike, so no edit is made on it.
function spanOf(text: string, e: { line: number; column: number; length: number }): { from: number; to: number; start: number; end: number } | undefined {
  let start = startOf(text);
  if (start && e.line === 1) return undefined;
  for (let l = 1; l < e.line; l++) {
    const next = text.indexOf('\n', start);
    if (next < 0) return undefined;
    start = next + 1;
  }
  const lineEnd = (at: number) => (text.indexOf('\n', at) < 0 ? text.length : text.indexOf('\n', at));
  const from = start + e.column - 1;
  const to = from + e.length;
  return from > lineEnd(start) || to > text.length ? undefined : { from, to, start, end: lineEnd(to) };
}

function placesOf(text: string, lines: string): number[] {
  const out: number[] = [];
  for (let at = startOf(text); ; ) {
    const end = at + lines.length;
    if (text.startsWith(lines, at) && (end === text.length || text[end] === '\n')) out.push(at);
    const next = text.indexOf('\n', at);
    if (next < 0) return out;
    at = next + 1;
  }
}

// The edit's own text with what stands before it in its lines, or with what stands after it.
const aroundOf = (lines: string, e: { column: number; length: number }) => ({ head: lines.slice(0, e.column - 1 + e.length), tail: lines.slice(e.column - 1) });
const onlyOnce = (text: string, lines: string, e: { column: number; length: number }) => Object.fromEntries((['head', 'tail'] as const).filter((side) => endsOf(text, aroundOf(lines, e)[side], side).length === 1).map((side) => [side, true as const]));
// Where a line starts with it or ends with it.
function endsOf(text: string, part: string, side: 'head' | 'tail'): number[] {
  const out: number[] = [];
  if (!part.trim()) return out;
  for (let at = text.indexOf(part, startOf(text)); at >= 0; at = text.indexOf(part, at + 1)) {
    const end = at + part.length;
    if (side === 'head' ? at === startOf(text) || text[at - 1] === '\n' : end === text.length || text[end] === '\n') out.push(at);
  }
  return out;
}

// Each finding with what its edits stand on, read from the commit the inspector read and never from a folder that can
// have changed since. rel is the inspected folder in the repository. One whose place is not in the commit loses its edits, and an
// offer with them.
export function readBeside(findings: Finding[], files: Pick<CommitFiles, 'read'>, rel: string): Finding[] {
  const inRepo = (path: string) => (rel ? `${rel}/${path}` : path);
  const beside = (e: ReadyEdit): ReadyEdit | undefined => {
    if (refusedPath(pathOf(e))) return undefined;
    if ('create' in e) return e;
    const text = files.read(inRepo(pathOf(e)));
    if (text === undefined) return undefined;
    const digest = digestOf(text);
    if ('remove' in e) return { ...e, was: { digest } };
    const at = spanOf(text, e);
    if (!at || at.end - at.start > MAX_EDIT_TEXT) return undefined;
    const lines = text.slice(at.start, at.end);
    // A blank line has nothing to be known by once it has moved, and the end of a file is the end wherever it is.
    return { ...e, was: { digest, lines, ...(!e.length && !lines && at.from === text.length && text.endsWith('\n') ? { end: true as const } : {}), ...(lines.trim() && placesOf(text, lines).length === 1 ? { once: true as const } : {}), ...onlyOnce(text, lines, e) } };
  };
  return findings.map(({ ready, offer, ...f }) => {
    const [edits, offered] = [ready, offer?.edits].map((list) => editsOf(list?.map(beside)));
    return { ...f, ...(edits ? { ready: edits } : {}), ...(offer && offered ? { offer: { ...offer, edits: offered } } : {}) };
  });
}

type Refused = { refused: string };

// Where a path is on the disk, with no link on the way and under the very name it was given.
export function placed(root: string, path: string): { at: string; there: boolean } | Refused {
  const parts = path.split('/');
  let at = root;
  for (const [i, part] of parts.entries()) {
    const next = join(at, part);
    const stat = lstatSync(next, { throwIfNoEntry: false });
    if (!stat) return { at: join(at, ...parts.slice(i)), there: false };
    if (stat.isSymbolicLink()) return { refused: `${asData(path)} goes through a symbolic link` };
    if (i < parts.length - 1 && !stat.isDirectory()) return { refused: `${asData(path)} is in what is not a folder` };
    // A file with other names is changed under each of them, wherever they are.
    if (i === parts.length - 1 && (!stat.isFile() || stat.nlink !== 1)) return { refused: `${asData(path)} is not a plain file of its own` };
    if (realpathSync.native(next) !== next) return { refused: `${asData(path)} has another name on this disk` };
    at = next;
  }
  return { at, there: true };
}

// The place an edit was made for in the text as it is now, or undefined when that cannot be told.
export function placeNow(text: string, e: Extract<ReadyEdit, { file: string }>): { from: number; to: number } | undefined {
  if (digestOf(text) === e.was!.digest) return spanOf(text, e);
  // Of two like lines, the one left may be the other one.
  const { lines = '', once } = e.was!;
  const [at, ...more] = once ? placesOf(text, lines) : [];
  return at === undefined || more.length || e.column - 1 + e.length > lines.length ? undefined : { from: at + e.column - 1, to: at + e.column - 1 + e.length };
}

// Only in the run's own checkout, where what changed since is another fix of this run: it may have added to the end of the
// file, or changed another place of the same line.
function besideAnother(text: string, e: Extract<ReadyEdit, { file: string }>): { from: number; to: number } | undefined {
  if (e.was!.end && text.endsWith('\n')) return { from: text.length, to: text.length };
  const around = aroundOf(e.was!.lines ?? '', e);
  for (const side of ['head', 'tail'] as const) {
    const [at, ...more] = e.was![side] ? endsOf(text, around[side], side) : [];
    const from = at === undefined || more.length ? undefined : side === 'head' ? at + e.column - 1 : at;
    if (from !== undefined) return { from, to: from + e.length };
  }
  return undefined;
}

type Span = { from: number; to: number; replace: string };
const inOrder = (spans: Span[]) => spans.sort((a, b) => a.from - b.from || a.to - b.to);
const meet = (spans: Span[]) => spans.some((s, i) => i > 0 && (s.from < spans[i - 1]!.to || (s.from === spans[i - 1]!.from && s.to === s.from)));
const withSpans = (text: string, spans: Span[]) => spans.reduceRight((t, s) => t.slice(0, s.from) + s.replace + t.slice(s.to), text);

// What is already in the checkout of this run, and how a file was before it.
export type Before = { read: (path: string) => string | undefined; edits: ReadyEdit[] };

// The places of edits in a file that other edits of this run have changed, worked out from how it was before them. Only
// where those edits alone make the file what it is now, and none of them meets one of these.
function afterOthers(text: string, path: string, list: Extract<ReadyEdit, { file: string }>[], before: Before): Span[] | undefined {
  const was = before.read(path);
  if (was === undefined) return undefined;
  const spansOf = (edits: Extract<ReadyEdit, { file: string }>[]) => {
    const at = edits.map((e) => ({ now: placeNow(was, e), replace: e.replace }));
    return at.every((s) => s.now) ? inOrder(at.map((s) => ({ ...s.now!, replace: s.replace }))) : undefined;
  };
  const others = spansOf([...new Map(before.edits.flatMap((e) => ('file' in e && e.file === path ? [[JSON.stringify(e), e] as const] : []))).values()]);
  const own = spansOf(list);
  if (!others || !own || meet(others) || withSpans(was, others) !== text || meet(inOrder([...others, ...own]))) return undefined;
  const moved = (at: number) => at + others.filter((s) => s.to <= at).reduce((n, s) => n + s.replace.length - (s.to - s.from), 0);
  return own.map((s) => ({ from: moved(s.from), to: moved(s.from) + s.to - s.from, replace: s.replace }));
}

// Every edit of one finding in folder, which is in the run's checkout, or none and why. Everything is checked before
// anything is written.
export function applyReady(folder: string, edits: ReadyEdit[], earlier?: Before): { files: string[] } | Refused {
  const root = realpathSync.native(folder);
  const checked = editsOf(edits);
  if (!checked) return { refused: 'its edits are not ones Trimates can read, or are more than it takes' };
  const byPath = new Map<string, ReadyEdit[]>();
  for (const e of new Map(checked.map((x) => [JSON.stringify(x), x])).values()) byPath.set(pathOf(e), [...(byPath.get(pathOf(e)) ?? []), e]);
  const writes: { path: string; at: string; before?: Buffer; after?: string }[] = [];
  for (const [path, list] of byPath) {
    const shown = asData(path);
    const no = refusedPath(path);
    if (no) return { refused: no };
    const place = placed(root, path);
    if ('refused' in place) return place;
    const { at } = place;
    const first = list[0]!;
    if (list.length > 1 && list.some((e) => !('file' in e))) return { refused: `${shown} is to be changed in two ways at once` };
    if ('create' in first) {
      if (place.there) return { refused: `${shown} is there already, so it cannot be created` };
      writes.push({ path, at, after: first.content });
      continue;
    }
    if (!place.there) return { refused: `${shown} is not there any more` };
    const before = readFileSync(at);
    const text = before.toString('utf8');
    if (!Buffer.from(text).equals(before)) return { refused: `${shown} is not text Trimates can write back unchanged` };
    if (!list.every((e) => 'was' in e && e.was)) return { refused: `what stood in ${shown} when it was read is not known` };
    if ('remove' in first) {
      if (digestOf(text) !== first.was!.digest) return { refused: `${shown} has changed since it was read, so it is not removed` };
      writes.push({ path, at, before });
      continue;
    }
    const changes = list as Extract<ReadyEdit, { file: string }>[];
    const found = changes.map((e) => ({ now: placeNow(text, e) ?? besideAnother(text, e), replace: e.replace }));
    const spans = found.every((s) => s.now) ? found.map((s) => ({ ...s.now!, replace: s.replace })) : earlier && afterOthers(text, path, changes, earlier);
    if (!spans) return { refused: `${shown} has changed since it was read, and the place to edit cannot be told any more` };
    inOrder(spans);
    if (meet(spans)) return { refused: `two edits of ${shown} meet in one place` };
    writes.push({ path, at, before, after: withSpans(text, spans) });
  }
  const undo: (() => void)[] = [];
  try {
    for (const w of writes) {
      if (w.before) {
        const { mode } = lstatSync(w.at);
        undo.push(() => writeFileSync(w.at, w.before!, { mode }));
        if (w.after === undefined) rmSync(w.at);
        else writeFileSync(w.at, w.after);
        continue;
      }
      const made = mkdirSync(dirname(w.at), { recursive: true });
      if (made) undo.push(() => rmSync(made, { recursive: true, force: true }));
      writeFileSync(w.at, w.after!, { flag: 'wx' });
      undo.push(() => rmSync(w.at, { force: true }));
    }
  } catch (error) {
    for (const back of undo.reverse()) back();
    return { refused: `it could not be written: ${(error as NodeJS.ErrnoException).code ?? 'error'}` };
  }
  return { files: writes.map((w) => w.path) };
}
