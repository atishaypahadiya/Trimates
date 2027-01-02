import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PRINT } from '../inspectors/print.js';
import { editsOf, isPath, only, textsOf } from '../inspectors/ready.js';
import { ASKERS, COUNTED, type Finding, MEASURED, MUST, type Must, namedPlaces, type Offer, placesOf, SEVERITIES, type Severity, type Shown, SORTS, type Sort } from '../inspectors/types.js';
import { redact } from '../sandbox/launch.js';
import { oneLine } from '../tools/paths.js';
import { INSPECTORS, type Inspector } from '../ui/theme.js';
import { commitFiles } from './commit-files.js';
import { KEY } from './control.js';
import { isCheck, lockedPlan, type LockPlan } from './lock.js';
import { offerIn, offerTexts, setApart, whyOf } from './offers.js';
import { readBeside } from './ready.js';
import { MAX_FINDINGS, MAX_MESSAGE, MAX_ROUTES, RUN_ID, writePrivate } from './record.js';

// What a check found, in ~/.trimates/runs/<id>/handed.json, for a run that fixes to take up. The run changes code by it,
// so it is read as strictly as a VM's answer: a finding with anything in it that is not known is left out, and counted.
// It says nothing of proof: the run proves each finding again in a VM of its own, and what was seen and the edits only
// guide the fix. One it cannot prove again is treated as found by reading, and never called proved. plan: the requests that
// showed it, from which its lock is made once it is mended; it is held to all a plan in a lock is held to. offer: edits that
// change what the app's users get, never among ready. One that is refused takes every edit of its finding with it.

const FORMAT = 'trimates-handed/1';
const COMMIT = /^([0-9a-f]{40}|[0-9a-f]{64})$/;
const LOOKS = ['by-hand', 'owner-word', 'good-practice'] as const;
const FIELDS = ['inspector', 'rule', 'severity', 'file', 'line', 'print', 'message', 'routes', 'look', 'sort', 'shown', 'cause', 'ready', 'plan', 'offer', 'design'] as const;

export type HandedFinding = { inspector: Inspector; plan?: LockPlan } & Omit<Finding, 'snippet' | 'notRun' | 'closer' | 'dark' | 'on' | 'work'>;
type Refused = { rule: string; file: string; why: string };
export type Handed = { findings: HandedFinding[]; dropped: number; plansRefused?: Refused[]; offersRefused?: Refused[] };

export const handedFile = (home: string, id: string) => join(home, 'runs', id, 'handed.json');

// '' is the top of the repository.
const isRel = (v: unknown): v is string => v === '' || (isPath(v) && v.split('/').every((p) => p !== '' && p !== '.' && p !== '..'));
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const oneOf = <T extends string>(v: unknown, list: readonly T[]): v is T => list.includes(v as T);
const count = (v: unknown, least = 0): v is number => Number.isInteger(v) && (v as number) >= least && (v as number) <= 1_000_000;
const size = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= 100_000;
const status = (v: unknown): v is number => count(v, 100) && v <= 599;
const said = (v: unknown, max: number) => (typeof v === 'string' ? oneLine(v).slice(0, max) : '');
// Narrower than KEY: a query or an escape could spell a sentence out to the fixer.
const ROUTE = /^(?:GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS) \/[\w.~:@*+$()[\]{}/-]{0,150}$/;
const route = (v: unknown): v is string => typeof v === 'string' && ROUTE.test(v);

function shownOf(v: unknown): Shown | undefined {
  const s = obj(v);
  if (s.kind === 'answer') {
    const m = obj(s.must);
    const must = only(m, ['status']) && status(m.status) ? { status: m.status } : only(m, ['is']) && oneOf(m.is, Object.keys(MUST) as Must[]) ? { is: m.is } : undefined;
    if (s.route === undefined) return must && 'is' in must && must.is === 'needs-setting' && only(s, ['kind', 'who', 'came', 'must']) && oneOf(s.who, ASKERS) && (s.came === 'none' || status(s.came)) ? { kind: 'answer', who: s.who, came: s.came, must: { is: must.is } } : undefined;
    return must && only(s, ['kind', 'who', 'route', 'came', 'must']) && oneOf(s.who, ASKERS) && route(s.route) && (s.came === 'none' || status(s.came)) ? { kind: 'answer', who: s.who, route: s.route, came: s.came, must } : undefined;
  }
  if (s.kind === 'count') {
    const at = (x: unknown) => {
      const c = obj(x);
      return only(c, ['rows', 'number']) && count(c.rows) && count(c.number) ? { rows: c.rows, number: c.number } : undefined;
    };
    const [one, many] = [at(s.one), at(s.many)];
    return one && many && many.rows > one.rows && only(s, ['kind', 'route', 'of', 'one', 'many']) && route(s.route) && oneOf(s.of, COUNTED) ? { kind: 'count', route: s.route, of: s.of, one, many } : undefined;
  }
  if (s.kind === 'page') {
    const { scale } = s;
    return only(s, ['kind', 'what', 'value', 'scale']) && oneOf(s.what, MEASURED) && size(s.value) && Array.isArray(scale) && scale.length > 0 && scale.length <= 60 && scale.every(size) ? { kind: 'page', what: s.what, value: s.value, scale } : undefined;
  }
  return undefined;
}

function causeOf(v: unknown): Finding['cause'] {
  const c = obj(v);
  return only(c, ['file', 'line']) && c.file !== '' && isRel(c.file) && count(c.line, 1) ? { file: c.file, line: c.line } : undefined;
}

function readyOf(v: unknown): Finding['ready'] {
  const edits = editsOf(v);
  return edits?.every((e) => 'create' in e || e.was) ? edits : undefined;
}

// None of the model's words on the way, and nothing more judged here: the reader refuses it, and tells.
function planText(v: unknown): string | undefined {
  if (v === undefined) return undefined;
  const { claim: _claim, at: _at, partly: _partly, ...plan } = obj(v);
  return JSON.stringify(plan);
}

// The design check says apart which of its edits are on offer, and no run puts either in.
const bringsBoth = (inspector: Inspector) => inspector === 'itten';

function designOf(v: unknown): Finding['design'] {
  const d = obj(v);
  const [head, change, rest, unready] = [said(d.head, 200), said(d.change, 400), said(d.rest, 400), said(d.unready, 400)];
  if (!only(d, ['head', 'change', 'pages', 'rest', 'unready', 'places', 'mends', 'leaves']) || !head || !Array.isArray(d.pages) || d.pages.length > MAX_ROUTES || !d.pages.every((p) => typeof p === 'string')) return undefined;
  return { head, change, pages: d.pages.map((p) => said(p, 300)), ...(rest ? { rest } : {}), ...(unready ? { unready } : {}), ...(placesOf(d.places) ? { places: placesOf(d.places)! } : {}), ...namedPlaces(d) };
}

function offerOf(v: unknown, f: HandedFinding): { offer: Offer } | { refused: string } {
  if (f.ready && !bringsBoth(f.inspector)) return { refused: 'it brings edits of a fix too, so which are offered cannot be told' };
  const read = offerIn(v);
  return 'refused' in read || readyOf(read.offer.edits) ? read : { refused: 'what stood where its edits go is not known' };
}

function findingOf(v: unknown): HandedFinding | undefined {
  const f = obj(v);
  const [rule, file] = [said(f.rule, 200), said(f.file, 500)];
  if (!only(f, FIELDS) || !oneOf(f.inspector, Object.keys(INSPECTORS) as Inspector[]) || !oneOf(f.severity, SEVERITIES) || !rule || !file || typeof f.message !== 'string') return undefined;
  if (f.line !== undefined && !count(f.line, 1)) return undefined;
  if (f.print !== undefined && !(typeof f.print === 'string' && PRINT.test(f.print))) return undefined;
  if (f.routes !== undefined && !(Array.isArray(f.routes) && f.routes.length <= MAX_ROUTES && f.routes.every((r) => typeof r === 'string' && KEY.test(r)))) return undefined;
  if (f.look !== undefined && !oneOf(f.look, LOOKS)) return undefined;
  if (f.sort !== undefined && !oneOf(f.sort, SORTS)) return undefined;
  const [shown, cause, ready, design] = [shownOf(f.shown), causeOf(f.cause), readyOf(f.ready), designOf(f.design)];
  if ((f.design !== undefined && !design) || (f.shown !== undefined && !shown) || (f.cause !== undefined && !cause) || (f.ready !== undefined && !ready)) return undefined;
  return {
    inspector: f.inspector,
    rule,
    severity: f.severity as Severity,
    file,
    ...(f.line !== undefined ? { line: f.line as number } : {}),
    ...(f.print !== undefined ? { print: f.print as string } : {}),
    message: said(f.message, MAX_MESSAGE),
    ...(f.routes !== undefined ? { routes: f.routes as string[] } : {}),
    ...(f.look !== undefined ? { look: f.look } : {}),
    ...(f.sort !== undefined ? { sort: f.sort as Sort } : {}),
    ...(shown ? { shown } : {}),
    ...(cause ? { cause } : {}),
    ...(ready ? { ready } : {}),
    ...(design ? { design } : {}),
  };
}

// rel: the inspected folder in repo, which the findings' files are relative to. hide takes the project's secrets out of a
// text. What stood beside each edit is read here from the commit itself; edits that cannot be placed there, or that
// hold a secret, are left out and their finding is kept. dropped: the findings that are not in the file.
export function writeHanded(home: string, id: string, found: { commit: string; repo: string; rel: string; findings: HandedFinding[] }, hide: (s: string) => string, env: NodeJS.ProcessEnv): { written: number; dropped: number } | { error: string } {
  if (!RUN_ID.test(id)) return { error: `${oneLine(id).slice(0, 40)} is not a run id` };
  if (!isRel(found.rel)) return { error: `${oneLine(found.rel).slice(0, 40)} is not a folder in the repository` };
  const files = commitFiles(found.repo, found.commit);
  if (!COMMIT.test(found.commit) || !files) return { error: `${oneLine(found.commit).slice(0, 40)} is not a commit git could read` };
  const clean = (s: string) => redact(hide(s), env);
  // A check that did not run is no finding to mend.
  // Edits beside an offer may be the offered ones, so they are not written as those of a fix.
  const problems = found.findings.filter((f) => !(f as Finding).notRun).map(({ ready, ...f }) => (ready && (!f.offer || bringsBoth(f.inspector)) ? { ...f, ready } : f));
  const besides = readBeside(problems, files, found.rel) as HandedFinding[];
  const findings = besides.flatMap((f) => {
    const { inspector, severity, line, print, look, sort, shown, cause, ready, offer, design } = f;
    const routes = f.routes?.filter((r) => KEY.test(r)).slice(0, MAX_ROUTES);
    const found = findingOf({ inspector, severity, rule: clean(f.rule), file: clean(f.file), message: clean(f.message), ...(line !== undefined ? { line } : {}), ...(print !== undefined ? { print } : {}), ...(routes?.length ? { routes } : {}), ...(look ? { look } : {}), ...(sort ? { sort } : {}), ...(shown ? { shown } : {}), ...(cause ? { cause } : {}), ...(ready && textsOf(ready).every((t) => clean(t) === t) ? { ready } : {}), ...(design ? { design: { head: clean(design.head), change: clean(design.change), pages: design.pages.map(clean), ...(design.rest ? { rest: clean(design.rest) } : {}), ...(design.unready ? { unready: clean(design.unready) } : {}) } } : {}) });
    const plan = found && planText(f.plan);
    return found ? [{ ...found, ...(plan && clean(plan) === plan ? { plan: JSON.parse(plan) as LockPlan } : {}), ...(offer && offerTexts(offer).every((t) => clean(t) === t) ? { offer: { changes: offer.changes, why: offer.why ?? whyOf(f, clean), may: offer.may.map(({ route, part }) => ({ route, part })), edits: offer.edits } } : {}) }] : [];
  }).slice(0, MAX_FINDINGS);
  const error = writePrivate(home, id, 'handed.json', JSON.stringify({ format: FORMAT, commit: found.commit, rel: found.rel, findings }));
  return error ? { error } : { written: findings.length, dropped: problems.length - findings.length };
}

// rel: the folder this run is on, as writeHanded has it. A plan that is refused leaves its finding as it is, and is told.
export async function readHanded(home: string, id: string, commit: string, rel: string): Promise<Handed | { error: string }> {
  if (!RUN_ID.test(id)) return { error: `${oneLine(id).slice(0, 40)} is not a run id` };
  let text: string;
  try {
    text = readFileSync(handedFile(home, id), 'utf8');
  } catch {
    return { error: `run ${id} handed no findings over` };
  }
  let r: Record<string, unknown>;
  try {
    r = obj(JSON.parse(text));
  } catch {
    r = {};
  }
  if (r.format !== FORMAT || !only(r, ['format', 'commit', 'rel', 'findings']) || typeof r.commit !== 'string' || !COMMIT.test(r.commit) || !isRel(r.rel) || !Array.isArray(r.findings)) return { error: `what run ${id} handed over could not be read` };
  if (r.commit !== commit) return { error: `what run ${id} handed over was found at ${r.commit.slice(0, 7)}, not at ${oneLine(commit).slice(0, 7)}` };
  if (r.rel !== rel) return { error: `what run ${id} handed over was found in another folder, ${r.rel || 'the top of the repository'}` };
  const findings: HandedFinding[] = [];
  const plansRefused: Refused[] = [];
  const offersRefused: Refused[] = [];
  for (const v of r.findings.slice(0, MAX_FINDINGS)) {
    const f = findingOf(v);
    if (!f) continue;
    const given = obj(v).plan;
    const plan = given === undefined ? undefined : isCheck(f.rule) ? await lockedPlan(given, f.rule) : { refused: 'its check has no plain name' };
    if (plan && 'refused' in plan) plansRefused.push({ rule: f.rule, file: f.file, why: plan.refused });
    const whole: HandedFinding = plan && 'plan' in plan ? { ...f, plan: plan.plan } : f;
    const said = obj(v).offer === undefined ? undefined : offerOf(obj(v).offer, f);
    if (said && 'refused' in said) {
      offersRefused.push({ rule: f.rule, file: f.file, why: said.refused });
      const { ready: _, ...left } = whole;
      findings.push(left);
    } else findings.push(said ? { ...whole, offer: said.offer } : setApart(whole.inspector, whole));
  }
  return { findings, dropped: r.findings.length - findings.length, ...(plansRefused.length ? { plansRefused } : {}), ...(offersRefused.length ? { offersRefused } : {}) };
}
