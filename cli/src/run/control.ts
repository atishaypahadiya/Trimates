import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type Finding, type PlacesSaid, placesOf, type RoutesFollowed, type ToldEdit } from '../inspectors/types.js';
import { type Inspector } from '../ui/theme.js';
import { againSaid, type CountedAgain } from './count-again.js';
import { type Sizes, sizesSaid } from './sizes.js';
import { type Load, MAX_LOADS, MAX_USES, type Use, type UseKind, USE_KINDS } from './page-loads.js';

// The positive control (vmrun/guest/control.mjs): a fix holds only when the probe ran its check where the
// finding was and saw nothing, and every route Trimates has an ordinary request for still answers it as it
// did before, each page's own scripts and stylesheets included.
// This side decides which requests are ordinary, reads what the VM said of them, and judges it. What the VM
// writes is data from a machine that ran someone else's code: it is read field by field, and only statuses,
// counts, digests and names from fixed lists are kept, so nothing the app served reaches a prompt or a PR.

export type ControlRequest = { method: string; path: string; body?: Record<string, unknown> };
// What the app's code loads from other origins, as the VM checks each page's policy against it: by position, so
// the VM never sends back the address or the file.
type VmLoad = { kind: Load['kind']; url?: string; path?: string[]; tag?: true };
// uses: what the code does that a policy forbids with no address, by position too.
export type ControlInput = { mode: 'baseline'; salt: string; requests: ControlRequest[]; loads?: VmLoad[]; sizes?: true } | { mode: 'compare'; salt: string; requests: ControlRequest[]; baseline: Baselines; loads?: VmLoad[]; uses?: { what: UseKind }[]; sizes?: true };

// values: a digest of all the answer says, kept when it was the same twice; rows: the most items in one list of a JSON answer.
type Shape = { status: number; whole?: string; values?: string; rows?: number; type?: string; location?: string; keys?: string; title?: string; forms?: number; scripts?: number; links?: number; body?: boolean; cookies?: string[]; blocked?: string[]; loads?: number[]; uses?: number[]; loose?: Loose[]; policy?: boolean; failing?: string[]; unchecked?: string[] };
type NoBaseline = { none: 'unreachable' | 'unreached' | 'unsteady' | 'status'; status?: number[] };
export type Baselines = Record<string, Shape | NoBaseline>;

const FEATURES = ['status', 'type', 'location', 'keys', 'title', 'forms', 'scripts', 'links', 'body', 'cookies'] as const;
type Feature = (typeof FEATURES)[number];
const KINDS = ['inline script', 'script', 'event handler', 'inline style', 'stylesheet', 'style attribute'] as const;
const DIRECTIVES = ['script-src-elem', 'script-src', 'script-src-attr', 'style-src-elem', 'style-src', 'style-src-attr', 'worker-src', 'child-src', 'frame-src', 'connect-src', 'img-src', 'font-src', 'default-src'] as const;
type Directive = (typeof DIRECTIVES)[number];
type Blocked = { kind: (typeof KINDS)[number]; directive: Directive };
// One of the code's loads, by its position in the control's list, that the page's policy now blocks.
type LoadBlocked = { index: number; directive: Directive };
// One of the page's own files that no longer loads: its kind, its status, and whether its type was right.
type FileFailed = { kind: 'script' | 'stylesheet'; status: number; type: boolean };
// unloaded: a page whose baseline recorded nothing of the code's loads, so they could not be compared; uses and
// unused, the same for what the code does with no address.
// loosened: what the page's policy now allows of scripts that it did not before the fix.
// values: whether the answer still says the same, in the same order. A copy that makes up ids as it starts says another
// thing with no fault, so it breaks only a fix that must leave the answer as it was.
export type Change = { status: [number, number]; changed: Feature[]; values?: 'same' | 'other'; blocked?: Blocked[]; loads?: LoadBlocked[]; unloaded?: true; uses?: LoadBlocked[]; unused?: true; loosened?: Loose[]; files?: FileFailed[] } | { unreachable: true };
export const LOOSE = ['unsafe-eval', 'unsafe-inline', 'unsafe-inline-attr', 'data-script', 'blob-script', 'wildcard-script', 'no-script-src', 'no-policy', 'not-compared'] as const;
export type Loose = (typeof LOOSE)[number];
export type Changes = Record<string, Change>;

// A route as the control names one: a method and a path with nothing in it to fill.
export const KEY = /^(GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS) \/[\x21-\x7e]{0,200}$/;
// The sign-in routes Kerckhoffs' rate-limit probe sends wrong passwords to (checks/live.js, AUTH_PATH).
const SIGN_IN = /(?:^|\/)(?:log-?in|sign-?in|sign-?up|register|session|sessions|token|otp|verify|magic-?link|password|reset|forgot)(?:\/|$)/i;
// An address that cannot exist, so no account is ever locked by the control's attempt.
export const WRONG_SIGN_IN = { email: 'trimates-control@example.invalid', username: 'trimates-control', password: 'trimates-control-wrong-password' };

// Checks whose fix changes what a signed-in caller gets. Trimates does not sign in to the copy (the probe runs
// with no account there), so it cannot show such a fix leaves the app working.
const SIGNED_IN = new Set(['object-ownership', 'mass-assignment', 'client-derived-value', 'input-bounds', 'csrf', 'unauthenticated-write']);
// A fix to served-dotfiles is meant to change its own route's answer (to 404 or 403): only / is compared.
const OWN_ANSWER_CHANGES = new Set(['served-dotfiles']);
const HOME = 'GET /';
// The routes one VM sends an ordinary request to, as control.mjs caps them (MAX_REQUESTS).
export const MAX_ROUTES = 60;
// The routes one finding is kept on: past these it is not known where all of it is.
export const MAX_ENDPOINTS = 2000;
// Of those, the ones the proving VM asks before the probe; the rest of the cap is for the pages the probe names.
const BEFORE_PROBE = 40;

export const newSalt = () => randomBytes(16).toString('hex');

export const isBeside = (v: unknown): v is Beside => {
  const b = record(v);
  return typeof b.route === 'string' && KEY.test(b.route) && FEATURES.includes(b.part as Feature);
};
const record = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const status = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 100 && (v as number) <= 599;
const hex = (v: unknown) => typeof v === 'string' && /^[0-9a-f]{16}$/.test(v);
const count = (v: unknown) => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 1_000_000;

// The example bodies the brief gives, by route: the ordinary request for a write route that is not a sign-in.
export function briefExamples(folder: string): Map<string, Record<string, unknown>> {
  const out = new Map<string, Record<string, unknown>>();
  let brief: unknown;
  try {
    brief = JSON.parse(readFileSync(join(folder, 'kerckhoffs.brief.json'), 'utf8'));
  } catch {
    return out;
  }
  for (const [key, ex] of Object.entries(record(record(record(brief).live).examples)).slice(0, 50)) {
    const body = record(ex).body;
    if (/^(POST|PUT|PATCH) \/[\x21-\x7e]{0,200}$/.test(key) && body && typeof body === 'object' && !Array.isArray(body) && JSON.stringify(body).length <= 16_384) out.set(key, body as Record<string, unknown>);
  }
  return out;
}

// Why a route has no ordinary request or no baseline, counted for the pull request.
export type Left = 'parameter' | 'example' | 'route' | 'cap' | 'unsteady' | 'status' | 'unreachable' | 'unreached';
type Why = { why: string; hint: string; left?: Left };
const NOTHING_YET = 'nothing can be added for it yet';

// The ordinary request for one route, or why there is none and what would give it one.
export function ordinary(route: string, examples: Map<string, Record<string, unknown>>): { request: ControlRequest; signIn: boolean } | Why {
  if (!KEY.test(route)) return { why: `${route.slice(0, 80)} is not a route Trimates can send to`, hint: NOTHING_YET, left: 'route' };
  const [method, path] = [route.slice(0, route.indexOf(' ')), route.slice(route.indexOf(' ') + 1)];
  if (/[:*?#[\]{}]/.test(path)) return { why: `${route} has a parameter in its path, and Trimates has no ordinary request for it`, hint: `${NOTHING_YET}: Trimates does not fill path parameters yet`, left: 'parameter' };
  if (method === 'GET' || method === 'HEAD') return { request: { method, path }, signIn: false };
  if (method === 'POST' && SIGN_IN.test(path)) return { request: { method, path, body: WRONG_SIGN_IN }, signIn: true };
  const body = examples.get(route);
  if (body) return { request: { method, path, body }, signIn: false };
  return { why: `Trimates has no ordinary request for ${route}`, hint: `add an example request for ${route} to live.examples in kerckhoffs.brief.json`, left: 'example' };
}

// The routes a Kerckhoffs report says the code shows (kerckhoffs.routes), as control keys.
export function routesOf(report: string | undefined): string[] {
  if (!report) return [];
  let r: unknown;
  try {
    r = JSON.parse(report);
  } catch {
    return [];
  }
  const listed = record(record(r).kerckhoffs).routes;
  if (!Array.isArray(listed)) return [];
  return [...new Set(listed.slice(0, 500).map((x) => `${record(x).method} ${record(x).path}`).filter((k) => KEY.test(k)))];
}

// How many routes the report lists, or undefined for one that does not say.
export function routeCount(report: string | undefined): number | undefined {
  try {
    const { routes: listed, routesTotal } = record(record(JSON.parse(report ?? '')).kerckhoffs);
    if (Number.isSafeInteger(routesTotal) && (routesTotal as number) > 0) return routesTotal as number;
    return Array.isArray(listed) ? new Set(listed.map((x) => `${record(x).method} ${record(x).path}`)).size : undefined;
  } catch {
    return undefined;
  }
}

// The routes written in the code with no one address to ask, 0 where the report names none.
export function apartOf(report: string | undefined): number {
  try {
    const { routesApart } = record(record(JSON.parse(report ?? '')).kerckhoffs);
    return Number.isSafeInteger(routesApart) && (routesApart as number) > 0 ? (routesApart as number) : 0;
  } catch {
    return 0;
  }
}

export function followedOf(report: string | undefined): RoutesFollowed | undefined {
  try {
    const { of, toTheEnd, withDoubt } = record(record(record(JSON.parse(report ?? '')).kerckhoffs).routesFollowed) as RoutesFollowed;
    return [of, toTheEnd, withDoubt].every((n) => Number.isSafeInteger(n) && n >= 0) && withDoubt <= toTheEnd && toTheEnd <= of ? { of, toTheEnd, withDoubt } : undefined;
  } catch {
    return undefined;
  }
}

// The top of a report says how much of the app was looked at: no problem on no routes is not a good result, and
// neither is none on routes that were not followed.
export function routesSaid(n: number, followed?: RoutesFollowed, apart = 0): string {
  if (!n && apart) return `It saw ${apart} route${apart === 1 ? '' : 's'} in the code, and no address it could ask ${apart === 1 ? 'it' : 'them'} at. There may be more that it can’t see.`;
  if (!n) return 'It saw no routes in the code, so if this app answers requests, none of them was checked.';
  const seen = `It saw ${n} route${n === 1 ? '' : 's'} in the code`;
  const more = `${apart ? `${apart} more ${apart === 1 ? 'has' : 'have'} no address it could ask. ` : ''}There may be more that it can’t see.`;
  if (!followed?.of) return `${seen}. How far it could follow ${n === 1 ? 'it' : 'them'} isn’t known. ${more}`;
  const { of, toTheEnd, withDoubt } = followed;
  const doubt = withDoubt ? `, ${withDoubt === toTheEnd ? (withDoubt === 1 ? '' : 'each ') : `${withDoubt} of those `}with a step it couldn’t read in full` : '';
  return `${seen} and followed ${toTheEnd === n ? (n === 1 ? 'it' : 'all of them') : toTheEnd || 'none'} to the end${doubt}.${of < n ? ` How far it could follow ${n - of} of them isn’t known.` : ''} ${more}`;
}

// A served-dotfiles fix is meant to change its own routes' answers (to 404 or 403), so they are never compared.
export const ownAnswers = (findings: Finding[]) => new Set(findings.filter((f) => OWN_ANSWER_CHANGES.has(f.rule)).flatMap((f) => f.routes ?? (KEY.test(f.file) ? [f.file] : [])));

// The proving VM's control: /, the routes the findings name, then every other route the code shows, each with
// an ordinary request, sent twice before the probe; and the routes left out, with why.
const forVm = (loads: Load[]): VmLoad[] => loads.slice(0, MAX_LOADS).map(({ kind, url, path, tag }) => ({ kind, ...(url ? { url } : {}), ...(path ? { path } : {}), ...(tag && kind === 'script' ? { tag } : {}) }));

export function provingControl(findings: Finding[], routes: string[], examples: Map<string, Record<string, unknown>>, salt: string, loads: Load[] = []): { input: ControlInput; left: Left[] } {
  const skip = ownAnswers(findings);
  const named = findings.flatMap((f) => f.routes ?? (KEY.test(f.file) ? [f.file] : []));
  const requests = new Map<string, ControlRequest>();
  const left: Left[] = [];
  for (const r of new Set([HOME, ...named, ...routes])) {
    if (skip.has(r)) continue;
    const o = ordinary(r, examples);
    if (!('request' in o)) left.push(o.left ?? 'route');
    else if (requests.size >= BEFORE_PROBE) left.push('cap');
    else requests.set(r, o.request);
  }
  return { input: { mode: 'baseline', salt, requests: [...requests.values()], ...(loads.length ? { loads: forVm(loads) } : {}) }, left };
}

function readAnswers(json: string | undefined, mode: string): Record<string, unknown> | undefined {
  if (!json) return undefined;
  let r: Record<string, unknown>;
  try {
    r = record(JSON.parse(json));
  } catch {
    return undefined;
  }
  if (r.format !== 'trimates-control/1' || r.mode !== mode) return undefined;
  return Object.fromEntries(Object.entries(record(r.answers)).filter(([k]) => KEY.test(k)).slice(0, 100));
}

export function readBaselines(json: string | undefined): Baselines | undefined {
  const answers = readAnswers(json, 'baseline');
  if (!answers) return undefined;
  const out: Baselines = {};
  for (const [key, v] of Object.entries(answers)) {
    const a = record(v);
    if (a.none === 'unreachable' || a.none === 'unreached' || a.none === 'unsteady' || a.none === 'status') {
      const s = Array.isArray(a.status) ? (a.status.filter(status) as number[]).slice(0, 2) : [];
      out[key] = { none: a.none, ...(s.length ? { status: s } : {}) };
      continue;
    }
    if (!status(a.status)) continue;
    const shape: Shape = { status: a.status };
    for (const k of ['type', 'location', 'keys', 'title'] as const) if (hex(a[k])) shape[k] = a[k] as string;
    for (const k of ['forms', 'scripts', 'links'] as const) if (count(a[k])) shape[k] = a[k] as number;
    if (typeof a.body === 'boolean') shape.body = a.body;
    if (hex(a.whole)) shape.whole = a.whole as string;
    if (hex(a.values)) shape.values = a.values as string;
    if (count(a.rows)) shape.rows = a.rows as number;
    if (Array.isArray(a.cookies) && a.cookies.length <= 50 && a.cookies.every(hex)) shape.cookies = a.cookies as string[];
    if (Array.isArray(a.blocked) && a.blocked.length <= 400 && a.blocked.every(hex)) shape.blocked = a.blocked as string[];
    if (Array.isArray(a.loads) && a.loads.length <= MAX_LOADS && a.loads.every((n) => Number.isInteger(n) && n >= 0 && n < MAX_LOADS)) shape.loads = a.loads as number[];
    if (Array.isArray(a.uses) && a.uses.length <= MAX_USES && a.uses.every((n) => Number.isInteger(n) && n >= 0 && n < MAX_USES)) shape.uses = a.uses as number[];
    if (Array.isArray(a.loose) && a.loose.every((x) => LOOSE.includes(x as Loose))) shape.loose = [...new Set(a.loose as Loose[])];
    if (typeof a.policy === 'boolean') shape.policy = a.policy;
    if (Array.isArray(a.failing) && a.failing.length <= 400 && a.failing.every(hex)) shape.failing = a.failing as string[];
    if (Array.isArray(a.unchecked) && a.unchecked.length <= 400 && a.unchecked.every(hex)) shape.unchecked = a.unchecked as string[];
    out[key] = shape;
  }
  return out;
}

export function readChanges(json: string | undefined): Changes | undefined {
  const answers = readAnswers(json, 'compare');
  if (!answers) return undefined;
  const out: Changes = {};
  for (const [key, v] of Object.entries(answers)) {
    const a = record(v);
    if (a.unreachable === true) {
      out[key] = { unreachable: true };
      continue;
    }
    if (!Array.isArray(a.status) || a.status.length !== 2 || !a.status.every(status) || !Array.isArray(a.changed)) continue;
    const changed = a.changed.filter((c): c is Feature => FEATURES.includes(c as Feature));
    const blocked = (Array.isArray(a.blocked) ? a.blocked : []).slice(0, 20).flatMap((b) => {
      const x = record(b);
      return KINDS.includes(x.kind as Blocked['kind']) && DIRECTIVES.includes(x.directive as Blocked['directive']) ? [{ kind: x.kind, directive: x.directive } as Blocked] : [];
    });
    const files = (Array.isArray(a.files) ? a.files : []).slice(0, 10).flatMap((f) => {
      const x = record(f);
      return (x.kind === 'script' || x.kind === 'stylesheet') && (x.status === 0 || status(x.status)) && typeof x.type === 'boolean' ? [{ kind: x.kind, status: x.status as number, type: x.type } as FileFailed] : [];
    });
    const loads = (Array.isArray(a.loads) ? a.loads : []).slice(0, MAX_LOADS).flatMap((b) => {
      const x = record(b);
      return Number.isInteger(x.index) && (x.index as number) >= 0 && (x.index as number) < MAX_LOADS && DIRECTIVES.includes(x.directive as Directive) ? [{ index: x.index as number, directive: x.directive as Directive }] : [];
    });
    const uses = (Array.isArray(a.uses) ? a.uses : []).slice(0, MAX_USES).flatMap((b) => {
      const x = record(b);
      return Number.isInteger(x.index) && (x.index as number) >= 0 && (x.index as number) < MAX_USES && DIRECTIVES.includes(x.directive as Directive) ? [{ index: x.index as number, directive: x.directive as Directive }] : [];
    });
    const loosened = [...new Set((Array.isArray(a.loosened) ? a.loosened : []).filter((x): x is Loose => LOOSE.includes(x as Loose)))];
    out[key] = { status: [a.status[0] as number, a.status[1] as number], changed, ...(a.values === 'same' || a.values === 'other' ? { values: a.values } : {}), ...(blocked.length ? { blocked } : {}), ...(loads.length ? { loads } : {}), ...(a.unloaded === true ? { unloaded: true as const } : {}), ...(uses.length ? { uses } : {}), ...(a.unused === true ? { unused: true as const } : {}), ...(loosened.length ? { loosened } : {}), ...(files.length ? { files } : {}) };
  }
  return out;
}

// What the code of before the fix and the code with it answered on one database (vmrun/guest/carry.mjs), or why both were
// not asked there. ran: the old code started on that database all the same, and may have kept an answer there. An account made on the old code and asked for again on the new one has its place beside answers.
export type Carried = { ready: true; answers: Record<string, { status: [number, number]; values: 'same' | 'other'; rows?: number }> } | { ready: false; needs: string; ran: boolean };
const NOT_CARRIED: Record<string, string> = {
  nothing: 'the fix changes no file',
  'no-commit': 'the code of before the fix was not in the copy',
  settings: 'the fix changes a settings file',
  manifest: 'the fix changes a package.json, a lock file or what else decides the install',
  schema: 'the fix changes a schema, a migration or a seed',
  link: 'the fix changes a link or a submodule',
  'kept-answers': 'the app uses Redis, which could give an answer of the old code again',
  writes: 'asking it writes',
  unread: 'nothing told whether asking it writes',
  left: 'the old code left files in a temporary folder that could not be taken away',
  outside: "its build can write outside the project's folder",
  'install-builds': "its install runs a script of the project's own, which can build the code",
  time: 'the VM had too little time left for it',
  room: 'the VM had too little disk left for it',
  build: 'the app did not build both with the fix and without it',
  start: 'the code of before the fix did not start there',
  asked: 'the route could not be asked there',
  'not-its-code': 'the files that ran were not those of the two commits',
  'own-code': 'the app writes to a file that the fix changes',
  'not-carried-over': 'what the old code wrote could not be put beside the new',
  'still-running': 'the old code did not stop',
  port: 'the app answered on another port after the fix',
  'other-settings': 'the app needed other settings after the fix',
  failed: 'a step of its own failed',
};
export function readCarried(json: string | undefined): Carried | undefined {
  let r: Record<string, unknown>;
  try {
    r = record(JSON.parse(json ?? ''));
  } catch {
    return undefined;
  }
  if (r.format !== 'trimates-control/1' || r.mode !== 'compare' || r.carried === undefined) return undefined;
  const c = record(r.carried);
  const ran = c.ran !== false;
  if (c.ready !== true) return { ready: false, ran, needs: typeof c.needs === 'string' && Object.hasOwn(NOT_CARRIED, c.needs) ? NOT_CARRIED[c.needs]! : 'the VM did not say why in words Trimates knows' };
  // Whose code stood there before each start. The same twice would always give the same answers.
  if (!Array.isArray(c.code) || c.code.length !== 2 || c.code[0] !== 'old' || c.code[1] !== 'new') return { ready: false, ran, needs: NOT_CARRIED['not-its-code']! };
  const answers: Extract<Carried, { ready: true }>['answers'] = {};
  for (const [key, v] of Object.entries(record(c.answers)).slice(0, 100)) {
    const a = record(v);
    if (!KEY.test(key) || !Array.isArray(a.status) || a.status.length !== 2 || !a.status.every(status) || !Array.isArray(a.changed) || (a.values !== 'same' && a.values !== 'other')) continue;
    answers[key] = { status: a.status as [number, number], values: a.changed.length ? 'other' : a.values, ...(count(a.rows) ? { rows: a.rows as number } : {}) };
  }
  return { ready: true, answers };
}

// How many of the pages' own scripts and stylesheets one comparison checked, how many had already failed before
// the fix, and how many it never checked. The VM writes it only once it asked every route.
export type FileCounts = { checked: number; before: number; unchecked: number };
export function readFileCounts(json: string | undefined): FileCounts | undefined {
  let r: Record<string, unknown>;
  try {
    r = record(JSON.parse(json ?? ''));
  } catch {
    return undefined;
  }
  if (r.format !== 'trimates-control/1' || r.mode !== 'compare') return undefined;
  const f = record(r.files);
  const n = (v: unknown) => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 10_000;
  return n(f.checked) && n(f.before) && n(f.unchecked) ? { checked: f.checked as number, before: f.before as number, unchecked: f.unchecked as number } : undefined;
}

// The routes every reprove VM compares, whatever the findings: each one with an ordinary request and a
// baseline from the proving VM, and how many were left out, by why.
// loads: what the app's code loads from other origins, which every page's policy is checked against.
// unread: why not everything the app ships was read, which leaves a fix that writes a policy to be checked.
export type Compared = { targets: string[]; requests: ControlRequest[]; signIns: string[]; pages: boolean; left: { left: Left; count: number }[]; loads?: Load[]; uses?: Use[]; unread?: string[]; refused?: number };

export function comparedSet(baselines: Baselines | undefined, leftBefore: Left[], examples: Map<string, Record<string, unknown>>, skip: Set<string>, loads: Load[] = [], unread: string[] = [], uses: Use[] = []): Compared {
  const targets: string[] = [];
  const requests: ControlRequest[] = [];
  const signIns: string[] = [];
  const left = [...leftBefore];
  for (const [route, was] of Object.entries(baselines ?? {})) {
    if (skip.has(route)) continue;
    const o = ordinary(route, examples);
    if (!('request' in o)) left.push(o.left ?? 'route');
    else if ('none' in was) left.push(was.none);
    else if (targets.length >= MAX_ROUTES) left.push('cap');
    else {
      targets.push(route);
      requests.push(o.request);
      if (o.signIn) signIns.push(route);
    }
  }
  const counts = new Map<Left, number>();
  for (const l of left) counts.set(l, (counts.get(l) ?? 0) + 1);
  const pages = targets.some((t) => Array.isArray((baselines![t] as Shape).blocked));
  const refused = targets.filter((t) => {
    const b = baselines?.[t];
    return !signIns.includes(t) && !!b && !('none' in b) && isRefusal(b.status);
  }).length;
  return { targets, requests, signIns, pages, ...(refused ? { refused } : {}), left: [...counts].map(([l, count]) => ({ left: l, count })), ...(loads.length ? { loads: loads.slice(0, MAX_LOADS) } : {}), ...(uses.length ? { uses: uses.slice(0, MAX_USES) } : {}), ...(unread.length ? { unread } : {}) };
}

// What a fix to one finding is checked by: the routes the probe must have run its check on, and the routes it
// owns, whose change is blamed on it alone. Every other route is in the compared set, checked for all.
// alike: routes that answered with the same body as an earlier one before any fix, said once.
// may: what a change made for the finding may alter besides, declared before it is tried; anything else that differs
// breaks it.
export type Plan = { routes: string[]; owned: string[]; signIns: string[]; alike?: string[]; may?: Beside[] };
// A part of a route's answer.
export type Beside = { route: string; part: Feature };

// Decided before the agent runs: a finding with no baseline is not sent to it, and the reason says what
// would make it testable.
export function planFor(rule: string, proved: string[] | undefined, baselines: Baselines | undefined, examples: Map<string, Record<string, unknown>>, compared: Compared): Plan | Why {
  if (SIGNED_IN.has(rule)) return { why: `a fix to ${rule} changes what a signed-in caller gets, and Trimates does not sign in to the copy in the VM, so it could not tell whether the app still works after one`, hint: NOTHING_YET };
  if (!baselines) return { why: 'the copy in the VM recorded no ordinary answers before any fix', hint: 'run it again' };
  // A fix judged on some of the routes a finding was proved on would be called fixed while the rest still show it.
  if (!proved) return { why: 'the report that proved it does not give every route it is on, so a fix could not be checked on all of them', hint: NOTHING_YET };
  const odd = proved.filter((r) => !KEY.test(r)).length;
  if (odd) return { why: `it was proved on ${odd === 1 ? 'a route' : `${odd} routes`} Trimates cannot send a request to, so a fix could not be checked there`, hint: NOTHING_YET };
  const routes = proved;
  // Paths that answered with the same body before any fix, as a dev server that serves its page for every path
  // gives: all are still checked, since their headers can differ, but what is said counts them once.
  const bodies = new Set<string>();
  const alike = routes.filter((r) => {
    const b = baselines[r];
    if (!b || 'none' in b || b.whole === undefined) return false;
    // One that refused is kept, whatever its body: what it refused is left to check.
    if (isRefusal(b.status)) return false;
    if (bodies.has(b.whole)) return true;
    bodies.add(b.whole);
    return false;
  });
  if (!routes.length) return { why: "the report that proved it does not say which route it is on, so there is nothing to compare a fix's answer with", hint: NOTHING_YET };
  const owned = OWN_ANSWER_CHANGES.has(rule) ? [] : routes;
  for (const t of [...owned, HOME]) {
    if (compared.targets.includes(t)) continue;
    const o = ordinary(t, examples);
    if (!('request' in o)) return o;
    const was = baselines[t];
    if (!was || !('none' in was)) return { why: `the copy in the VM recorded no ordinary answer of ${t} before any fix`, hint: t === HOME ? 'run it again' : NOTHING_YET };
    const s = was.status ?? [];
    if (was.none === 'status') return { why: `${t} answered ${s[0]} to ${o.signIn ? 'a sign-in with a wrong password' : 'an ordinary request'} in the copy before any fix, so no fix could be shown to leave it working`, hint: `make ${t} answer ${o.signIn ? 'a wrong password' : 'an ordinary request'} with something other than ${s[0]} in a fresh copy` };
    if (was.none === 'unsteady') return { why: `${t} answered the same ordinary request ${s[0]} and then ${s[1]} in the copy before any fix`, hint: `${t} must answer the same request the same way twice` };
    if (was.none === 'unreached') return { why: `the copy in the VM ran out of time before it asked ${t}, before any fix`, hint: 'run it again' };
    return { why: `${t} gave no answer to an ordinary request in the copy before any fix`, hint: `make ${t} answer within 10 seconds in a fresh copy` };
  }
  return { routes, owned, signIns: owned.filter((t) => compared.signIns.includes(t)), ...(alike.length ? { alike } : {}) };
}

// The compare control for one VM: every route of the compared set, with its baseline, / and the routes the
// findings own first, so a comparison cut short by its deadline has asked those.
export function compareControl(compared: Compared, baselines: Baselines, salt: string, first: string[] = []): ControlInput {
  const rank = (t: string) => (t === HOME ? 0 : first.includes(t) ? 1 : 2);
  const order = compared.targets.map((t, i) => i).sort((x, y) => rank(compared.targets[x]!) - rank(compared.targets[y]!) || x - y);
  return { mode: 'compare', salt, requests: order.map((i) => compared.requests[i]!), baseline: Object.fromEntries(compared.targets.map((k) => [k, baselines[k]!])), ...(compared.loads?.length ? { loads: forVm(compared.loads) } : {}), ...(compared.uses?.length ? { uses: compared.uses.map(({ what }) => ({ what })) } : {}) };
}

const SAID: Record<Feature, string> = {
  status: 'status',
  type: 'content type',
  location: 'redirect target',
  keys: 'top-level JSON keys',
  title: 'page title',
  forms: 'number of forms',
  scripts: 'number of scripts',
  links: 'number of links',
  body: 'whether its body is empty',
  cookies: 'cookies (one it set before is no longer set)',
};

const an = (s: string) => `${/^[aeiou]/.test(s) ? 'an' : 'a'} ${s}`;
const LOAD_SAID: Record<Exclude<Load['kind'], 'any'>, string> = { script: 'script', style: 'stylesheet', worker: 'worker', frame: 'frame', connect: 'request', img: 'image', font: 'font' };
// The loads a page's policy now blocks whose use is known: those with an address, or those whose address the
// code builds. An address whose use is not known is for the person to check, never a reason to call a fix broken.
function loadsOn(c: Change, loads: Load[] | undefined, known: boolean): { load: Load & { kind: Exclude<Load['kind'], 'any'> }; directive: Directive }[] {
  if ('unreachable' in c || !c.loads || !loads) return [];
  return c.loads.flatMap((x) => {
    const load = loads[x.index];
    return load && load.kind !== 'any' && !!load.url === known ? [{ load: load as Load & { kind: Exclude<Load['kind'], 'any'> }, directive: x.directive }] : [];
  });
}

const USE_SAID: Record<UseKind, string> = {
  eval: 'runs code from a string with eval',
  function: 'builds code from strings with Function',
  'string-timer': 'gives setTimeout or setInterval a string of code',
  'inline-handler': 'has an inline event handler',
  'javascript-url': 'has a javascript: link',
  'style-attr': 'sets a style attribute',
  'blob-worker': 'starts a worker from a blob, which runs under the page\'s policy',
  'data-worker': 'starts a worker from a data: address, which runs under the page\'s policy',
};
// A use as forbiddenUses words it: a file of the app and what it does, or a page it could not be compared on.
export const USE_LINE = /^(?:(?:[\w@+./-]{1,300}|a file in the app) (?:runs|builds|gives|has|sets|starts) [ -~]{1,200} \([a-z-]{3,20}\)|what the app does with no address could not be compared on [A-Z]{3,7} \/[ -~]{0,200})$/;
// What the code does with no address that a new policy forbids on any compared page, each file and what it does,
// and each page where that could not be compared. Never a reason to call a fix broken: for the person to check,
// since Trimates cannot tell whether that code runs.
export function forbiddenUses(changes: Changes | undefined, uses: Use[] | undefined): string[] {
  const out = new Set<string>();
  for (const [t, c] of Object.entries(changes ?? {})) {
    if ('unreachable' in c) continue;
    for (const x of c.uses ?? []) {
      const u = uses?.[x.index];
      if (u && USE_KINDS.includes(u.what)) out.add(`${PLAIN_FILE.test(u.file) ? u.file : 'a file in the app'} ${USE_SAID[u.what]}, which it forbids (${x.directive})`);
    }
    if (c.unused && uses?.length) out.add(`what the app does with no address could not be compared on ${t}, since nothing recorded it before the fix`);
  }
  return [...out].sort();
}

// The hosts of what the app ships, whose use is not known, that a new policy would block on any compared page.
// The hosts a policy blocks whose use Trimates could not tell: those the code hands on as whole values, and,
// apart, those it saw only as words, which a person can pass over faster but is still shown.
export function doubtedHosts(changes: Changes | undefined, loads: Load[] | undefined): { hosts: string[]; text: string[] } {
  const hosts = new Set<string>();
  const words = new Set<string>();
  for (const c of Object.values(changes ?? {})) {
    if ('unreachable' in c) continue;
    for (const x of c.loads ?? []) {
      const load = loads?.[x.index];
      if (load?.kind === 'any' && load.url) (load.text ? words : hosts).add(new URL(load.url).host);
    }
  }
  return { hosts: [...hosts].sort(), text: [...words].filter((h) => !hosts.has(h)).sort() };
}
// The addresses and files are the run's own checkout's, origins and paths read as such, never the VM's text.
const originOf = (url: string) => new URL(url).origin;
// A file name is the repository's: one that is not a plain path is not repeated to the agent.
const PLAIN_FILE = /^(?!\/)(?!.*\.\.)[\w@+./-]{1,300}$/;
const fileAt = (l: Load) => (l.file === undefined ? 'the app' : PLAIN_FILE.test(l.file) ? `${l.file}${l.line ? `:${l.line}` : ''}` : 'a file in the app');
function unreadOn(t: string, c: Change, loads: Load[] | undefined): string | undefined {
  if (!('unreachable' in c) && c.unloaded && loads?.length) return `Trimates could not check ${t} against what the app's code loads from other origins, since nothing recorded what its policy allowed before the fix`;
  const built = loadsOn(c, loads, false);
  return built.length ? `the Content-Security-Policy on ${t} now governs what ${built.map((b) => `${fileAt(b.load)} loads from an address Trimates can't read (${b.directive})`).join(', and ')}, so it can't be shown to leave that working` : undefined;
}

// Whether one route still answers as it did: why not, or nothing. The words are Trimates' own, from fixed lists,
// routes, status codes and the checkout's own file names and origins, so they can be the agent's retry prompt.
function judgeRoute(t: string, c: Change, signIn: boolean, loads?: Load[], may: Beside[] = []): string | undefined {
  const asked = signIn ? 'a sign-in with a wrong password' : 'an ordinary request';
  if ('unreachable' in c) return `${t} no longer answers ${asked}`;
  const changed = c.changed.filter((part) => !may.some((b) => b.route === t && b.part === part));
  if (changed.includes('status')) return `${t} now answers ${c.status[1]} to ${asked}; it answered ${c.status[0]} before the change`;
  if (changed.length) return `${t} ${c.status[0] === c.status[1] ? 'still' : 'now'} answers ${c.status[1]} to ${asked}, but its ${changed.map((x) => SAID[x]).join(', ')} changed`;
  if (c.blocked?.length) return `the Content-Security-Policy on ${t} now blocks ${c.blocked.map((b) => `${an(b.kind)} the page used before (${b.directive})`).join(', and ')}`;
  const blocked = loadsOn(c, loads, true);
  if (blocked.length) return `the Content-Security-Policy on ${t} now blocks ${[...new Set(blocked.map((b) => `${an(LOAD_SAID[b.load.kind])} ${b.load.file === undefined ? 'the app' : `that ${fileAt(b.load)}`} loads from ${originOf(b.load.url!)} (${b.directive})`))].join(', and ')}`;
  if (c.files?.length) return `${t} loads ${c.files.map((f) => `${an(f.kind)} of its own that ${f.status === 0 ? 'no longer answers' : f.status !== 200 ? `now answers ${f.status}` : `is now sent with a type that is not ${f.kind === 'script' ? "a script's" : "a stylesheet's"}`}`).join(', and ')}`;
  return undefined;
}

export type RouteChange = { route: string; reason: string };
// What one VM's comparison says of every compared route: those that changed, and those it could not check.
export function routeChanges(compared: Compared, changes: Changes | undefined, may: Beside[] = []): { broken: RouteChange[]; unsure: RouteChange[] } {
  if (!changes) return { broken: [], unsure: [{ route: HOME, reason: 'the copy in the VM did not say whether the routes still answer as they did' }] };
  const broken: RouteChange[] = [];
  const unsure: RouteChange[] = [];
  for (const t of compared.targets) {
    const c = changes[t];
    if (!c) unsure.push({ route: t, reason: `Trimates could not check that ${t} still answers as it did` });
    else {
      const why = judgeRoute(t, c, compared.signIns.includes(t), compared.loads, may);
      if (why) broken.push({ route: t, reason: why });
      const unread = unreadOn(t, c, compared.loads);
      if (unread) unsure.push({ route: t, reason: unread });
    }
  }
  return { broken, unsure };
}

// Whether the routes a finding owns still answer as they did: broken with why, or unsure when they were not
// all checked.
export function judgeControl(plan: Plan, changes: Changes | undefined, loads?: Load[], may: Beside[] = plan.may ?? []): { state: 'broken' | 'unsure'; reason: string } | undefined {
  if (!changes) return { state: 'unsure', reason: 'the copy in the VM did not say whether the routes still answer as they did' };
  for (const t of plan.owned) {
    const c = changes[t];
    if (!c) return { state: 'unsure', reason: `Trimates could not check that ${t} still answers as it did` };
    const why = judgeRoute(t, c, plan.signIns.includes(t), loads, may);
    if (why) return { state: 'broken', reason: why };
  }
  for (const t of plan.owned) {
    const unread = unreadOn(t, changes[t]!, loads);
    if (unread) return { state: 'unsure', reason: unread };
  }
  return undefined;
}

// What a new policy does, on any compared page, that the person must check: hosts it blocks whose use Trimates could
// not tell, what it forbids that the code does with no address, and what it allows of scripts that it did not before.
export function policyCheck(changes: Changes | undefined, set: { loads?: Load[]; uses?: Use[]; unread?: string[] }): PolicyCheck {
  const { hosts, text } = doubtedHosts(changes, set.loads);
  const uses = forbiddenUses(changes, set.uses);
  const unsafe = loosenedBy(changes);
  return { hosts, ...(text.length ? { text } : {}), ...(uses.length ? { uses } : {}), ...(unsafe.length ? { unsafe } : {}), unread: set.unread ?? [] };
}

// What was checked of a fix that held, for the run's report and the pull request: the routes the probe ran
// its check on, and each owned route's answer. What was checked of every route is the run's, in Compared.
// check: a fix that wrote a Content-Security-Policy and held, with what the person must still check before
// merging it: hosts the app ships whose use Trimates could not tell and the policy would block, and why not
// everything the app ships was read.
// text: hosts seen only as words, which a person is shown as a count with the list a Ctrl+O away.
// unsafe: what the policy allows of scripts that it did not before the fix, each word as LOOSE has it.
export type PolicyCheck = { hosts: string[]; unread: string[]; text?: string[]; uses?: string[]; unsafe?: Loose[] };
// own: the project's own checks after the fix, those that passed and those that told nothing, with why; none
// when Trimates found no test script or CI step of the project's own to run.
export type OwnChecks = { passed: number; unchecked: string[]; none?: true };
// How a fix stands that no security check on the copy tells of. read-in-part: this Mac did not read all of the changed code either.
export type Unprobed = true | 'read-in-part';
// One that does not read back is taken for the one that leaves more unchecked.
export const unprobedOf = (v: unknown): Unprobed | undefined => (v === undefined ? undefined : v === true || 'read-in-part');
// read: the finding was made by reading and never proved; the inspector named no longer reports it, and no more is known.
// measured: a design edit's, the pages and widths it was measured on and what changed there beside it.
// counted: the same requests counted again with the fix in, beside what they came to before it.
// unprobed: the security check gave nothing on the copy before any fix, so no later one tells whether the fix opened something.
// besides: what else the fix altered, as it was declared to. onOne: the code of before the fix was asked on the same database.
// notRead: what no inspector read, before the fix or after it, of a fix that only reading judged.
export type Checked = { routes: string[]; answers: { route: string; status: number; signIn: boolean }[]; check?: PolicyCheck; own?: OwnChecks; read?: Inspector; besides?: Beside[]; onOne?: true; measured?: MeasuredOn; counted?: CountedAgain; unprobed?: Unprobed; notRead?: string[]; sizes?: Sizes };
// by: whose model wrote the edit, when Trimates did not.
// did: what that edit changed, where it is short enough to say; the code's words, so only the person is told.
// part: the edit is for some of its point only. It is kept here so that no text made from it can leave that out.
export type MeasuredOn = { pages: string[]; widths: number[]; beside: string[]; part?: true; by?: string; did?: ToldEdit; places?: PlacesSaid; ratio?: Ratio };
// How far the places of an offer stood out from their ground at least, before it and with it, as 2.45 for 2.45:1.
export type Ratio = { was: number; now: number };
const ratioOf = (v: unknown): { ratio?: Ratio } => {
  const r = (v ?? {}) as Partial<Ratio>;
  const is = (n: unknown): n is number => typeof n === 'number' && n >= 1 && n <= 21;
  return is(r.was) && is(r.now) ? { ratio: { was: r.was, now: r.now } } : {};
};
export const ratioSaid = ({ was, now }: Ratio) => `Measured contrast: ${was}:1 before, ${now}:1 with it.`;
// As much of an edit as is said in the line of its point.
export const DID_MOST = 160;
export const didOf = (v: unknown): ToldEdit | undefined => {
  const d = (v ?? {}) as Partial<ToldEdit>;
  const text = (s: unknown, most: number): s is string => typeof s === 'string' && s.length <= most && !/[\p{C}\p{Zl}\p{Zp}]/u.test(s);
  return text(d.file, 400) && d.file && Number.isInteger(d.line) && d.line! > 0 && text(d.from, DID_MOST) && text(d.to, DID_MOST) && d.from.length + d.to.length <= DID_MOST && (d.from || d.to) ? { file: d.file, line: d.line!, from: d.from, to: d.to } : undefined;
};
// As a record kept it, or nothing: read in part it would call more measured, or less changed, than was.
export function measuredOf(v: unknown): MeasuredOn | undefined {
  const m = (v ?? {}) as Partial<MeasuredOn>;
  const words = (x: unknown, most: number): x is string[] => Array.isArray(x) && x.length <= most && x.every((s) => typeof s === 'string' && /^[^\p{C}\p{Zl}\p{Zp}]{1,600}$/u.test(s));
  if (!words(m.pages, 20) || !m.pages.length || !words(m.beside, 41)) return undefined;
  if (!Array.isArray(m.widths) || !m.widths.length || m.widths.length > 10 || !m.widths.every((w) => Number.isInteger(w) && w > 0 && w < 10_000)) return undefined;
  const did = didOf(m.did);
  if (m.part !== undefined && m.part !== true) return undefined;
  if (m.by !== undefined && !(typeof m.by === 'string' && WRITER.test(m.by))) return undefined;
  return { pages: m.pages, widths: m.widths, beside: m.beside, ...(m.part ? { part: true } : {}), ...(m.by ? { by: m.by } : {}), ...(m.by && did ? { did } : {}), ...(placesOf(m.places) ? { places: placesOf(m.places)! } : {}), ...ratioOf(m.ratio) };
}
// It goes into commits and pull requests, so a name that could be more than a name there is not said.
const WRITER = /^[\p{L}\p{N}][\p{L}\p{N} ._+()-]{0,59}$/u;
export const writerOf = (name: string) => (WRITER.test(name) ? name : 'the model of this run');
export const writtenSaid = (by: string) => `Written by ${by}, kept because the page measured better.`;
// What no opened page showed was not measured, so it is never told as held.
export function placesSaid({ all, seen, forms }: PlacesSaid): string {
  const rest = all - seen;
  const same = `changed the same way and not seen`;
  const how = !seen ? `${all === 1 ? 'it was' : 'all were'} ${same}` : `${seen} on pages Trimates opened and measured, the other${rest === 1 ? '' : ` ${rest}`} ${same}`;
  const more = forms ? ` ${forms} of them can look otherwise where another part of the app asks for it, and only the way these pages show was measured.` : '';
  return rest ? `Mended in ${all} ${all === 1 ? 'place' : 'places'}: ${how}.${more}` : more && `Mended in ${all} ${all === 1 ? 'place' : 'places'}, seen on pages Trimates opened.${more}`;
}
// Without the pages' own words, which may say anything: those stand only in the report.
export function measuredSaid(m: MeasuredOn): string {
  const n = m.beside.length;
  const what = m.part ? 'it mends a part, and the rest is still open. The places its edit is for were mended' : 'what it was made for was gone';
  return `${what} on ${plainly(m.pages)} at ${inWords(m.widths)} px, and nothing measured there got worse.${n ? ` ${n === 1 ? 'One other thing' : `${n} other things`} changed there, and the run's report names ${n === 1 ? 'it' : 'them'}.` : ''}${m.by ? ` ${writtenSaid(m.by)}` : ''}${m.places && placesSaid(m.places) ? ` ${placesSaid(m.places)}` : ''}${m.ratio ? ` ${ratioSaid(m.ratio)}` : ''}`;
}
const inWords = (list: (string | number)[]) => (list.length < 2 ? String(list[0] ?? '') : `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`);
// A path is the app's own writing too: in a commit or a pull request it could be a link, an image or a name to notify.
const PLAIN = /^\/(?!\/)(?:[\w\-.]|\/(?!\/)){0,120}$/;
function plainly(pages: string[]): string {
  const plain = pages.filter((p) => PLAIN.test(p));
  const more = pages.length - plain.length;
  return inWords([...plain.map((p) => `\`${p}\``), ...(more ? [`${more}${plain.length ? ' more' : ''} page${more === 1 ? '' : 's'}`] : [])]);
}
export const measuredAt = (m: MeasuredOn) => `${inWords(m.pages)} at ${inWords(m.widths)} px`;
// What a run can say of a fix branch as it ends: a VM checked exactly its files and nothing is left for the person;
// a VM did, but a fix leaves something for the person to check; or no VM ran on the branch as it ends. Never a
// boolean, which reads as a yes when what is left to check is dropped on the way.
// part-read: a VM did and nothing is left, but it holds changes for findings nobody proved.
export type BranchProof = 'proved' | 'part-read' | 'to-check' | 'not-reproved';
export const BRANCH_PROOFS: readonly BranchProof[] = ['proved', 'part-read', 'to-check', 'not-reproved'];
export const leftToCheck = (c: Checked | undefined): boolean => !c || !!c.unprobed || !!c.check || !!c.own?.unchecked.length || refusals(c).length > 0 || !!c.besides?.length;
// Routes of the finding that refused the only request Trimates had for them, before the fix and after it: that they
// still refuse it says nothing of a request they accept. A sign-in is meant to refuse its wrong password.
const isRefusal = (status: number) => status >= 400 && status < 500;
// All that is known of a fix for what was only read: never that the problem was there, or that it is gone when the app runs.
export const READ_AGAIN_SAID = 'Trimates, reading the code again, no longer finds it and finds nothing new';
export const refusals = (c: Checked | undefined) => (c?.answers ?? []).filter((a) => !a.signIn && isRefusal(a.status));
export function refusedSaid(c: Checked | undefined): string {
  const r = refusals(c);
  if (!r.length) return '';
  return ` ${r.slice(0, 10).map((a) => `${a.route} answered ${a.status}`).join(', ')}${r.length > 10 ? `, and ${r.length - 10} more were refused` : ''} to the only request Trimates had for it, before the fix and after it, so whether a request it accepts still works was not checked: check that before you merge.`;
}
// All that is left for the person to check of one fix that held.
const PART_SAID = (b: Beside) => `the ${SAID[b.part]} of ${b.route}`;
export const besideList = (list: Beside[]) => list.slice(0, 10).map(PART_SAID).join(', ');
export const besideSaid = (c: Checked | undefined): string => (c?.besides?.length ? ` As it was meant to, it also changed ${besideList(c.besides)}: check that before you merge.` : '');
// Only what is written while the old code is asked ends the comparison: what it writes before it listens looks like a seed.
export const ON_ONE = 'its answers were compared on one database, where one the app works out while it starts, and stores, could hide a difference';
export const onOneSaid = (c: Checked | undefined): string => (c?.onOne ? ` I${ON_ONE.slice(1)}.` : '');
export const countedAgainSaid = (c: Checked | undefined): string => (c?.counted ? ` ${againSaid(c.counted)}.` : '');
export const unprobedSaid = (c: Checked | undefined): string => (c?.unprobed ? ` Not checked on the copy: security${c.unprobed === 'read-in-part' ? ', and only part of the code was read again' : ''}.` : '');
// A list that does not read back still says that something was left out.
export const notReadOf = (lines: string[]): string[] => (lines.length ? lines : ['what was left out could not be read back']);
export const notReadSaid = (c: Checked | undefined): string => (c?.notRead ? ` It was checked by reading the code only, and these parts were not read, before the fix or after it: ${c.notRead.join('; ')}.` : '');
export const stillToCheck = (c: Checked | undefined): string => `${notReadSaid(c)}${countedAgainSaid(c)}${sizesSaid(c?.sizes)}${unprobedSaid(c)}${onOneSaid(c)}${refusedSaid(c)}${besideSaid(c)}${checkSaid(c?.check)}${ownChecksSaid(c?.own)}`;
export const besidesOf = (plan: Pick<Plan, 'may'>, changes: Changes | undefined): Beside[] =>
  (plan.may ?? []).filter((b) => {
    const c = changes?.[b.route];
    return c && !('unreachable' in c) && c.changed.includes(b.part);
  });
export const checkedOf = (plan: Plan, changes: Changes, check?: PolicyCheck, besides = besidesOf(plan, changes)): Checked => ({
  ...(besides.length ? { besides } : {}),
  routes: plan.routes.filter((t) => !plan.alike?.includes(t)),
  answers: plan.owned.filter((t) => !plan.alike?.includes(t) && !besides.some((b) => b.route === t)).map((t) => ({ route: t, status: (changes[t] as { status: [number, number] }).status[1], signIn: plan.signIns.includes(t) })),
  ...(check && (check.hosts.length || check.unread.length || check.text?.length || check.uses?.length || check.unsafe?.length) ? { check } : {}),
});

// What is left to check of a fix that held, as the agent and the pull request say it.
export function checkSaid(check: PolicyCheck | undefined): string {
  if (!check) return '';
  const hosts = check.hosts.length ? ` Its Content-Security-Policy blocks ${check.hosts.slice(0, 20).join(', ')}, which the app ships but Trimates could not tell how it uses: check these before you merge.` : '';
  const text = check.text?.length ? ` It also blocks ${check.text.length} more that the app's code holds only as words, such as links or text, and likely never loads: ${check.text.slice(0, 40).join(', ')}.` : '';
  const unread = check.unread.length ? ` Not everything the app ships was checked against it: ${check.unread.slice(0, 3).join('; ')}.` : '';
  const uses = check.uses?.length ? ` It forbids what the app's own code does with no address: ${check.uses.slice(0, 10).join('; ')}. Check that this still works before you merge.` : '';
  return `${unsafeSaid(check.unsafe)}${uses}${hosts}${text}${unread} The fix enforces it; to see on the live site what it would block before it blocks anything, ship it first as Content-Security-Policy-Report-Only.`;
}

const LOOSE_SAID: Record<Exclude<Loose, 'no-policy' | 'not-compared'>, string> = {
  'unsafe-eval': "lets scripts run code from strings ('unsafe-eval')",
  'unsafe-inline': "lets inline script run ('unsafe-inline' with no nonce or hash)",
  'unsafe-inline-attr': "lets inline event handlers run ('unsafe-inline' with no nonce or hash)",
  'data-script': 'lets scripts load from data: addresses',
  'blob-script': 'lets scripts load from blob: addresses',
  'wildcard-script': 'lets scripts load from any host',
  'no-script-src': 'leaves a kind of script that no directive governs',
};
// Each policy the fix sent, on any compared page, allows what it did not before.
export function loosenedBy(changes: Changes | undefined): Loose[] {
  const out = new Set<Loose>();
  for (const c of Object.values(changes ?? {})) if (!('unreachable' in c)) for (const x of c.loosened ?? []) out.add(x);
  return LOOSE.filter((x) => out.has(x));
}
export function unsafeSaid(unsafe: readonly string[] | undefined): string {
  const known = LOOSE.filter((x): x is keyof typeof LOOSE_SAID => x in LOOSE_SAID && Boolean(unsafe?.includes(x)));
  const loose = known.length ? ` Its policy ${known.map((x) => LOOSE_SAID[x]).join(', and ')}, which it did not before the fix: check why before you merge.` : '';
  const gone = unsafe?.includes('no-policy') ? ' A page that sent a Content-Security-Policy before the fix sends none after it: check why before you merge.' : '';
  const unknown = unsafe?.includes('not-compared') ? ' What its policy allows of scripts could not be compared with the policy before the fix on every page.' : '';
  return `${loose}${gone}${unknown}`;
}

// The project's own checks after a fix, as the pull request and the model say them.
export function ownChecksSaid(own: OwnChecks | undefined): string {
  if (!own) return '';
  if (own.none) return " Trimates found no test script or CI step of the project's own to run.";
  const passed = own.passed ? ` The project's own ${own.passed === 1 ? 'check passes' : `${own.passed} checks pass`} after it.` : '';
  const told = own.unchecked.length ? ` These of the project's own checks did not tell whether it still works: ${own.unchecked.slice(0, 10).join('; ')}. Run them before you merge.` : '';
  return `${passed}${told}`;
}

// What the project's own checks showed of all the fixes, in one sentence: never that they were not run when they
// were, and never that they passed when any told nothing.
export function ownChecksAll(owns: (OwnChecks | undefined)[]): string {
  if (!owns.length || owns.some((o) => !o)) return "The project's own tests were not run.";
  if (owns.every((o) => o!.none)) return "Trimates found no test script or CI step of the project's own to run.";
  if (owns.some((o) => o!.unchecked.length)) return "Not all of the project's own checks told whether the fixes still work: run them before you merge.";
  return "The project's own checks ran in a fresh copy of the app after the fixes and passed.";
}

// The findings a fix for writes or tightens a Content-Security-Policy for the whole app.
export const POLICY_RULES = new Set(['csp-missing', 'csp-unsafe']);

// What the run compared, as the pull request says it.
// refused: how many of the compared routes refused the request before any fix, so only that refusal was compared.
// untested: the apps of the run that no VM checked after the fixes, by folder.
export type ComparedSummary = { compared: number; left: { left: Left; count: number }[]; signIn: boolean; pages: boolean; files?: FileCounts; untested?: string[]; refused?: number };
export const summaryOf = (c: Compared): ComparedSummary => ({ compared: c.targets.length, ...(c.refused ? { refused: c.refused } : {}), left: c.left, signIn: c.signIns.length > 0, pages: c.pages });

// Several apps' comparisons as one, for a run that fixed more than one app.
export function mergeCompared(all: ComparedSummary[], untested: string[] = []): ComparedSummary | undefined {
  if (!all.length) return undefined;
  const left = new Map<Left, number>();
  for (const c of all) for (const l of c.left) left.set(l.left, (left.get(l.left) ?? 0) + l.count);
  const files = all.flatMap((c) => (c.files ? [c.files] : []));
  return {
    compared: all.reduce((n, c) => n + c.compared, 0),
    left: [...left].map(([l, count]) => ({ left: l, count })),
    signIn: all.some((c) => c.signIn),
    pages: all.some((c) => c.pages),
    ...(files.length ? { files: { checked: files.reduce((n, f) => n + f.checked, 0), before: files.reduce((n, f) => n + f.before, 0), unchecked: files.reduce((n, f) => n + f.unchecked, 0) } } : {}),
    ...(untested.length ? { untested } : {}),
    ...(all.some((c) => c.refused) ? { refused: all.reduce((n, c) => n + (c.refused ?? 0), 0) } : {}),
  };
}
