// What a scan covers: the subject's directory, less what its owner excludes
// in kerckhoffs.config.json at the scan root (schema/config.schema.json):
//
//   { "exclude": ["fixtures/", "dist/", "docs/example.env"] }
//
// It may also hold what the owner says of a route or a middleware
// (lib/word.js).
//
// Each entry is a path relative to the scan root, with / separators: a
// directory (a trailing / is optional) excludes everything under it, a file
// excludes that file. No globs, no "..", nothing absolute. The config is read
// at the scan root only, never above or below it.
//
// Exclusion is the owner's statement that a path is not part of the app
// (test fixtures with planted defects, generated reports). It is never
// silent: every report names the config and each excluded path in its run
// data, and an entry that matches nothing is a note. A config that cannot be
// read or does not match the schema refuses the scan: what is in scope would
// be unknown.
//
// Every walker reads the active scope through excluded(), so a scan sets it
// once (enter) and clears it when done (leave).

import { readFileSync, existsSync } from 'node:fs';
import { open } from './gitobjects.js';
import { join, relative, sep, isAbsolute } from 'node:path';
import { validate } from '../core/schema.js';
import { decode, describe } from './isolate.js';

export const CONFIG = 'kerckhoffs.config.json';
const NO_WORD = { publicRoutes: [], adminChecks: [] };
const schema = JSON.parse(readFileSync(new URL('../schema/config.schema.json', import.meta.url), 'utf8'));

// The scan root's config: { exclude: [...], notes: [] }, or { error } when
// it cannot be read or does not match the schema. No config: nothing
// excluded.
export function readScope(root) {
  const at = join(root, CONFIG);
  if (!existsSync(at)) return { config: null, exclude: [], advisories: [], since: null, word: NO_WORD, notes: [] };
  let cfg;
  try { cfg = JSON.parse(decode(readFileSync(at))); } catch (e) { return { error: `${CONFIG} is not valid JSON (${describe(e)})` }; }
  const errors = validate(schema, cfg);
  if (errors.length) return { error: `${CONFIG} does not match schema/config.schema.json: ${errors.join('; ')}` };
  const exclude = [...new Set((cfg.exclude ?? []).map((p) => p.replace(/\/$/, '')))];
  const notes = exclude.filter((p) => !existsSync(join(root, p))).map((p) => `${CONFIG}: exclude entry ${p} matches nothing`);
  const since = cfg.history?.since === undefined ? null : sinceOf(root, cfg.history.since);
  if (since?.error) return { error: since.error };
  return { config: CONFIG, exclude, advisories: cfg.advisories ?? [], since, word: { publicRoutes: cfg.publicRoutes ?? [], adminChecks: cfg.adminChecks ?? [] }, notes };
}

// history.since as { commit } (a full id) or { time } (seconds), or { error }:
// a commit that is not in .git, or names more than one object, refuses the
// scan, since what would be read is unknown.
function sinceOf(root, value) {
  const named = `${CONFIG}: history.since is ${value}`;
  if (!/^[0-9a-f]{7,40}$/.test(value)) {
    const ms = Date.parse(/T/.test(value) ? value : `${value}T00:00:00Z`);
    if (Number.isNaN(ms) || new Date(ms).toISOString().slice(0, 10) !== value.slice(0, 10) && !/T/.test(value)) return { error: `${named}, which is not a date` };
    return { time: Math.floor(ms / 1000), label: value };
  }
  const repo = open(root);
  if (repo.reason) return { error: `${named}, a commit, but the history cannot be read (${repo.reason})` };
  try {
    const ids = repo.resolve(value);
    if (ids.length > 1) return { error: `${named}, which starts ${ids.length} object ids; give more of it` };
    const o = ids.length ? repo.read(ids[0]) : null;
    if (!o) return { error: `${named}, which is no commit in .git` };
    if (o.type !== 'commit') return { error: `${named}, which is a ${o.type}, not a commit` };
    return { commit: ids[0], label: value };
  } finally { repo.close(); }
}

let active = null;
export const enter = (root, exclude, word = NO_WORD, asked = new Map()) => { active = { root, exclude, word, asked }; };
export const leave = () => { active = null; };
// Takes up a scan that was left, with all that was read for it.
export const resume = (scan) => { active = scan; };
// The running scan, as an object to key per-scan caches on (null outside
// a scan): a cache keyed on it never outlives the scan that filled it.
export const currentScan = () => active;

// Whether an absolute path is excluded from the active scan.
export function excluded(abs) {
  if (!active || !active.exclude.length) return false;
  const rel = relative(active.root, abs);
  if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) return false;
  const p = rel.split(sep).join('/');
  return active.exclude.some((x) => p === x || p.startsWith(`${x}/`));
}
