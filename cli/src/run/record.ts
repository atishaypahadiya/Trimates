import { chmodSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PRINT } from '../inspectors/print.js';
import { type DesignSaid, type Harm, HARMS, namedPlaces, placesOf, SEVERITIES, type Severity, type ToldEdit } from '../inspectors/types.js';
import { scrub } from '../term/errors.js';
import { oneLine } from '../tools/paths.js';
import { INSPECTORS, type Inspector } from '../ui/theme.js';
import { type Baselines, type Beside, type Checked, isBeside, KEY, type Left, LOOSE, MAX_ENDPOINTS, measuredOf, notReadOf, readBaselines, unprobedOf, USE_LINE } from './control.js';
import { type CheckResult, MAX_CHECKS } from './project-checks.js';
import { MAX_SAID } from './offers.js';
import { noLongerInDoubt, type SeenLive } from './live-proof.js';
import { countedAgainOf, type CountProof, countProofOf } from './count-again.js';
import { sizesOf, type Weighed, weighedOf } from './sizes.js';
import type { StandsIn } from './stands-in.js';
import { FAILED_AT, type FailedAt, VM_STAGES, type VmStage } from './vm.js';
import { FIX_PHASES, type PartResult, type Phase, type ProofState, type ProvedFinding } from './types.js';

// What Trimates keeps of a run in ~/.trimates/runs/<id>/record.json, so a stopped or crashed run can be
// continued and its fixes shown and explained later. It holds what the person was already shown, cut short:
// never a key, the environment, or what the app or the agent wrote beyond that.

export type RunState = 'running' | 'finished' | 'stopped' | 'continued';
// patch and patches name files under ~/.trimates/runs, as <run id>/fixes/… or <run id>/patches/….
export type RecordFix = { state: 'fixed' | 'open'; attempts: number; reason?: string; reasons?: string[]; commit?: string; patch?: string; patches?: string[]; checked?: Checked };
// live: seen only by the probe in the VM, so a read on this Mac does not find it again.
export type RecordFinding = { inspector: Inspector; rule: string; severity: Severity; harm?: Harm; file: string; line?: number; print?: string; app?: string; message: string; routes?: string[]; live?: boolean; proof: ProofState; seen?: SeenLive; standsIn?: StandsIn; counted?: CountProof; fix?: RecordFix; design?: RecordDesign };
// What a design finding asks for, as the person was told it: none of it went in.
export type RecordDesign = Omit<DesignSaid, 'head' | 'pages'>;
// The same measurement before a change and after it. how: Kerckhoffs' probe on a running copy, the code read again, or the
// pages measured.
// found: whether the problem was there; answers: how the app answered ordinary requests then.
export type Measure = { how: 'probe' | 'reading' | 'pages'; found: boolean; answers?: { route: string; status: number }[] };
// One change a run made or offers: the findings it mends, and what it was declared to alter besides. held: it is in the
// chain. after is left out when no measurement of the changed code was made.
// Whether its fix is locked, by what a tool reads and by requests to a copy: true, or why not.
export type LockSaid = { read?: true | string; try?: true | string };
// answer: what the person said; not-asked is every way nobody was. reason: why one that was taken was not kept, or why one
// was not asked. check: the check that handed it over, at whose commit alone it can be asked again.
export const ANSWERS = ['taken', 'left', 'not-asked'] as const;
export type OfferSaid = { changes: string; why: string; answer: (typeof ANSWERS)[number]; reason?: string; check?: string };
export type RecordChange = { kind: 'fix' | 'offer'; held: boolean; mends: { inspector: Inspector; rule: string; file: string; line?: number; print?: string; app?: string }[]; commit?: string; patch?: string; before: Measure; after?: Measure; may?: Beside[]; lock?: LockSaid; offer?: OfferSaid };
// Who started it: /run typed by the person, a request the model took up, or a program that calls Trimates' own code.
export const STARTED_BY = ['command', 'chat', 'program'] as const;
export type StartedBy = (typeof STARTED_BY)[number];
// part: at least one check gave nothing or only some of it. cut-off: Trimates ended before the run did.
const ENDINGS = ['result', 'part', 'nothing', 'stopped', 'cut-off'] as const;
// Left out wherever it is not settled: an app that did not start may be its own fault or Trimates'.
const FAULTS = ['person', 'mac', 'trimates'] as const;
export type Ended = { how: (typeof ENDINGS)[number]; fault?: (typeof FAULTS)[number]; why?: string };
// for: what it was made for, as its folder is named. up: the app answered. ms: from asking for it until it was gone.
export type VmRan = { for: string; app?: string; ms: number; steps: { step: VmStage; ms: number }[]; up: boolean; failed?: FailedAt };
// trimates: its version.
// proved: the VM's proof finished, so its findings' proof can be reused. control: what a fix run's reproofs
// compare against, recorded by the proving VM. chain: the commits of the fixes that held, in order, and
// fixHead the last of them, whether or not a branch was made.
export type RunRecord = {
  version: 1;
  id: string;
  folder: string;
  repo: string;
  head: string;
  start?: string;
  inspectors: Inspector[];
  fix: boolean;
  phase: Phase;
  state: RunState;
  pid: number;
  startedAt: string;
  updatedAt: string;
  trimates?: string;
  by?: StartedBy;
  ended?: Ended;
  vms?: VmRan[];
  proved?: boolean;
  partial?: string;
  findings: RecordFinding[];
  // How many more findings the run had than its record holds.
  unkept?: number;
  // checks: how the project's own checks ran before any fix, and which they were, by a digest of the list.
  control?: { salt: string; left: Left[]; baselines: Baselines; checks?: { key: string; before: (CheckResult | null)[] }; sizes?: Weighed[] };
  chain?: string[];
  changes?: RecordChange[];
  fixHead?: string;
  branch?: string;
  continues?: string;
  continuedBy?: string;
};

// The runs this Trimates has under way. A record that says running, with this process's pid, is of a run that
// ended without saying so when its id is not here.
export const RUNNING = new Set<string>();

export const RUN_ID = /^[a-z2-7]{8}$/;
const COMMIT = /^([0-9a-f]{40}|[0-9a-f]{64})$/;
const PATCH = /^[a-z2-7]{8}\/(fixes|patches)\/[A-Za-z0-9_.-]{1,120}\.patch$/;
const SALT = /^[0-9a-f]{32}$/;
const LEFT: readonly Left[] = ['parameter', 'example', 'route', 'cap', 'unsteady', 'status', 'unreachable', 'unreached'];
const STATES: readonly RunState[] = ['running', 'finished', 'stopped', 'continued'];
export const MAX_FINDINGS = 500;
const APP_DIR = /^(?!.*(?:^|\/)\.\.?(?:\/|$))[A-Za-z0-9._@/-]{0,200}$/;
export const MAX_ROUTES = 20;
const MAX_VMS = 200;
const MAX_REASONS = 10;
export const MAX_MESSAGE = 600;
const MAX_REASON = 500;
// It names every setting that may have had a part, and a list cut short would read as the whole of it.
const MAX_SAW = 4000;
const MAX_TOLD = 400;
const MAX_LINES = 2000;

export const recordFile = (home: string, id: string) => join(home, 'runs', id, 'record.json');
// app: with several apps, two can each have the same live finding on GET /, with no line to tell them apart.
export const findingKey = (f: { rule: string; file: string; line?: number; print?: string; app?: string }) => `${f.rule}\u0000${f.file}\u0000${f.line ?? ''}\u0000${f.app ?? ''}\u0000${f.print ?? ''}`;

const cap = (s: string, max: number) => s.slice(0, max);
// Every route or none: a proof kept with some of its routes would be reproved on those alone.
const everyRoute = (list: string[] | undefined) => (list && list.length <= MAX_ENDPOINTS && list.every((r) => KEY.test(r)) ? list : undefined);
const routes = (list: string[] | undefined) => list?.filter((r) => KEY.test(r)).slice(0, MAX_ROUTES);

// What was fixed first, since its patch is found by the record alone, then the most serious of the app, then of its tests and examples; told in the order they had.
const mostOf = (list: RecordFinding[]) => {
  if (list.length <= MAX_FINDINGS) return list;
  const weight = (f: RecordFinding) => (f.fix?.state === 'fixed' ? -1 : SEVERITIES.indexOf(f.severity) + (f.standsIn ? SEVERITIES.length : 0));
  return list.map((f, i) => ({ f, i })).sort((a, b) => weight(a.f) - weight(b.f) || a.i - b.i).slice(0, MAX_FINDINGS).sort((a, b) => a.i - b.i).map(({ f }) => f);
};
export const unkeptOf = (r: Pick<RunRecord, 'findings' | 'unkept'>) => (r.unkept ?? 0) + Math.max(0, r.findings.length - MAX_FINDINGS);

// Every string is cut to size and scrubbed as the logs are; folder and repo are paths, compared when read.
export function writeRecord(home: string, record: RunRecord, env: NodeJS.ProcessEnv): string | undefined {
  if (!RUN_ID.test(record.id)) return `${record.id} is not a run id`;
  const capped: RunRecord = { ...record, findings: mostOf(record.findings).map(cappedFinding), ...(unkeptOf(record) ? { unkept: unkeptOf(record) } : {}) };
  const json = JSON.stringify(capped, function (this: unknown, key, value: unknown) {
    return typeof value === 'string' && !(this === capped && (key === 'folder' || key === 'repo')) ? scrub(value, env) : value;
  });
  return writePrivate(home, record.id, 'record.json', json);
}

// A file of a run's own folder, whole or not at all, for the user alone: why it could not be written, if so.
export function writePrivate(home: string, id: string, name: string, text: string): string | undefined {
  const dir = join(home, 'runs', id);
  const file = join(dir, name);
  const temp = `${file}.${process.pid}.${Math.random().toString(36).slice(2, 10)}`;
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    chmodSync(dir, 0o700);
    writeFileSync(temp, text, { mode: 0o600, flag: 'wx' });
    chmodSync(temp, 0o600);
    renameSync(temp, file);
    return undefined;
  } catch (e) {
    return (e as Error).message;
  }
}

function cappedFinding(f: RecordFinding): RecordFinding {
  const where = everyRoute(f.seen?.where);
  const seen = f.seen && where ? { where, seen: f.seen.seen.filter((r) => KEY.test(r)).slice(0, MAX_ENDPOINTS) } : undefined;
  const fix = f.fix && {
    ...f.fix,
    ...(f.fix.reason ? { reason: cap(f.fix.reason, MAX_REASON) } : {}),
    ...(f.fix.reasons ? { reasons: f.fix.reasons.slice(-MAX_REASONS).map((r) => cap(r, MAX_REASON)) } : {}),
  };
  const proof: ProofState = f.proof.state === 'couldnt-test' || (f.proof.state === 'not-reproducible' && f.proof.reason) ? { ...f.proof, reason: cap(f.proof.reason!, f.proof.state === 'couldnt-test' && f.proof.saw ? MAX_SAW : MAX_REASON) } : f.proof;
  return { ...f, rule: cap(f.rule, 200), file: cap(f.file, 500), message: cap(f.message, MAX_MESSAGE), proof, ...(f.routes ? { routes: routes(f.routes)! } : {}), ...(seen ? { seen } : {}), ...(fix ? { fix } : {}) };
}

// An edit that would be cut reads as another edit, so the list goes whole or not at all.
const told = (v: unknown): ToldEdit[] | undefined => {
  if (!Array.isArray(v) || !v.length || v.length > MAX_TOLD) return undefined;
  const edits = v.map(obj).map((e) => ({ file: said(e.file, 500), line: e.line, from: e.from, to: e.to }));
  return edits.every((e): e is ToldEdit => Boolean(e.file) && count(e.line) && e.line > 0 && typeof e.from === 'string' && typeof e.to === 'string' && e.from.length + e.to.length <= MAX_LINES) ? edits : undefined;
};

function designOf(v: unknown): RecordDesign | undefined {
  const d = obj(v);
  const change = said(d.change, MAX_REASON);
  const [edits, offered, choice, rest, unready] = [told(d.edits), told(d.offered), said(d.choice, MAX_SAID), said(d.rest, MAX_REASON), said(d.unready, MAX_REASON)];
  return change === undefined ? undefined : { change, ...(edits ? { edits } : {}), ...(choice && offered ? { choice, offered } : {}), ...(rest ? { rest } : {}), ...(unready ? { unready } : {}), ...(placesOf(d.places) ? { places: placesOf(d.places)! } : {}), ...namedPlaces(d) };
}

// Read back as data from disk: each field checked, text made printable on one line and cut to size.
const said = (v: unknown, max: number) => (typeof v === 'string' ? cap(oneLine(v), max) : undefined);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const routeList = (v: unknown, max = MAX_ROUTES) => (Array.isArray(v) ? v.filter((r): r is string => typeof r === 'string' && KEY.test(r)).slice(0, max) : undefined);
const count = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 1_000_000;

function proofOf(v: unknown): ProofState | undefined {
  const p = obj(v);
  if (p.state === 'proved') {
    const turned = said(p.turned, MAX_REASON);
    return { state: 'proved', ...(turned ? { turned } : {}), ...(p.dev === true ? { dev: true as const } : {}), ...(p.unset === true ? { unset: true as const } : {}) };
  }
  if (p.state === 'not-reproducible') {
    const reason = said(p.reason, MAX_REASON);
    return reason ? { state: 'not-reproducible', reason } : { state: 'not-reproducible' };
  }
  if (p.state === 'couldnt-test') return { state: 'couldnt-test', reason: said(p.reason, p.saw === true ? MAX_SAW : MAX_REASON) ?? 'no reason was recorded', ...(p.saw === true ? { saw: true as const } : {}) };
  return undefined;
}

function checkedOf(v: unknown): Checked | undefined {
  const c = obj(v);
  const list = routeList(c.routes, MAX_ENDPOINTS);
  if (!list || !Array.isArray(c.answers)) return undefined;
  const answers = c.answers.slice(0, MAX_ENDPOINTS).flatMap((a) => {
    const x = obj(a);
    return typeof x.route === 'string' && KEY.test(x.route) && Number.isInteger(x.status) && typeof x.signIn === 'boolean' ? [{ route: x.route, status: x.status as number, signIn: x.signIn }] : [];
  });
  const lost = answers.length < c.answers.length || list.length < (c.routes as unknown[]).length;
  const k = obj(c.check);
  const words = (v: unknown, max: number) => (Array.isArray(v) ? v.slice(0, max).flatMap((x) => { const t = said(x, MAX_REASON); return t ? [t] : []; }) : []);
  const hosts = words(k.hosts, 40).filter((h) => HOST.test(h));
  const text = words(k.text, 40).filter((h) => HOST.test(h));
  const unread = words(k.unread, 10);
  const uses = words(k.uses, 20).filter((u) => USE_LINE.test(u));
  const unsafe = LOOSE.filter((x) => Array.isArray(k.unsafe) && k.unsafe.includes(x));
  // A check that does not read back is never dropped: the fix would read as fixed.
  const read = c.check === undefined ? undefined : { hosts, ...(text.length ? { text } : {}), ...(uses.length ? { uses } : {}), ...(unsafe.length ? { unsafe } : {}), unread: hosts.length || unread.length || text.length || uses.length || unsafe.length ? unread : ['what was left to check could not be read back'] };
  const check = lost ? { ...(read ?? { hosts: [] }), unread: [...(read?.unread ?? []), 'part of what was checked could not be read back'] } : read;
  // The same for the project's own checks: one that does not read back is said to have told nothing.
  const o = obj(c.own);
  const passed = Number.isInteger(o.passed) && (o.passed as number) >= 0 && (o.passed as number) <= MAX_CHECKS ? (o.passed as number) : 0;
  const unchecked = words(o.unchecked, MAX_CHECKS);
  const none = o.none === true && passed === 0 && !unchecked.length;
  // Nothing passed, nothing left out and not said to be none is what no run writes.
  const reads = Number.isInteger(o.passed) && Array.isArray(o.unchecked) && (passed > 0 || none);
  const some = unchecked.length > 0 && unchecked.length < Math.min(MAX_CHECKS, (o.unchecked as unknown[]).length);
  const own = c.own === undefined ? undefined : { passed, unchecked: some ? [...unchecked, "part of what the project's own checks said could not be read back"] : unchecked.length || reads ? unchecked : ["what the project's own checks said could not be read back"], ...(none ? { none: true as const } : {}) };
  // Without who read it, the fix would be told as one Kerckhoffs checked.
  if (c.read !== undefined && !(typeof c.read === 'string' && Object.hasOwn(INSPECTORS, c.read))) return undefined;
  const measured = measuredOf(c.measured);
  if (c.measured !== undefined && !measured) return undefined;
  const again = c.counted === undefined ? undefined : countedAgainOf(c.counted);
  if (c.counted !== undefined && !again) return undefined;
  const besides = Array.isArray(c.besides) ? c.besides.filter(isBeside).map(({ route, part }) => ({ route, part })) : [];
  return { routes: list, answers, ...(check ? { check } : {}), ...(own ? { own } : {}), ...(c.read ? { read: c.read as Inspector } : {}), ...(besides.length ? { besides } : {}), ...(c.onOne !== undefined ? { onOne: true as const } : {}), ...(measured ? { measured } : {}), ...(again ? { counted: again } : {}), ...(c.unprobed !== undefined ? { unprobed: unprobedOf(c.unprobed)! } : {}), ...(c.notRead !== undefined ? { notRead: notReadOf(words(c.notRead, 10)) } : {}), ...(sizesOf(c.sizes) ? { sizes: sizesOf(c.sizes)! } : {}) };
}
function checksBefore(v: unknown): { key: string; before: (CheckResult | null)[] } | undefined {
  const c = obj(v);
  if (typeof c.key !== 'string' || !/^[0-9a-f]{16}$/.test(c.key) || !Array.isArray(c.before) || c.before.length > MAX_CHECKS) return undefined;
  return { key: c.key, before: c.before.map((x) => { const r = obj(x); return typeof r.ran === 'boolean' && typeof r.passed === 'boolean' ? { ran: r.ran, passed: r.passed, timedOut: r.timedOut === true } : null; }) };
}
const HOST = /^[a-z0-9.-]{1,253}(?::\d{1,5})?$/i;

function measureOf(v: unknown): Measure | undefined {
  const m = obj(v);
  if ((m.how !== 'probe' && m.how !== 'reading' && m.how !== 'pages') || typeof m.found !== 'boolean') return undefined;
  const answers = Array.isArray(m.answers) ? m.answers.slice(0, MAX_ENDPOINTS).flatMap((a) => { const x = obj(a); return typeof x.route === 'string' && KEY.test(x.route) && Number.isInteger(x.status) ? [{ route: x.route, status: x.status as number }] : []; }) : undefined;
  return { how: m.how, found: m.found, ...(answers ? { answers } : {}) };
}

function lockOf(v: unknown): LockSaid | undefined {
  const l = obj(v);
  const [read, tried] = [l.read, l.try].map((x) => (x === true ? true : said(x, MAX_REASON)));
  return read || tried ? { ...(read ? { read } : {}), ...(tried ? { try: tried } : {}) } : undefined;
}

function offerSaidOf(v: unknown): OfferSaid | undefined {
  const o = obj(v);
  const [changes, why, reason] = [said(o.changes, MAX_SAID), said(o.why, MAX_SAID), said(o.reason, MAX_REASON)];
  const answer = ANSWERS.find((a) => a === o.answer);
  return changes && why && answer ? { changes, why, answer, ...(reason ? { reason } : {}), ...(typeof o.check === 'string' && RUN_ID.test(o.check) ? { check: o.check } : {}) } : undefined;
}

const printIn = (o: Record<string, unknown>) => (typeof o.print === 'string' && PRINT.test(o.print) ? { print: o.print } : {});

function changeOf(v: unknown): RecordChange | undefined {
  const c = obj(v);
  const offer = offerSaidOf(c.offer);
  // One nobody took is never read as standing in the code.
  if (c.offer !== undefined && (!offer || c.kind !== 'offer' || (c.held === true && offer.answer !== 'taken'))) return undefined;
  const lock = lockOf(c.lock);
  const before = measureOf(c.before);
  const after = c.after === undefined ? undefined : measureOf(c.after);
  const mends = Array.isArray(c.mends) ? c.mends.slice(0, MAX_FINDINGS).flatMap((m) => {
    const x = obj(m);
    const [rule, file] = [said(x.rule, 200), said(x.file, 500)];
    return rule && file && typeof x.inspector === 'string' && Object.hasOwn(INSPECTORS, x.inspector) ? [{ inspector: x.inspector as Inspector, rule, file, ...(count(x.line) && x.line > 0 ? { line: x.line } : {}), ...printIn(x), ...(typeof x.app === 'string' && APP_DIR.test(x.app) ? { app: x.app } : {}) }] : [];
  }) : [];
  if ((c.kind !== 'fix' && c.kind !== 'offer') || typeof c.held !== 'boolean' || !mends.length || !before || (c.after !== undefined && !after)) return undefined;
  if (c.may !== undefined && !(Array.isArray(c.may) && c.may.every(isBeside))) return undefined;
  return {
    kind: c.kind,
    held: c.held,
    mends,
    ...(typeof c.commit === 'string' && COMMIT.test(c.commit) ? { commit: c.commit } : {}),
    ...(typeof c.patch === 'string' && PATCH.test(c.patch) ? { patch: c.patch } : {}),
    before,
    ...(after ? { after } : {}),
    ...(c.may ? { may: (c.may as Beside[]).map(({ route, part }) => ({ route, part })) } : {}),
    ...(lock ? { lock } : {}),
    ...(offer ? { offer } : {}),
  };
}

function fixOf(v: unknown): RecordFix | undefined {
  const f = obj(v);
  if ((f.state !== 'fixed' && f.state !== 'open') || !count(f.attempts)) return undefined;
  const patches = Array.isArray(f.patches) ? f.patches.filter((p): p is string => typeof p === 'string' && PATCH.test(p)).slice(0, 20) : undefined;
  const reasons = Array.isArray(f.reasons) ? f.reasons.flatMap((r) => said(r, MAX_REASON) ?? []).slice(-MAX_REASONS) : undefined;
  const checked = checkedOf(f.checked);
  return {
    state: f.state,
    attempts: f.attempts,
    ...(said(f.reason, MAX_REASON) ? { reason: said(f.reason, MAX_REASON)! } : {}),
    ...(reasons?.length ? { reasons } : {}),
    ...(typeof f.commit === 'string' && COMMIT.test(f.commit) ? { commit: f.commit } : {}),
    ...(typeof f.patch === 'string' && PATCH.test(f.patch) ? { patch: f.patch } : {}),
    ...(patches?.length ? { patches } : {}),
    ...(checked ? { checked } : {}),
  };
}

function findingOf(v: unknown): RecordFinding | undefined {
  const f = obj(v);
  const proof = proofOf(f.proof);
  const rule = said(f.rule, 200);
  const file = said(f.file, 500);
  if (!proof || !rule || !file || typeof f.inspector !== 'string' || !Object.hasOwn(INSPECTORS, f.inspector) || !SEVERITIES.includes(f.severity as Severity)) return undefined;
  const seen = obj(f.seen);
  // An older Trimates kept the first 20 routes and did not say there were more, so a list of just that many is not
  // known to be all of them, and the finding is proved again.
  const where = Array.isArray(seen.where) && seen.where.every((r) => typeof r === 'string') && seen.where.length !== 20 ? everyRoute(seen.where as string[]) : undefined;
  const seenList = where && Array.isArray(seen.seen) ? seen.seen.filter((r): r is string => typeof r === 'string' && KEY.test(r)).slice(0, MAX_ENDPOINTS) : undefined;
  const fix = fixOf(f.fix);
  const design = designOf(f.design);
  const list = routeList(f.routes);
  const counted = countProofOf(f.counted);
  return {
    inspector: f.inspector as Inspector,
    rule,
    severity: f.severity as Severity,
    ...(HARMS.includes(f.harm as Harm) ? { harm: f.harm as Harm } : {}),
    file,
    ...(Number.isInteger(f.line) && (f.line as number) > 0 ? { line: f.line as number } : {}),
    ...printIn(f),
    ...(typeof f.app === 'string' && APP_DIR.test(f.app) ? { app: f.app } : {}),
    message: said(f.message, MAX_MESSAGE) ?? '',
    ...(f.standsIn === 'test' || f.standsIn === 'example' ? { standsIn: f.standsIn } : {}),
    ...(list ? { routes: list } : {}),
    ...(f.live === true ? { live: true } : {}),
    proof,
    ...(seenList ? { seen: { where: where!, seen: seenList } } : {}),
    ...(counted ? { counted } : {}),
    ...(fix ? { fix } : {}),
    ...(design ? { design } : {}),
  };
}

const oneOfThese = <T extends string>(list: readonly T[], v: unknown) => list.find((x) => x === v);
const lasted = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0 && (v as number) < 24 * 3600_000;
function endedOf(v: unknown): Ended | undefined {
  const e = obj(v);
  const [how, fault, why] = [oneOfThese(ENDINGS, e.how), oneOfThese(FAULTS, e.fault), said(e.why, MAX_REASON)];
  return how && { how, ...(fault ? { fault } : {}), ...(why ? { why } : {}) };
}
function vmRanOf(v: unknown): VmRan[] {
  const r = obj(v);
  const name = said(r.for, 80);
  if (!name || !lasted(r.ms) || !Array.isArray(r.steps)) return [];
  const steps = r.steps.slice(0, MAX_VMS).flatMap((x) => { const s = obj(x); const step = oneOfThese(VM_STAGES, s.step); return step && lasted(s.ms) ? [{ step, ms: s.ms }] : []; });
  const failed = oneOfThese(FAILED_AT, r.failed);
  return [{ for: name, ...(typeof r.app === 'string' && APP_DIR.test(r.app) ? { app: r.app } : {}), ms: r.ms, steps, up: r.up === true, ...(failed ? { failed } : {}) }];
}

export function readRecord(home: string, id: string): RunRecord | { error: string } {
  if (!RUN_ID.test(id)) return { error: `${oneLine(id).slice(0, 40)} is not a run id` };
  let text: string;
  try {
    text = readFileSync(recordFile(home, id), 'utf8');
  } catch {
    return { error: `Trimates has no record of run ${id}` };
  }
  let r: Record<string, unknown>;
  try {
    r = obj(JSON.parse(text));
  } catch {
    return { error: `the record of run ${id} could not be read` };
  }
  const inspectors = Array.isArray(r.inspectors) ? r.inspectors.filter((i): i is Inspector => typeof i === 'string' && Object.hasOwn(INSPECTORS, i)) : [];
  if (r.version !== 1 || r.id !== id || typeof r.folder !== 'string' || typeof r.repo !== 'string' || typeof r.head !== 'string' || !COMMIT.test(r.head) || !FIX_PHASES.includes(r.phase as Phase) || !STATES.includes(r.state as RunState) || !Number.isInteger(r.pid) || (r.pid as number) <= 0 || typeof r.startedAt !== 'string' || !Array.isArray(r.findings)) {
    return { error: `the record of run ${id} could not be read` };
  }
  const c = obj(r.control);
  const baselines = readBaselines(JSON.stringify({ format: 'trimates-control/1', mode: 'baseline', answers: c.baselines }));
  const left = Array.isArray(c.left) ? c.left.filter((l): l is Left => LEFT.includes(l as Left)) : undefined;
  const control = typeof c.salt === 'string' && SALT.test(c.salt) && baselines && left ? { salt: c.salt, left, baselines, ...(checksBefore(c.checks) ? { checks: checksBefore(c.checks)! } : {}), ...(weighedOf(c.sizes) ? { sizes: weighedOf(c.sizes)! } : {}) } : undefined;
  const changes = Array.isArray(r.changes) ? r.changes.slice(0, MAX_FINDINGS).flatMap((x) => changeOf(x) ?? []) : undefined;
  const chain = Array.isArray(r.chain) && r.chain.every((x) => typeof x === 'string' && COMMIT.test(x)) ? (r.chain as string[]).slice(0, 100) : undefined;
  const vms = Array.isArray(r.vms) ? r.vms.slice(0, MAX_VMS).flatMap(vmRanOf) : [];
  return {
    version: 1,
    id,
    folder: r.folder,
    repo: r.repo,
    head: r.head,
    ...(said(r.start, 300) ? { start: said(r.start, 300)! } : {}),
    inspectors,
    fix: r.fix === true,
    phase: r.phase as Phase,
    state: r.state as RunState,
    pid: r.pid as number,
    startedAt: r.startedAt,
    updatedAt: typeof r.updatedAt === 'string' ? r.updatedAt : r.startedAt,
    ...(typeof r.trimates === 'string' && /^[\w.+-]{1,60}$/.test(r.trimates) ? { trimates: r.trimates } : {}),
    ...(oneOfThese(STARTED_BY, r.by) ? { by: oneOfThese(STARTED_BY, r.by)! } : {}),
    ...(endedOf(r.ended) ? { ended: endedOf(r.ended)! } : {}),
    ...(vms.length ? { vms } : {}),
    ...(r.proved === true ? { proved: true } : {}),
    ...(said(r.partial, MAX_REASON) ? { partial: said(r.partial, MAX_REASON)! } : {}),
    findings: r.findings.slice(0, MAX_FINDINGS).flatMap((f) => findingOf(f) ?? []),
    ...(count(r.unkept) && r.unkept > 0 ? { unkept: r.unkept } : {}),
    ...(control ? { control } : {}),
    ...(chain?.length ? { chain } : {}),
    ...(changes?.length ? { changes } : {}),
    ...(typeof r.fixHead === 'string' && COMMIT.test(r.fixHead) ? { fixHead: r.fixHead } : {}),
    ...(typeof r.branch === 'string' && /^trimates\/(?:kerckhoffs\/)?[a-z2-7]{8}$/.test(r.branch) ? { branch: r.branch } : {}),
    ...(typeof r.continues === 'string' && RUN_ID.test(r.continues) ? { continues: r.continues } : {}),
    ...(typeof r.continuedBy === 'string' && RUN_ID.test(r.continuedBy) ? { continuedBy: r.continuedBy } : {}),
  };
}

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM: the process is there, run by someone else.
    return (error as NodeJS.ErrnoException).code !== 'ESRCH';
  }
};

// A record can say running after its Trimates crashed: it is live only while that Trimates is.
export const isLive = (r: RunRecord) => r.state === 'running' && (r.pid === process.pid ? RUNNING.has(r.id) : alive(r.pid));

// Every record Trimates can read, newest first, and how many it could not.
export function allRecords(home: string): { records: RunRecord[]; unreadable: number } {
  let ids: string[] = [];
  try {
    ids = readdirSync(join(home, 'runs')).filter((d) => RUN_ID.test(d));
  } catch {}
  const records: RunRecord[] = [];
  let unreadable = 0;
  for (const id of ids) {
    const r = readRecord(home, id);
    if ('error' in r) {
      if (!r.error.startsWith('Trimates has no record')) unreadable++;
    } else records.push(r);
  }
  return { records: records.sort((a, b) => b.startedAt.localeCompare(a.startedAt)), unreadable };
}

// A run whose Trimates was killed cannot say so itself. Its state stays, since it is what lets the run be continued.
export function closeCut(home: string, env: NodeJS.ProcessEnv): void {
  for (const r of allRecords(home).records) if (r.state === 'running' && !r.ended && !isLive(r)) writeRecord(home, { ...r, ended: { how: 'cut-off' } }, env);
}

const unreadText = (n: number) => (n ? ` ${n} run ${n === 1 ? 'record' : 'records'} could not be read.` : '');

// The run to continue on folder: the one named, or the newest that did not finish. shown is how a path is said.
export function toContinue(home: string, folder: string, which: string, shown: (p: string) => string = (p) => p): { record: RunRecord } | { error: string } {
  let record: RunRecord;
  if (which === 'last') {
    const { records, unreadable } = allRecords(home);
    const found = records.find((r) => r.folder === folder && r.state !== 'finished' && r.state !== 'continued');
    if (!found) return { error: `No run on ${shown(folder)} was left unfinished.${unreadText(unreadable)}` };
    record = found;
  } else {
    const r = readRecord(home, which);
    if ('error' in r) return { error: `${r.error[0]!.toUpperCase()}${r.error.slice(1)}.` };
    if (r.folder !== folder) return { error: `Run ${r.id} was on another folder, ${shown(r.folder)}.` };
    if (r.state === 'finished') return { error: `Run ${r.id} finished, so there is nothing of it to continue.` };
    if (r.state === 'continued') return { error: `Run ${r.id} was continued already${r.continuedBy ? `, by run ${r.continuedBy}` : ''}.` };
    record = r;
  }
  if (isLive(record)) return { error: `Run ${record.id} is still running, in Trimates (pid ${record.pid}).` };
  return { record };
}

// What a continued run takes from the one it continues, in place of a VM: Kerckhoffs' part with each proof
// and each fix that held, where the VM saw each finding, and what a fix run's reproofs compare against.
export type Reuse = { part: PartResult; seen: (SeenLive | undefined)[]; control?: RunRecord['control']; chain: string[] };

// read is what Kerckhoffs found again on this Mac, at the same commit: reuse holds only when it is what the
// record says the run found, so the proof is of these very findings.
// checks: the digest of the project's own checks at this commit, when it has any.
export function reuseProof(read: PartResult, rec: RunRecord, fixing: boolean, checks?: string): Reuse | { why: string } {
  if (!rec.proved) return { why: `run ${rec.id} stopped before the VM had proved anything, so its findings are proved again` };
  if (fixing && !rec.control) return { why: rec.fix ? `run ${rec.id} kept no record of how the app answered before any fix, so the findings are proved again with one` : `run ${rec.id} was report-only, so it kept no record of how the app answered before any fix, and the findings are proved again with one` };
  if (fixing && checks !== undefined && rec.control?.checks?.key !== checks) return { why: `run ${rec.id} kept no record of how the project's own checks ran before any fix, so the findings are proved again with one` };
  const mine = rec.findings.filter((f) => f.inspector === 'kerckhoffs');
  if (read.findings.some((f) => f.print) && mine.some((f) => !f.live && !f.print)) return { why: `run ${rec.id} did not keep what tells its findings apart, so they are proved again` };
  const pool = new Map<string, RecordFinding[]>();
  for (const f of mine.filter((x) => !x.live)) pool.set(findingKey(f), [...(pool.get(findingKey(f)) ?? []), f]);
  const matched: RecordFinding[] = [];
  let fresh = 0;
  for (const f of read.findings) {
    const r = pool.get(findingKey(f))?.shift();
    if (r) matched.push(r);
    else fresh++;
  }
  const gone = [...pool.values()].reduce((n, l) => n + l.length, 0);
  if (fresh || gone) return { why: `the security findings (Kerckhoffs) at ${rec.head.slice(0, 7)} are not the ones run ${rec.id} recorded (${fresh} new, ${gone} gone), so they are proved again` };
  const live = mine.filter((f) => f.live);
  const all = [...matched, ...live];
  const missing = fixing && all.find((f) => f.proof.state === 'proved' && f.fix?.state !== 'fixed' && !f.seen);
  if (missing) return { why: `run ${rec.id} did not keep where the VM saw ${missing.rule}, so the findings are proved again` };
  // Fixes that held come along only with the commits they are in; without them each is tried again.
  const chain = rec.chain ?? [];
  const carried = chain.length > 0 && all.every((f) => f.fix?.state !== 'fixed' || !f.fix.commit || chain.includes(f.fix.commit));
  const withFix = (r: RecordFinding) => (carried && r.fix?.state === 'fixed' ? { fix: { state: 'fixed' as const, ...(r.fix.checked ? { checked: r.fix.checked } : {}) } } : {});
  const findings: ProvedFinding[] = [
    ...read.findings.map((f, i) => ({ ...(matched[i]!.proof.state === 'proved' ? noLongerInDoubt(f, matched[i]!.severity) : f), proof: matched[i]!.proof, ...withFix(matched[i]!) })),
    ...live.map((r): ProvedFinding => ({ inspector: 'kerckhoffs', rule: r.rule, severity: r.severity, file: r.file, ...(r.line ? { line: r.line } : {}), ...(r.print ? { print: r.print } : {}), message: r.message, ...(r.routes ? { routes: r.routes } : {}), proof: r.proof, ...withFix(r) })),
  ];
  const partial = [read.partial, rec.partial].filter(Boolean).join('; ');
  return { part: { ...read, findings, ...(partial ? { partial } : {}) }, seen: all.map((f) => f.seen), ...(rec.control ? { control: rec.control } : {}), chain: carried ? chain : [] };
}

// What a run knows of a finding beyond its result, for the record.
export type FindingTrail = { seen?: SeenLive; live?: boolean; commit?: string; patch?: string; patches?: string[]; reasons?: string[] };

export function recordedFindings(parts: PartResult[], trail: (f: ProvedFinding) => FindingTrail | undefined): RecordFinding[] {
  return parts.flatMap((p) =>
    p.couldntTest
      ? []
      : p.findings.map((f): RecordFinding => {
          const t = trail(f) ?? {};
          const fix: RecordFix | undefined = f.fix && {
            state: f.fix.state,
            attempts: f.fix.state === 'open' ? f.fix.attempts : 0,
            ...(f.fix.state === 'open' ? { reason: f.fix.reason, ...(f.fix.part ? { checked: f.fix.part } : {}) } : f.fix.checked ? { checked: f.fix.checked } : {}),
            ...(t.reasons?.length ? { reasons: t.reasons } : {}),
            ...(t.commit ? { commit: t.commit } : {}),
            ...(t.patch ? { patch: t.patch } : {}),
            ...(t.patches?.length ? { patches: t.patches } : {}),
          };
          const { head: _h, pages: _p, ...design } = f.design ?? { head: '', pages: [], change: '' };
          return { inspector: f.inspector, rule: f.rule, severity: f.severity, ...(f.harm ? { harm: f.harm } : {}), file: f.file, ...(f.line ? { line: f.line } : {}), ...(f.print ? { print: f.print } : {}), ...(f.app !== undefined ? { app: f.app } : {}), message: f.message, ...(f.standsIn ? { standsIn: f.standsIn } : {}), ...(f.routes ? { routes: f.routes } : {}), ...(t.live ? { live: true } : {}), proof: f.proof, ...(t.seen ? { seen: t.seen } : {}), ...(f.counted ? { counted: f.counted } : {}), ...(fix ? { fix } : {}), ...(f.design ? { design } : {}) };
        }),
  );
}
