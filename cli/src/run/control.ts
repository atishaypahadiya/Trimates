import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Finding } from '../inspectors/types.js';

// The positive control (vmrun/guest/control.mjs): a fix holds only when the probe ran its check where the
// finding was and saw nothing, and the routes it touched still answer an ordinary request as they did before.
// This side decides which requests are ordinary, reads what the VM said of them, and judges it. What the VM
// writes is data from a machine that ran someone else's code: it is read field by field, and only statuses,
// counts, digests and names from fixed lists are kept, so nothing the app served reaches a prompt or a PR.

export type ControlRequest = { method: string; path: string; body?: Record<string, unknown> };
export type ControlInput = { mode: 'baseline'; salt: string; requests: ControlRequest[] } | { mode: 'compare'; salt: string; requests: ControlRequest[]; baseline: Baselines };

type Shape = { status: number; type?: string; location?: string; keys?: string; title?: string; forms?: number; scripts?: number; links?: number; body?: boolean; cookies?: string[]; blocked?: string[] };
type NoBaseline = { none: 'unreachable' | 'unsteady' | 'status'; status?: number[] };
export type Baselines = Record<string, Shape | NoBaseline>;

const FEATURES = ['status', 'type', 'location', 'keys', 'title', 'forms', 'scripts', 'links', 'body', 'cookies'] as const;
type Feature = (typeof FEATURES)[number];
const KINDS = ['inline script', 'script', 'event handler', 'inline style', 'stylesheet', 'style attribute'] as const;
const DIRECTIVES = ['script-src-elem', 'script-src', 'script-src-attr', 'style-src-elem', 'style-src', 'style-src-attr', 'default-src'] as const;
type Blocked = { kind: (typeof KINDS)[number]; directive: (typeof DIRECTIVES)[number] };
export type Change = { status: [number, number]; changed: Feature[]; blocked?: Blocked[] } | { unreachable: true };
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

export const newSalt = () => randomBytes(16).toString('hex');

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

type Why = { why: string; hint: string };
const NOTHING_YET = 'nothing can be added for it yet';

// The ordinary request for one route, or why there is none and what would give it one.
export function ordinary(route: string, examples: Map<string, Record<string, unknown>>): { request: ControlRequest; signIn: boolean } | Why {
  if (!KEY.test(route)) return { why: `${route.slice(0, 80)} is not a route Trimates can send to`, hint: NOTHING_YET };
  const [method, path] = [route.slice(0, route.indexOf(' ')), route.slice(route.indexOf(' ') + 1)];
  if (/[:*?#]/.test(path)) return { why: `${route} has a parameter in its path, and Trimates has no ordinary request for it`, hint: `${NOTHING_YET}: Trimates does not fill path parameters yet` };
  if (method === 'GET' || method === 'HEAD') return { request: { method, path }, signIn: false };
  if (method === 'POST' && SIGN_IN.test(path)) return { request: { method, path, body: WRONG_SIGN_IN }, signIn: true };
  const body = examples.get(route);
  if (body) return { request: { method, path, body }, signIn: false };
  return { why: `Trimates has no ordinary request for ${route}`, hint: `add an example request for ${route} to live.examples in kerckhoffs.brief.json` };
}

// The proving VM's control: / and every route a static finding names, each sent twice before the probe.
export function provingControl(findings: Finding[], examples: Map<string, Record<string, unknown>>, salt: string): ControlInput {
  const requests = new Map<string, ControlRequest>([[HOME, { method: 'GET', path: '/' }]]);
  for (const f of findings) {
    if (SIGNED_IN.has(f.rule) || OWN_ANSWER_CHANGES.has(f.rule)) continue;
    for (const r of f.routes ?? (KEY.test(f.file) ? [f.file] : [])) {
      const o = ordinary(r, examples);
      if ('request' in o && requests.size < 40) requests.set(r, o.request);
    }
  }
  return { mode: 'baseline', salt, requests: [...requests.values()] };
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
    if (a.none === 'unreachable' || a.none === 'unsteady' || a.none === 'status') {
      const s = Array.isArray(a.status) ? (a.status.filter(status) as number[]).slice(0, 2) : [];
      out[key] = { none: a.none, ...(s.length ? { status: s } : {}) };
      continue;
    }
    if (!status(a.status)) continue;
    const shape: Shape = { status: a.status };
    for (const k of ['type', 'location', 'keys', 'title'] as const) if (hex(a[k])) shape[k] = a[k] as string;
    for (const k of ['forms', 'scripts', 'links'] as const) if (count(a[k])) shape[k] = a[k] as number;
    if (typeof a.body === 'boolean') shape.body = a.body;
    if (Array.isArray(a.cookies) && a.cookies.length <= 50 && a.cookies.every(hex)) shape.cookies = a.cookies as string[];
    if (Array.isArray(a.blocked) && a.blocked.length <= 400 && a.blocked.every(hex)) shape.blocked = a.blocked as string[];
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
    out[key] = { status: [a.status[0] as number, a.status[1] as number], changed, ...(blocked.length ? { blocked } : {}) };
  }
  return out;
}

// What a fix to one finding is checked by: the routes the probe must have run its check on, and the routes
// whose ordinary answers must not change, with whether one of them is the wrong-password sign-in.
export type Plan = { routes: string[]; targets: string[]; requests: ControlRequest[]; signIns: string[]; pages: boolean };

// Decided before the agent runs: a finding with no baseline is not sent to it, and the reason says what
// would make it testable.
export function planFor(rule: string, proved: string[] | undefined, baselines: Baselines | undefined, examples: Map<string, Record<string, unknown>>): Plan | Why {
  if (SIGNED_IN.has(rule)) return { why: `a fix to ${rule} changes what a signed-in caller gets, and Trimates does not sign in to the copy in the VM, so it could not tell whether the app still works after one`, hint: NOTHING_YET };
  if (!baselines) return { why: 'the copy in the VM recorded no ordinary answers before any fix', hint: 'run it again' };
  const routes = (proved ?? []).filter((r) => KEY.test(r));
  if (!routes.length) return { why: "the report that proved it does not say which route it is on, so there is nothing to compare a fix's answer with", hint: NOTHING_YET };
  const targets = [...new Set([...(OWN_ANSWER_CHANGES.has(rule) ? [] : routes), HOME])];
  const requests: ControlRequest[] = [];
  const signIns: string[] = [];
  for (const t of targets) {
    const o = ordinary(t, examples);
    if (!('request' in o)) return o;
    const was = baselines[t];
    if (!was) return { why: `the copy in the VM recorded no ordinary answer of ${t} before any fix`, hint: t === HOME ? 'run it again' : NOTHING_YET };
    if ('none' in was) {
      const s = was.status ?? [];
      if (was.none === 'status') return { why: `${t} answered ${s[0]} to ${o.signIn ? 'a sign-in with a wrong password' : 'an ordinary request'} in the copy before any fix, so no fix could be shown to leave it working`, hint: `make ${t} answer ${o.signIn ? 'a wrong password' : 'an ordinary request'} with something other than ${s[0]} in a fresh copy` };
      if (was.none === 'unsteady') return { why: `${t} answered the same ordinary request ${s[0]} and then ${s[1]} in the copy before any fix`, hint: `${t} must answer the same request the same way twice` };
      return { why: `${t} gave no answer to an ordinary request in the copy before any fix`, hint: `make ${t} answer within 10 seconds in a fresh copy` };
    }
    if (o.signIn) signIns.push(t);
    requests.push(o.request);
  }
  return { routes, targets, requests, signIns, pages: targets.some((t) => Array.isArray((baselines[t] as Shape).blocked)) };
}

// The compare control for one VM: every request the plans name, with only their baselines.
export function compareControl(plans: Plan[], baselines: Baselines, salt: string): ControlInput {
  const requests = new Map<string, ControlRequest>();
  for (const p of plans) p.requests.forEach((r, i) => requests.set(p.targets[i]!, r));
  return { mode: 'compare', salt, requests: [...requests.values()], baseline: Object.fromEntries([...requests.keys()].map((k) => [k, baselines[k]!])) };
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

// Whether the ordinary answers the plan names stayed the same: broken with why, or unsure when they were not
// all checked. The words are Trimates' own, from fixed lists, routes and status codes, so they can be the
// agent's retry prompt.
export function judgeControl(plan: Plan, changes: Changes | undefined): { state: 'broken' | 'unsure'; reason: string } | undefined {
  if (!changes) return { state: 'unsure', reason: 'the copy in the VM did not say whether the routes still answer as they did' };
  for (const t of plan.targets) {
    const c = changes[t];
    const asked = plan.signIns.includes(t) ? 'a sign-in with a wrong password' : 'an ordinary request';
    if (!c) return { state: 'unsure', reason: `Trimates could not check that ${t} still answers as it did` };
    if ('unreachable' in c) return { state: 'broken', reason: `${t} no longer answers ${asked}` };
    if (c.changed.includes('status')) return { state: 'broken', reason: `${t} now answers ${c.status[1]} to ${asked}; it answered ${c.status[0]} before the change` };
    if (c.changed.length) return { state: 'broken', reason: `${t} still answers ${c.status[1]} to ${asked}, but its ${c.changed.map((x) => SAID[x]).join(', ')} changed` };
    if (c.blocked?.length) return { state: 'broken', reason: `the Content-Security-Policy on ${t} now blocks ${c.blocked.map((b) => `${/^[aeiou]/.test(b.kind) ? 'an' : 'a'} ${b.kind} the page used before (${b.directive})`).join(', and ')}` };
  }
  return undefined;
}

// What was checked of a fix that held, for the run's report and the pull request.
export type Checked = { routes: string[]; answers: { route: string; status: number; signIn: boolean }[]; signIn: boolean; pages: boolean };
export const checkedOf = (plan: Plan, changes: Changes): Checked => ({
  routes: plan.routes,
  answers: plan.targets.map((t) => ({ route: t, status: (changes[t] as { status: [number, number] }).status[1], signIn: plan.signIns.includes(t) })),
  signIn: plan.signIns.length > 0,
  pages: plan.pages,
});
