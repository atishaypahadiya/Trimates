import { apartOf, followedOf, routeCount, routesOf } from '../run/control.js';
import { placesOf } from '../run/seen-places.js';
import { setApart } from '../run/offers.js';
import { takeReady } from './ready.js';
import { FINDING_LINE, findingsFromOutput, readReport } from './report.js';
import { countOf, type Finding, type InspectorAdapter, type Located, noCounts, type NotRun, type Parsed, type RunOutput, type Unread } from './types.js';

// Kerckhoffs 0.6.0, read at its v0.6.0 commit (2a45809) in packages/kerckhoffs (bin/kerckhoffs.js and
// docs/CONTRACT.md) and run on its fixtures, 2026-12-18. Not on npm (the package is private): the program is
// bin/kerckhoffs.js, which Trimates bundles.
//   kerckhoffs <dir> --out <file>     one scan; the flags may come in any order.
//   kerckhoffs --version              "kerckhoffs 0.6.0 <commit>"; runs git on its own checkout.
// The report (report/1) goes to --out. Without --out it goes into Kerckhoffs' own checkout
// (dist/reports/<dir>/report.json), so --out is always given, a file in a folder of Trimates' own.
// Standard output: a line per finding and a summary; standard error: usage, or what failed on exit 70.
// Exit codes: 0 complete with no failing finding (info never fails), 1 failing findings, 2 refused, 3 partial
// with no failing finding, 64 bad usage, 70 internal failure; 75 is reserved and never used.
// Network: none without --live or --live-db, which are never passed: "opens no sockets, makes no DNS lookups
// and starts no processes". It reads only files: the folder, its .git as files, and git's ignore settings.
// Writes: the report alone. There is no --fix or any flag that changes the folder.
// A finding about a secret never holds its value: Kerckhoffs throws rather than write one of 8 or more
// characters. It describes the secret in the extension instead: kerckhoffs.secret is { issuer, kind, test,
// prefix, length }, prefix the issuer's fixed opening (sk_live_, AKIA, postgres://); kerckhoffs.basis is
// value or name; kerckhoffs.variable the name it is set under; the location's column is where it starts.
export const KERCKHOFFS: InspectorAdapter = {
  id: 'kerckhoffs',
  name: 'Kerckhoffs',
  kind: 'security',
  description: 'Security scanner for apps on Supabase and Firebase: open tables, leaked keys, unchecked routes.',
  binary: 'kerckhoffs',
  entry: 'bin/kerckhoffs.js',
  offline: true,
  readsSecrets: true,
  startsProcesses: false,
  timeoutMs: 300_000,
  args: ({ target, out }) => [target, '--places', '--out', out],
  parse: parseKerckhoffs,
  retell: retellKerckhoffs,
};

// The checks whose findings are about a secret it read, for when its report cannot be read and only what it
// printed is left; a report says so of each finding itself, with secret or basis.
export const SECRET_CHECKS = new Set(['secret-in-repo', 'secret-in-history', 'secret-in-bundle', 'secret-public-prefix', 'google-api-key', 'live-key-in-tests']);
const ISSUER = /^[a-z0-9][a-z0-9-]{0,29}$/;
const KIND = /^[A-Za-z0-9 ()',.-]{1,60}$/;
const NAME = /^[A-Za-z_][A-Za-z0-9_.-]{0,99}$/;
const PREFIX = /^[A-Za-z0-9_:/ -]{1,40}$/;
const MAX_LENGTH = 1_000_000;

// How the file stands to the repository, by Kerckhoffs' own field for it.
const STANDS = new Map([
  ['committed', 'The file is committed.'],
  ['uncommitted', 'The file is not committed yet, and no .gitignore rule keeps it out.'],
  ['uncovered', 'No .gitignore rule covers the file.'],
  ['this-machine', "Only this computer's own ignore settings keep the file out of commits."],
]);

const record = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const length = (v: unknown) => (Number.isInteger(v) && (v as number) >= 8 && (v as number) <= MAX_LENGTH ? (v as number) : undefined);

// The masked fingerprint: the prefix only when it is the issuer's fixed opening, at most half the secret and
// leaving 8 or more characters unsaid; else the length alone.
function fingerprint(secret: Record<string, unknown>): { prefix?: string; length?: number } {
  const n = length(secret.length);
  if (!n) return {};
  const p = secret.prefix;
  return typeof p === 'string' && PREFIX.test(p) && p.length * 2 <= n && n - p.length >= 8 ? { prefix: p, length: n } : { length: n };
}

// The findings Trimates wrote in place of Kerckhoffs' own, so its printed lines can be told the same way.
const told = new WeakSet<Finding>();

// A finding about a secret in Trimates' words: where, what kind, the masked fingerprint and what is known of
// the file. Kerckhoffs' message is dropped: only fields that hold no part of the value are read.
// Where there is no report, a printed line is all there is, and it has no fields: read for these fixed phrases only.
const STATES: [RegExp, string][] = [
  [/\bthe file is committed\b/, 'The file is committed.'],
  [/\bnot committed yet\b/, 'The file is not committed yet, and no .gitignore rule keeps it out.'],
  [/\bnot covered by any \.gitignore rule\b/, 'No .gitignore rule covers the file.'],
  [/\bkept out of commits only by\b/, "Only this computer's own ignore settings keep the file out of commits."],
];

function tell(rule: string, severity: Finding['severity'], written: Record<string, unknown>, ext: Record<string, unknown>): string {
  const secret = record(ext.secret);
  const kind = typeof secret.kind === 'string' && KIND.test(secret.kind) ? secret.kind : undefined;
  const issuer = typeof secret.issuer === 'string' && ISSUER.test(secret.issuer) ? secret.issuer : undefined;
  const variable = typeof ext.variable === 'string' && NAME.test(ext.variable) ? ext.variable : undefined;
  const fp = fingerprint(secret);
  const what = kind ? `${/^([aeiou]|RSA|EC |SSH)/i.test(kind) ? 'an' : 'a'} ${kind}${issuer ? ` (${issuer})` : ''}${secret.test === true ? ', a test key' : ''}` : 'a secret';
  const opening = ext.basis === 'name' && !kind ? `Sets ${variable ?? 'a variable'}, whose name says it is secret, to a value` : `Holds ${what}${variable ? ` in ${variable}` : ''}`;
  const masked = fp.length ? `: ${fp.prefix ?? ''}… (${fp.length} characters)` : '';
  const state = rule === 'secret-in-history' ? "It is in the repository's history." : rule === 'secret-in-bundle' ? 'It is in a built file.' : (STANDS.get(ext.stands as string) ?? (typeof written.printed === 'string' ? STATES.find(([re]) => re.test(written.printed as string))?.[1] : undefined) ?? '');
  const advice = severity === 'info' ? '' : 'Rotate it, then keep it out of the repository.';
  return [`${opening}${masked}.`, state, advice].filter(Boolean).join(' ');
}

const isSecret = (rule: string, ext: Record<string, unknown>) => SECRET_CHECKS.has(rule) || Object.keys(record(ext.secret)).length > 0 || ext.basis === 'value' || ext.basis === 'name';

// What a finding Kerckhoffs marks as a check that did not run left unjudged, when the mark is one Trimates knows.
function notRunOf(ext: Record<string, unknown>): NotRun | undefined {
  const n = record(ext.notJudged);
  if (n.what === 'routes' && typeof n.framework === 'string' && /^[\w.+ -]{1,40}$/.test(n.framework)) {
    // One note for a package names its checks. With routes, those alone could not be followed; without, none was read.
    const app = typeof n.project === 'string' && n.project.length <= 300 ? n.project : undefined;
    const checks = Array.isArray(n.checks) && n.checks.length ? n.checks.length : undefined;
    const more = Number.isSafeInteger(n.unlisted) && (n.unlisted as number) > 0 ? (n.unlisted as number) : 0;
    const left = checks && Array.isArray(n.routes) ? new Set(n.routes.map((r) => [record(r).method, record(r).path, record(r).file, record(r).line].join(' '))).size + more : undefined;
    return { what: 'routes', framework: n.framework, ...(app ? { app } : {}), ...(checks ? { checks } : {}), ...(left ? { left } : {}) };
  }
  if (n.what === 'advisories' && Number.isSafeInteger(n.packages) && (n.packages as number) >= 0) return { what: 'advisories', packages: n.packages as number };
  return undefined;
}

export function shapeSecret(written: Record<string, unknown>, read: Finding): Finding {
  const ext = record(written.kerckhoffs);
  const notRun = read.severity === 'info' ? notRunOf(ext) : undefined;
  const look = read.severity !== 'info' ? undefined : ext.byHand ? ('by-hand' as const) : ext.word ? ('owner-word' as const) : ext.goodPractice ? ('good-practice' as const) : undefined;
  const f = notRun ? { ...read, notRun } : look ? { ...read, look } : read;
  if (!isSecret(f.rule, ext)) return f;
  // Kerckhoffs' own words go with its message.
  const { says: _, ...rest } = f;
  const out: Finding = { ...rest, secret: true, message: tell(f.rule, f.severity, written, ext) };
  told.add(out);
  return out;
}

// For the report of this Mac's own run. shapeSecret alone also reads the one a VM wrote, which ran the code under test, so
// no edit is taken from there. Nor is one for a secret: rotating it is the person's, and an edit could quote it.
const shapeOwn = (written: Record<string, unknown>, read: Finding): Finding => {
  const f = shapeSecret(written, read);
  return isSecret(read.rule, record(written.kerckhoffs)) ? f : setApart('kerckhoffs', takeReady('kerckhoffs')(written, f));
};

// Where each secret is, for Trimates to read and hide: the place a finding about one gives.
export function locatedIn(report: string): Located[] {
  let r: unknown;
  try {
    r = JSON.parse(report);
  } catch {
    return [];
  }
  const findings = record(r).findings;
  if (!Array.isArray(findings)) return [];
  const out: Located[] = [];
  for (const v of findings) {
    const written = record(v);
    const ext = record(written.kerckhoffs);
    if (typeof written.check !== 'string' || !isSecret(written.check, ext)) continue;
    const at = record(Array.isArray(record(written.where).locations) ? (record(written.where).locations as unknown[])[0] : undefined);
    if (typeof at.file !== 'string' || !Number.isInteger(at.line) || (at.line as number) < 1) continue;
    const fp = fingerprint(record(ext.secret));
    out.push({ file: at.file, line: at.line as number, ...(Number.isInteger(at.column) && (at.column as number) >= 1 ? { column: at.column as number } : {}), ...fp });
  }
  return out;
}

// Its printed lines with each finding in the words its finding has: Trimates' own for one about a secret, its
// own only for one a finding says is about none. A line no finding matches, as in a run stopped before its
// report, says none of its words.
export function retellKerckhoffs(lines: string[], findings: Finding[]): string[] {
  return lines.map((l) => {
    const m = FINDING_LINE.exec(l);
    if (!m) return l;
    const [, , rule, where, said] = m;
    const same = findings.filter((f) => f.rule === rule && (f.line ? `${f.file}:${f.line}` : f.file) === where);
    const ours = same.find((f) => told.has(f));
    if (!ours && same.length && !SECRET_CHECKS.has(rule!)) return l;
    return `${l.slice(0, l.length - said!.length)}${ours?.message ?? (SECRET_CHECKS.has(rule!) ? 'A secret was found; what was printed about it is not shown.' : 'What was printed is not shown: no report says whether it is about a secret.')}`;
  });
}

// Kerckhoffs reads credentials, and what it prints when it fails can quote a file it read: the model is told
// how it ended, and what it printed stays with the run, hidden as the rest is.
const SEE_OUTPUT = "what it printed is with the run's output on the user's screen, not here, since it can quote a file that was read";

// What Kerckhoffs read only in part (its report's kerckhoffs.scope.partly and .short, from 493e9c89), as one
// note: something there may have been missed, so the screen says so beside the findings.
const OLD_COMMITS = /^the commits before the oldest in this shallow clone were never fetched\b[^]*$/;
const plainly = (s: string) => s.replace(OLD_COMMITS, "the old commits weren't there, so a key committed in them was not looked for; git fetch --unshallow fetches them");
function partlyRead(json: string | undefined): { said: string; each?: Unread[] } | undefined {
  let scope: Record<string, unknown> | undefined;
  try {
    const k = (JSON.parse(json ?? 'null') as { kerckhoffs?: { scope?: unknown } } | null)?.kerckhoffs?.scope;
    scope = k && typeof k === 'object' ? (k as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
  const n = scope?.partly;
  const short = (Array.isArray(scope?.short) ? scope?.short : []).filter((s): s is string => typeof s === 'string' && s.trim() !== '');
  const counted = typeof n === 'number' && Number.isInteger(n) && n > 0;
  if (!counted && !short.length) return undefined;
  const said = short.slice(0, 5).map((s) => plainly(s).replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, 300));
  const more = short.length > 5 ? `; and ${short.length - 5} more` : '';
  const named = (why: string, files: string[]): Unread | undefined => {
    if (OLD_COMMITS.test(why)) return { by: 'kerckhoffs', why: "the old commits weren't there", files: [] };
    return files.length && files.every((f) => /\.\w+(?::\d+)?$/.test(f) && !/^and \d+ more$/.test(f)) ? { by: 'kerckhoffs', why, files } : undefined;
  };
  // inPart has every place of every reason; the short list of an older Kerckhoffs names the first few and counts the rest.
  const each = scope?.inPart === undefined
    ? short.map((s) => ((m) => named(m?.[1] ?? s, m?.[2]!.split(', ') ?? []))(/^([^]+): ([^]+)$/.exec(s)))
    : (Array.isArray(scope.inPart) ? (scope.inPart as unknown[]) : [undefined]).map((v) => {
        const { why, at } = (v && typeof v === 'object' ? v : {}) as { why?: unknown; at?: unknown };
        return typeof why === 'string' && Array.isArray(at) && at.every((f) => typeof f === 'string') ? named(why, at) : undefined;
      });
  const places = each.reduce((sum, u) => sum + (u ? Math.max(1, u.files.length) : 0), 0);
  return {
    said: `${counted ? `${n} place${n === 1 ? ' was' : 's were'} ` : ''}read in part${said.length ? `: ${said.join('; ')}${more}` : ''}`,
    ...(counted && places === n && each.every((u) => u !== undefined) ? { each: each as Unread[] } : {}),
  };
}

export function parseKerckhoffs(run: RunOutput): Parsed {
  const error = (why: string) => ({ status: 'error' as const, counts: noCounts(), findings: [], error: why });
  const { code } = run;
  if (code === 64) return error(`The security check was given a wrong argument (exit 64), as one that TRIMATES_KERCKHOFFS names is when it is too old to know --places; ${SEE_OUTPUT}.`);
  if (code === 70) return error(`The security check failed (exit 70); ${SEE_OUTPUT}.`);
  if (code !== 0 && code !== 1 && code !== 2 && code !== 3) return error(code === null ? 'The security check ended without an exit code' : `The security check ended with exit ${code}, which it never uses; ${SEE_OUTPUT}.`);

  const report = run.report === undefined ? { error: run.reportError ?? 'no report was written' } : readReport(run.report, shapeOwn);
  if ('error' in report) {
    if (code === 2) return error(`The security check refused the scan, and ${report.error}; ${SEE_OUTPUT}.`);
    // What it printed still says what it found; the exit code says whether that is all of it.
    const findings = findingsFromOutput(run.lines).map((f) => {
      if (!SECRET_CHECKS.has(f.rule)) return f;
      const out = { ...f, message: tell(f.rule, f.severity, { printed: f.message }, {}) };
      told.add(out);
      return out;
    });
    const failing = findings.some((f) => f.severity !== 'info');
    if (code === 1 && !failing) return error(`The security check found failing findings, but ${report.error} and its output names none`);
    return {
      status: failing ? 'findings' : 'pass',
      counts: countOf(findings),
      findings,
      partial: `${report.error}; these are from what the security check printed${code === 3 ? ', and it said not everything could be read' : ''}`,
    };
  }
  if (report.status === 'refused' || code === 2) return error(`The security check refused the scan: ${report.reason ?? 'no reason given'}`);
  const failing = report.findings.some((f) => f.severity !== 'info');
  const located = locatedIn(run.report!);
  const places = placesOf(run.report!);
  const routes = routesOf(run.report);
  const routesSeen = routeCount(run.report);
  const routesFollowed = followedOf(run.report);
  const routesApart = apartOf(run.report);
  const notes = [...(report.status === 'partial' ? [report.reason ?? 'not everything could be read'] : []), ...(report.unread ? [`${report.unread} finding${report.unread === 1 ? '' : 's'} in the report could not be read`] : [])];
  const partly = partlyRead(run.report);
  const whole = !notes.length;
  if (partly) notes.push(partly.said);
  return {
    // The exit code and the report agree on a well-formed run; where they do not, the more cautious wins.
    status: failing || code === 1 ? 'findings' : 'pass',
    counts: countOf(report.findings),
    findings: report.findings,
    ...(notes.length ? { partial: notes.join('; ') } : {}),
    ...(whole && partly?.each ? { notRead: partly.each } : {}),
    ...(located.length ? { located } : {}),
    ...(places ? { places } : {}),
    ...(routes.length ? { routes } : {}),
    ...(routesSeen !== undefined ? { routesSeen } : {}),
    ...(routesFollowed ? { routesFollowed } : {}),
    ...(routesApart ? { routesApart } : {}),
  };
}
