// A committed list of a project's known findings, so a pull request can be
// told what it adds and what it fixes. One file, itten-baseline.json, holds
// an entry per page, keyed by the page's path and query (or the page as the
// action was given it), so the same file serves a local server, a preview
// deploy and production.
//
// A finding is identified by its fingerprint: the check and where it is (an
// element's selector, a property and its elements), never a value measured
// at run time, and not its id or its message, which change from run to run.

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { view, findingsOf } from './finding.js';
import { FP, rekey, propsPart } from './fingerprint.js';

const SEVERITY = ['error', 'warning', 'info'];

export const pageKey = (url) => { const u = new URL(url); return u.pathname + u.search; };

// A baseline is read whichever Itten wrote it: the file --write-baseline
// writes (entries of fingerprint, check, severity, message and selectors, the
// same before and after finding/1), entries that hold report findings (flat,
// in "issues", or finding/1), or a report.json itself (report/1, or flat from
// before 0.3.5), taken as the baseline of its one page. Findings are matched
// by fingerprint. An entry says which version its fingerprints are
// ("fingerprints": "fp/2"); one that does not is fp/1 and is re-keyed as it
// is compared, so a project upgrading Itten keeps its baseline.
export function readBaseline(path) {
  if (!path || !existsSync(path)) return null;
  return asBaseline(JSON.parse(readFileSync(path, 'utf8')), path);
}

// Parsed JSON as a baseline, or an error naming the file when it is not one.
export function asBaseline(b, path) {
  if (b && typeof b === 'object' && typeof b.pages !== 'object' && (Array.isArray(b.findings) || Array.isArray(b.issues)) && (b.subject ?? b.url)) {
    return { tool: 'itten-inspector', version: b.version, pages: { [pageKey(b.subject ?? b.url)]: entryFor(b) } };
  }
  if (!b || typeof b !== 'object' || !b.pages || typeof b.pages !== 'object') throw new Error(`${path} is not an Itten baseline (no "pages")`);
  return b;
}

// One baseline finding, from an entry of any of the forms above.
const known = (f) => {
  const i = view(f);
  return { fingerprint: i.fingerprint, check: i.check, severity: i.severity, message: i.message, elements: (i.elements ?? []).map((e) => (typeof e === 'string' ? e : e.sel)) };
};

const entryFor = (report) => ({
  date: report.date,
  version: report.version,
  system: report.system,
  widths: report.sweep?.widths,
  // The fingerprint version (fingerprint.js); none means fp/1.
  ...(report.sweep?.fingerprints ? { fingerprints: report.sweep.fingerprints } : {}),
  findings: findingsOf(report).map(known),
});

// Adds or replaces this page's entry; other pages' entries are kept.
export function writeBaseline(path, report, key = pageKey(report.subject ?? report.url)) {
  const b = readBaseline(path) ?? { tool: 'itten-inspector', note: 'Known findings per page. Written by inspect.js --write-baseline; compared by --baseline and the Itten action.', pages: {} };
  b.version = report.version;
  b.pages[key] = entryFor(report);
  b.pages = Object.fromEntries(Object.entries(b.pages).sort(([a], [c]) => a.localeCompare(c)));
  writeFileSync(path, JSON.stringify(b, null, 2) + '\n');
  return b;
}

// New: in this run, not in the baseline. Fixed: in the baseline, not in this
// run. Worse and better: in both, at a different severity.
export function compare(report, baseline, file, page = pageKey(report.subject ?? report.url), o = {}) {
  const entry = baseline?.pages?.[page];
  if (!entry) return { file, page, found: false, new: [], fixed: [], worse: [], better: [] };
  // A baseline from before fp/2 is re-keyed as it is read (fingerprint.js):
  // its scale findings held what the sweep measured, so another set of
  // widths gave the same finding another fingerprint.
  const old = (entry.fingerprints ?? baseline.fingerprints) !== FP;
  const read = (entry.findings ?? entry.issues ?? []).map(known);
  const kept = old && o.rekey !== false ? rekey(read) : read;
  const before = new Map(kept.map((f) => [f.fingerprint, f]));
  // A report from before fp/2 (two old versions compared) is re-keyed the same way.
  let issues = findingsOf(report);
  if (report.sweep?.fingerprints !== FP && o.rekey !== false) {
    const keys = rekey(issues.map(known));
    issues = issues.map((i, k) => (keys[k].fingerprint === i.fingerprint ? i : { ...i, fingerprint: keys[k].fingerprint }));
  }
  const now = new Set(issues.map((i) => i.fingerprint));
  const out = { file, page, found: true, date: entry.date, widths: entry.widths, sameWidths: entry.widths === report.sweep?.widths, ...(old ? { rekeyed: kept.filter((f) => f.was && f.was !== f.fingerprint).length } : {}), new: [], fixed: [], worse: [], better: [] };
  // By fingerprint. One case more: a re-keyed scale finding whose elements
  // were cut at 8 has no exact fingerprint, so it is matched to a finding of
  // this run of the same check and properties whose first 8 elements are
  // those 8, one to one.
  const els = (f) => (f.elements ?? []).map((e) => (typeof e === 'string' ? e : e.sel)).sort().join('\n');
  const spare = kept.filter((f) => !now.has(f.fingerprint));
  const pair = new Map();
  for (const i of issues) {
    if (before.has(i.fingerprint) || !els(i)) continue;
    const k = spare.findIndex((f) => f.cut && f.check === i.check && propsPart(f.fingerprint) === propsPart(i.fingerprint) && els(f) === els(i));
    if (k >= 0) pair.set(i, spare.splice(k, 1)[0]);
  }
  for (const i of issues) {
    const was = before.get(i.fingerprint) ?? pair.get(i);
    if (!was) out.new.push(i.id);
    else if (SEVERITY.indexOf(i.severity) < SEVERITY.indexOf(was.severity)) out.worse.push({ id: i.id, was: was.severity });
    else if (SEVERITY.indexOf(i.severity) > SEVERITY.indexOf(was.severity)) out.better.push({ id: i.id, was: was.severity });
  }
  out.fixed = spare;
  return out;
}

// The findings that fail a run at a level (error, warning or never; plural
// forms accepted). With a baseline entry for the page, only findings that are
// new or got worse count: the baseline holds the findings already accepted.
export function failing(report, level) {
  const lv = String(level || 'never').replace(/s$/, '');
  if (lv === 'never') return [];
  const b = report.baseline;
  const counted = b?.found ? new Set([...b.new, ...b.worse.map((w) => w.id)]) : null;
  const sev = lv === 'warning' ? ['error', 'warning'] : ['error'];
  return findingsOf(report).filter((i) => sev.includes(i.severity) && (!counted || counted.has(i.id)));
}
