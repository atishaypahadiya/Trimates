// One file's failure is that file's, not the scan's (fixtures/CATALOGUE.md,
// ground rule 8). Every check reads file by file; an error while reading or
// judging one file marks that file unread, which makes the report partial
// with the file and the error named, and the check goes on to the next file.
// A file's encoding is not such an error: text that is not UTF-8 is still
// decoded and scanned (decode). A binary file is unread when a check exists
// to read its kind, and skipped with a note otherwise (stopped).
//
// An error's message can quote what it failed on (JSON.parse quotes the
// text around the fault, fs errors give absolute paths), and a report must
// never carry a value or the owner's home directory. So a message is never
// copied, with one exception: a Plain error, whose message Kerckhoffs wrote
// and which never quotes the file. Any other error is described from an
// allowlist: its code or name, the position, line and column numbers in its
// message, and where in Kerckhoffs's own code it was thrown.

import { fileURLToPath } from 'node:url';

// An error whose message is Kerckhoffs's own text, safe to report: fixed
// words and names it knows, never content read from a file.
export class Plain extends Error {}
// Memory ran out (lib/room.js): of a whole check, and never of one file.
export class NoRoom extends Plain {}

const HOME = fileURLToPath(new URL('..', import.meta.url));

// Where in Kerckhoffs's code an error was thrown, as a path relative to the
// package, or null.
function thrownIn(e) {
  for (const line of String(e?.stack ?? '').split('\n').slice(1)) {
    const m = line.match(/(?:file:\/\/)?(\/[^():]+):(\d+):\d+\)?$/);
    if (m && m[1].startsWith(HOME) && !m[1].includes('/node_modules/')) return `${m[1].slice(HOME.length)}:${m[2]}`;
  }
  return null;
}

// A short, value-free description of an error.
export function describe(e) {
  if (e instanceof Plain) return e.message;
  const kind = /^[A-Z][A-Z0-9_]*$/.test(e?.code ?? '') ? e.code : /^[A-Za-z]+$/.test(e?.name ?? '') ? e.name : 'Error';
  const msg = String(e?.message ?? '');
  const at = ['position', 'line', 'column'].flatMap((k) => {
    const n = msg.match(new RegExp(`\\b${k}\\s+(\\d+)`))?.[1];
    return n ? [`${k} ${n}`] : [];
  });
  const where = thrownIn(e);
  return [kind, at.length ? `at ${at.join(', ')}` : null, where ? `thrown in ${where}` : null].filter(Boolean).join(', ');
}

// The gap for a file an error stopped.
export const unread = (file, e) => `${file}: not read, an error stopped it (${describe(e)})`;

// A file that is not text. `targeted` says the reader asked for this file
// in particular (decode's second argument).
export class Binary extends Plain {
  constructor(message, targeted = false) { super(message); this.targeted = targeted; }
}

// The kinds of file a check exists to read, as far as a name tells: .env
// files, package.json and the lockfiles. Migrations and Firebase rules have
// no fixed name; their readers say so through decode.
const TARGETED = /^(?:\.env(?:\.[A-Za-z0-9_-]+)*|package\.json|package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lock)$/;

// Binary files skipped since the last takeSkipped, as notes. One scan runs
// at a time (lib/scope.js), and many checks meet the same file: a set, so
// each is said once.
const skipped = new Set();
export const takeSkipped = () => { const out = [...skipped].sort(); skipped.clear(); return out; };

// Records what stopped a file. "Complete" means every file a check depends
// on in particular was read, so a binary file of a targeted kind is a gap
// like any other unread file. A binary file a check only met while sweeping
// the tree (source, markup, documents) holds nothing for it: a note.
export function stopped(gaps, file, e) {
  if (!(e instanceof Binary)) gaps.push(unread(file, e));
  else if (e.targeted || TARGETED.test(file.split('/').pop())) gaps.push(`${file}: not read, ${e.message}`);
  else skipped.add(`${file}: skipped, ${e.message}`);
}

// Runs fn for one file; on an error, records the file as skipped or unread
// and returns fallback.
export function perFile(gaps, file, fn, fallback = undefined) {
  try { return fn(); } catch (e) { if (e instanceof NoRoom) throw e; stopped(gaps, file, e); return fallback; }
}

// A file's text, whatever its encoding; throws Binary for a file that is
// not text. `targeted` is true when the caller reads this file because a
// check exists for its kind (a migration, a rules file, an .env file, a
// manifest), not because a sweep of the tree met it. The rules look at the whole file, never a sample of it, and
// lean towards reading: whatever runs or loads the file reads it as UTF-8,
// so text that UTF-8 can show must not be hidden by a guess. In order:
//   - UTF-16 with a byte order mark, when at least nine pairs in ten have
//     the NUL byte of an ASCII character where that order puts it: decoded
//     as UTF-16, exactly.
//   - valid UTF-8: decoded as it is; a byte order mark is dropped. The one
//     exception is UTF-16 that is all ASCII, which is valid UTF-8 byte for
//     byte: every pair, with no exception, is a NUL and a character.
//   - UTF-16 without a byte order mark, by the same nine in ten.
//   - more than one byte in twenty a control character (NUL, or another
//     that text does not hold): Binary. Compressed or compiled data has
//     about one in ten.
//   - otherwise (Latin-1 or another 8-bit encoding, stray bytes, a stray
//     NUL): decoded as UTF-8 with U+FFFD for each byte sequence that is
//     not. The syntax every check reads is ASCII and is the same bytes in
//     those encodings, so code, keys, lines and columns are right; only the
//     non-ASCII letters are lost, and no encoding is guessed.
// What is left open, by design: up to a tenth of a file read as UTF-16 can
// be bytes in another encoding, and a file that is mostly control bytes is
// skipped whatever text sits among them. The first was unread before this
// rule, the second is named in the report.
const strict = new TextDecoder('utf-8', { fatal: true });
const lenient = new TextDecoder('utf-8');
const utf16le = new TextDecoder('utf-16le');

// How many pairs have a NUL first, and how many second.
function nulPairs(buf) {
  const pairs = buf.length >> 1;
  let first = 0;
  let second = 0;
  for (let i = 0; i < pairs; i++) { if (buf[2 * i] === 0) first++; if (buf[2 * i + 1] === 0) second++; }
  return { pairs, first, second };
}

// The text of buf as UTF-16 in the given order, or null when it does not
// read as text: NUL or unpaired code units (UTF-32, binary data).
function utf16(buf, bigEndian) {
  const even = buf.subarray(0, buf.length - (buf.length % 2));
  const text = utf16le.decode(bigEndian ? Buffer.from(even).swap16() : even);
  return text.includes('\0') || text.includes('�') ? null : text;
}

// buf as mostly-ASCII UTF-16, or null. `order` is 'le' or 'be' when a byte
// order mark gave it. With `all`, every pair must fit.
function asUtf16(buf, order = null, all = false) {
  const { pairs, first, second } = nulPairs(buf);
  if (pairs < 1 || (all && buf.length % 2)) return null;
  const fits = (high, low) => (all ? high === pairs && low === 0 : high * 10 >= pairs * 9 && low * 10 <= pairs);
  if (order !== 'be' && fits(second, first)) return utf16(buf, false);
  if (order !== 'le' && fits(first, second)) return utf16(buf, true);
  return null;
}

// Whether more than one byte in twenty is a control character text does
// not hold (not tab, line feed, vertical tab, form feed, return or escape).
function binary(buf) {
  let n = 0;
  for (const b of buf) if (b < 0x09 || (b > 0x0d && b < 0x20 && b !== 0x1b) || b === 0x7f) n++;
  return n * 20 > buf.length;
}

export function decode(buf, targeted = false) {
  let text = null;
  if (buf[0] === 0xff && buf[1] === 0xfe) text = asUtf16(buf.subarray(2), 'le');
  else if (buf[0] === 0xfe && buf[1] === 0xff) text = asUtf16(buf.subarray(2), 'be');
  if (text !== null) return text;
  try { text = strict.decode(buf); } catch { /* not UTF-8 */ }
  if (text !== null) return asUtf16(buf, null, true) ?? text;
  text = asUtf16(buf);
  if (text !== null) return text;
  if (binary(buf)) throw new Binary('a binary file (not UTF-8, and more than one byte in twenty is a control character)', targeted);
  return lenient.decode(buf);
}
