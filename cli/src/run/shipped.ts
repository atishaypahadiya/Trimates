import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type Load, type LoadKind, MAX_LOADS, MAX_USES, type Use, USE_KINDS } from './page-loads.js';

// What the app ships from other origins, as the VM's reader (vmrun/guest/addresses.mjs) said it, read as data
// from a machine that ran someone's code. The list keeps the VM's order, which the control numbers loads by, so
// a list with any entry Trimates cannot read is not used at all rather than shortened.
export type Shipped = { loads: Load[]; uses: Use[]; from: 'build' | 'source' | 'none'; unread: string[] };
// A file's place, as the reader names it: a plain relative path, never one that leaves what was read.
const USE_FILE = /^(?!.*(?:^|\/)\.\.(?:\/|$))[\w@.+-][\w@./+-]{0,299}$/;

const KINDS = new Set<Load['kind']>(['script', 'style', 'worker', 'frame', 'connect', 'img', 'font', 'any'] satisfies (LoadKind | 'any')[]);
// An origin alone: a path is only ever its digests, so one sent as text is not read at all.
const OUTSIDE = /^(?:https?|wss?):\/\/[A-Za-z0-9.-]+(?::\d{1,5})?\/$/;
const PATH = (x: unknown): x is string[] => Array.isArray(x) && x.length > 0 && x.length <= 31 && x.every((d) => typeof d === 'string' && /^[0-9a-f]{16}$/.test(d));
// The reader's own reasons, in its words; anything else is put in Trimates' words.
const REASON = /^(?:more than \d{1,6} (?:files|MB in all|addresses)|a file over \d{1,4} MB|a (?:file|folder) could not be read|a package it depends on is not installed|the reader did not finish)$/;
const NOT_READ = 'Trimates could not read what the VM said the app ships';

export function readShipped(json: string | undefined): Shipped {
  const none = (why: string): Shipped => ({ loads: [], uses: [], from: 'none', unread: [why] });
  let r: Record<string, unknown>;
  try {
    r = JSON.parse(json ?? '') as Record<string, unknown>;
  } catch {
    return none(json ? NOT_READ : 'the VM did not read what the app ships');
  }
  if (!r || typeof r !== 'object' || r.format !== 'trimates-addresses/1' || !Array.isArray(r.addresses) || !Array.isArray(r.unchecked)) return none(NOT_READ);
  if (r.addresses.length > MAX_LOADS) return none(NOT_READ);
  const loads: Load[] = [];
  for (const a of r.addresses as Record<string, unknown>[]) {
    if (!a || typeof a.url !== 'string' || !OUTSIDE.test(a.url) || !PATH(a.path) || !KINDS.has(a.kind as Load['kind'])) return none(NOT_READ);
    loads.push({ kind: a.kind as Load['kind'], url: a.url, path: a.path, ...(a.kind === 'any' && a.text === true ? { text: true as const } : {}), ...(a.kind === 'script' && a.tag === true ? { tag: true as const } : {}) });
  }
  const unread = [...new Set((r.unchecked as unknown[]).slice(0, 10).map((u) => (typeof u === 'string' && REASON.test(u) ? u : 'something the reader could not read')))];
  // What the code does that a policy forbids without an address: one entry Trimates cannot read and none is used,
  // which is said, so a fix is never taken to be checked against them.
  const said = Array.isArray(r.uses) ? (r.uses as Record<string, unknown>[]) : [];
  const readable = said.length <= MAX_USES && said.every((u) => u && USE_KINDS.includes(u.what as Use['what']) && typeof u.file === 'string' && USE_FILE.test(u.file));
  const uses = readable ? said.map((u) => ({ what: u.what as Use['what'], file: u.file as string })) : [];
  if (!readable) unread.push('Trimates could not read what the VM said the app does that a policy can forbid');
  const from = r.from === 'build' || r.from === 'source' ? r.from : 'none';
  return { loads, uses, from, unread: from === 'none' && !unread.length ? [NOT_READ] : unread };
}

// Where each kind of project leaves what it ships after its build.
const BUILD_OUT = ['dist', 'build', 'out', '.output/public', '.svelte-kit/output/client', '.next/static', 'public/build'];

// What the VM is asked to read: after the app's own build script, when it has one and the start does not build,
// run by the package manager its install uses.
export function shippedRequest(appDir: string, install: string | undefined, held: string[] = []): { build?: string; out: string[]; held?: string[] } {
  const pm = /\bpnpm\b/.test(install ?? '') ? 'corepack pnpm run' : /\byarn\b/.test(install ?? '') ? 'corepack yarn' : 'npm run';
  let scripts: Record<string, unknown> = {};
  try {
    scripts = (JSON.parse(readFileSync(join(appDir, 'package.json'), 'utf8')) as { scripts?: Record<string, unknown> }).scripts ?? {};
  } catch {
    // No package.json: only the source is read.
  }
  return { ...(typeof scripts.build === 'string' ? { build: `${pm} build` } : {}), out: BUILD_OUT, ...(held.length ? { held } : {}) };
}
