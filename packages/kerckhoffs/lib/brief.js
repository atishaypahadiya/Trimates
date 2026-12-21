// kerckhoffs.brief.json: who may reach each table (schema/brief.schema.json).
// The brief for a Supabase project is the nearest one in the project's base
// directory or a directory above it, within the scan root.

import { readFileSync, existsSync } from 'node:fs';
import { join, posix } from 'node:path';
import { validate } from '../core/schema.js';
import { within } from './env.js';
import { describe } from './isolate.js';

export const BRIEF = 'kerckhoffs.brief.json';
const schema = JSON.parse(readFileSync(new URL('../schema/brief.schema.json', import.meta.url), 'utf8'));

// { brief, file } or { brief: null, file: null }; gaps for a brief that is
// there but cannot be read or does not match the schema (a reading failure:
// the checks cannot judge against a brief they could not read).
export function briefFor(root, base) {
  const gaps = [];
  for (let dir = base; ; dir = posix.dirname(dir)) {
    const d = dir === '.' ? '' : dir;
    const file = d ? `${d}/${BRIEF}` : BRIEF;
    if (existsSync(join(root, file))) {
      if (!within(root, join(root, file))) {
        const why = within(root, join(root, file), 'dir') ? 'a directory, not a file' : 'a symlink on the way';
        return { brief: null, file, gaps: [`${file}: not read, ${why}`] };
      }
      let brief;
      try { brief = JSON.parse(readFileSync(join(root, file), 'utf8')); } catch (e) { return { brief: null, file, gaps: [`${file}: not valid JSON (${describe(e)})`] }; }
      const errors = validate(schema, brief);
      if (errors.length) return { brief: null, file, gaps: [`${file}: does not match schema/brief.schema.json: ${errors.slice(0, 3).join('; ')}`] };
      const longNames = (brief.supabase?.protectedColumns ?? []).filter((c) => Buffer.byteLength(c, 'utf8') > 63);
      if (longNames.length) return { brief: null, file, gaps: [`${file}: supabase.protectedColumns names a column over Postgres's 63 bytes (${longNames.map((c) => JSON.stringify(c)).join(', ')})`] };
      const writeFlags = flaggedWrites(brief);
      if (writeFlags.length) return { brief: null, file, gaps: [`${file}: publicWhen makes rows or documents public to read, never to write, so it cannot be in a write half (${writeFlags.join(', ')})`] };
      return { brief, file, gaps };
    }
    if (d === '') return { brief: null, file: null, gaps };
  }
}

// Read and write declared separately: { read, write, note? }, each half an
// access a whole entry takes. An entry declared whole stays as written.
export const isSplit = (entry) => !!entry && 'read' in entry && 'write' in entry;

// The entry a check judges one command against: a split entry's read half
// for a read, its write half for a write; any other entry as written, so a
// brief without split entries is judged exactly as before.
// publicWhen (a row or document public to read when a column or field
// holds a value) is for reads: a write is judged without it, and readFlag
// keeps it so that a write rule that lets the flag through is open.
export function halfFor(entry, read) {
  const e = isSplit(entry) ? (read ? entry.read : entry.write) : entry;
  return !read && e?.publicWhen ? withoutFlag(e) : e;
}
const withoutFlag = ({ publicWhen, ...rest }) => ({ ...rest, readFlag: publicWhen });

// Entries whose write half names publicWhen, by key.
function flaggedWrites(brief) {
  const out = [];
  for (const section of ['tables', 'firestore', 'storage', 'database']) for (const [k, e] of Object.entries(brief[section] ?? {})) if (isSplit(e) && e.write.publicWhen) out.push(k);
  return out;
}

// Each half of any entry, as the access it is: public-read is read public,
// write server; signed-in-read is read signed-in, write server; any other
// whole entry is the same for both.
export function halves(entry) {
  if (!entry) return null;
  if (isSplit(entry)) return { read: entry.read, write: halfFor(entry, false) };
  if (entry.access === 'public-read') return { read: { access: 'public', reason: entry.reason }, write: { access: 'server' } };
  if (entry.access === 'signed-in-read') return { read: { access: 'signed-in', reason: entry.reason }, write: { access: 'server' } };
  return { read: entry, write: halfFor(entry, false) };
}

// A value a flag column or field does not hold, for a row or document that
// is not public: the other boolean, another number, another string.
export const notFlag = (v) => (typeof v === 'boolean' ? !v : typeof v === 'number' ? v + 1 : `${v}-kerckhoffs-other`);

// The brief's access for an entry as a short label: owner, public-read, or
// read public, write owner.
export const accessLabel = (entry) => (isSplit(entry) ? `read ${entry.read.access}, write ${entry.write.access}` : entry.access);

// For a finding's extension: { read, write } when declared separately.
export const declaredHalves = (entry) => (isSplit(entry) ? { declared: { read: entry.read.access, write: entry.write.access } } : {});

// The owner column of a table declared owner by a column, whole or in
// either half (the write half first), or null: what a child table's via
// ties to.
export const ownerColumnOf = (entry) => [entry, entry?.write, entry?.read].find((e) => e?.access === 'owner' && e.owner)?.owner ?? null;

// The access a finding reports for the methods or commands it covers: the
// entry's own, or, when reads and writes are declared separately, the
// write half when any of them is a write, else the read half.
export const accessFor = (entry, anyWrite) => (!entry ? 'undeclared' : isSplit(entry) ? (anyWrite ? entry.write : entry.read).access : entry.access);
