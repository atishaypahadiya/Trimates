import { asData } from '../tools/paths.js';
import type { AccountsInput } from './accounts.js';
import { type Held, sourcesOf } from './full-strength.js';
import type { Files } from './shipped-settings.js';

// A claim tried on the running copy (vmrun/guest/plan.mjs). A model writes the plan; this side checks it before a VM is
// made, and says afterwards what was seen in sentences of Trimates' own. The model's claim stands beside them and is
// never what is said to be proved.

// The last of these are for a socket (vmrun/guest/socket.mjs).
export type Step = { id: string; by: 'nobody' | 'A' | 'B' | 'owner'; send: string; json?: unknown; form?: Record<string, string>; broken?: true; keep?: Record<string, string>; signed?: string; io?: { auth?: Record<string, unknown>; space?: string }; on?: string; args?: unknown[]; ack?: true; text?: string };
export type PlanKind = 'reaches' | 'tells' | 'limit' | 'breaks' | 'shows' | 'keeps' | 'hears';
export type PlanPart = { kind: PlanKind; steps: Step[]; ask: Record<string, unknown> };
export type Plan = { id: string; claim: string; at?: string[]; partly?: string; people?: Record<string, { send: string; json?: unknown; form?: Record<string, string> }>; parts: PlanPart[] };
export type PlansInput = { plans: Plan[]; routes: string[]; accounts?: AccountsInput };

// held: the copy did it, and the app draws a line that says it should not. seen: the copy did it, and whether it should
// is for a person. refuted: it was tried, what must work worked, and it did not happen.
export type PartState = 'held' | 'seen' | 'refuted' | 'none';
const NONE = ['not-started', 'no-sign-in', 'control-failed', 'setting', 'not-expressible', 'stopped'] as const;
export type NoneKind = (typeof NONE)[number];
export type PartResult = { state: PartState; said: string; routes: string[]; kind?: NoneKind };
export type PlanResult = { id: string; claim: string; state: PartState; parts: PartResult[]; partly?: string };

type Guest = { checkPlan: (plan: unknown, routes: string[]) => string | undefined; routeOf: (send: string, routes: string[]) => string | undefined; LIMITS: { plans: number } };
// The VM's own file, so that both sides refuse the same.
const guest = (): Promise<Guest> => import(new URL('../../vmrun/guest/plan.mjs', import.meta.url).href) as Promise<Guest>;

// An event has to stand in the app's code as it is written in the plan.
const inCode = (files: Files) => {
  let code: string[] | undefined;
  return (event: string) => {
    if (!code) {
      const sources = sourcesOf(files);
      files.load?.(sources);
      code = sources.map((f) => files.read(f) ?? '');
    }
    return code.some((text) => ["'", '"', '`'].some((q) => text.includes(`${q}${event}${q}`)));
  };
};
const eventOf = (send: unknown) => /^EMIT (.+)$/.exec(String(send))?.[1];

// files: the app's code, to refuse an event it never names.
export async function checkedPlans(plans: unknown[], routes: string[], files?: Files): Promise<{ good: Plan[]; refused: { id?: string; why: string }[] }> {
  const { checkPlan, LIMITS } = await guest();
  const good: Plan[] = [];
  const refused: { id?: string; why: string }[] = [];
  const known = files ? inCode(files) : () => true;
  const unknown = (p: Plan) => p.parts.flatMap((x) => [...x.steps.map((s) => eventOf(s.send)), x.kind === 'hears' ? (x.ask.event as string | undefined) : undefined]).find((e) => e !== undefined && !known(e));
  for (const p of plans) {
    const id = typeof (p as Plan | undefined)?.id === 'string' ? (p as Plan).id.slice(0, 40) : undefined;
    const refusal = checkPlan(p, routes);
    const event = refusal ? undefined : unknown(p as Plan);
    const why = refusal ?? (event ? `the event ${event} stands nowhere in the app's code` : good.some((g) => g.id === id) ? 'another plan has the same id' : good.length >= LIMITS.plans ? `one copy takes ${LIMITS.plans} plans` : undefined);
    if (why) refused.push({ ...(id ? { id } : {}), why });
    else good.push(p as Plan);
  }
  return { good, refused };
}

const record = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.round(v) : 0);
const answered = (v: unknown) => (num(v) ? `answered ${num(v)}` : 'got no answer');

const LIMITER = /rate[-_ ]?limit|throttl|slow-?down|brute|captcha|turnstile|too many|lockout|\b429\b/i;
// Where the code speaks of a limit at all: this copy may not have it on where the live app has.
export function limiterIn(files: Files): string | undefined {
  const code = [...sourcesOf(files), ...files.files.filter((f) => /(?:^|\/)package\.json$/.test(f) && !/node_modules/.test(f))];
  files.load?.(code);
  for (const f of code) {
    const lines = (files.read(f) ?? '').split('\n');
    const at = lines.findIndex((l) => LIMITER.test(l));
    if (at >= 0) return `${asData(f)}:${at + 1}`;
  }
  return undefined;
}

const WHO: Record<string, string> = { A: 'the first account', B: 'a second account', nobody: 'someone with no account', owner: "the seed's own account" };
const seconds = (ms: unknown) => Math.max(1, Math.round(num(ms) / 1000));

// What was seen, from the kind, the facts read field by field and the app's own routes: no word of the model's or the app's.
function sentence(part: PlanPart, state: PartState, facts: Record<string, unknown>, route: (step: unknown) => string, event: string): string {
  const { ask } = part;
  const f = facts;
  const who = WHO[part.steps.find((s) => s.id === ask.other)?.by ?? 'nobody'];
  const own = WHO[part.steps.find((s) => s.id === ask.own)?.by ?? 'A'];
  const yes = state !== 'refuted';
  switch (part.kind) {
    case 'reaches': {
      const did = f.how === 'change' ? ['changed', 'change'] : f.how === 'delete' ? ['deleted', 'delete'] : ['read', 'read'];
      const at = route(ask.other);
      if (!yes) return `${who} could not ${did[1]} what ${own} had written, on ${at} (${answered(f.status)}), and ${own} could`;
      const why = f.open === true ? '; someone with no account may read it as well, so the app may mean to show it' : f.linked === true ? '; its address cannot be guessed, so whoever holds it may be meant to' : f.shared === true ? '; it says of itself that others may have it' : f.line !== true ? `; ${f.list === true ? `${route(ask.line)} does not show it to them, and` : 'Trimates saw'} nothing${f.list === true ? ' else' : ''} says that they should not` : f.added === true ? '; it was put beside what was there, which stayed' : f.beside === true ? `; ${route(ask.own)} is shut to them, and this one may be made for others` : `; ${route(ask.own)} is shut to them`;
      return `${who} ${did[0]} what ${own} had written, on ${at}${why}`;
    }
    case 'tells': return f.own === true ? `the answers for two addresses differ, but not by whether someone has an account with them, on ${route(ask.known)}` : yes ? `the answers for an account that exists and for one that does not differ${f.words === true ? ` in words (both ${num(f.known)})` : ` (${num(f.known)} and ${num(f.unknown)})`}, on ${route(ask.known)}` : `the answers for an account that exists and for one that does not were the same, on ${route(ask.known)}`;
    case 'limit': {
      const sent = `${num(f.times)} wrong sign-ins in ${seconds(f.ms)} s`;
      if (ask.want === 'locks') return yes ? `after ${sent} for one account its right password was turned away, and another account from the same address got in${f.near === true ? '; whether it is shut for its owner elsewhere too could not be told' : ', and its own was shut out from a second address too'}, on ${route(ask.wrong)}` : f.near === true ? `after ${sent} for one account its right password was turned away from that address alone, and worked from another, on ${route(ask.wrong)}` : `after ${sent} for one account its right password still worked, on ${route(ask.wrong)}`;
      if (ask.want === 'round') return yes ? `after ${sent} the right password was turned away, and worked when the same account was written another way, on ${route(ask.wrong)}` : `after ${sent} the right password was turned away, written another way too, on ${route(ask.wrong)}`;
      return yes ? `${sent} were each ${answered(f.status)}, and the right one then worked, on ${route(ask.wrong)}${f.slower === true ? '; each took longer than the one before' : ''}; whether more would be stopped is not known` : `the app stopped wrong sign-ins ${num(f.at) ? `at number ${num(f.at)}` : `within ${num(f.times)}`}, on ${route(ask.wrong)}`;
    }
    case 'breaks': {
      if (part.steps.some((s) => s.id === ask.odd && /^(?:OPEN|EMIT|MESSAGE)/.test(s.send))) {
        const odd = `one odd message, ${route(ask.odd)},`;
        return !yes ? `the app answered ${odd} or closed its socket for it, and went on answering others` : f.down === true && f.up !== true ? `${odd} ended the app, which did not come back` : f.down === true ? `${odd} ended the app, and something started it again` : f.silent === true ? `after ${odd} the app stopped answering${state === 'held' ? '' : ' the one who had sent it; whether others too could not be told, or it answered again later'}` : `${odd} got no answer or an error, and the app went on answering others`;
      }
      return !yes ? `the odd request was ${answered(f.status)} and the app went on answering, on ${route(ask.odd)}` : f.down === true && f.up !== true ? `one odd request to ${route(ask.odd)} ended the app, which did not come back` : f.down === true ? `one odd request to ${route(ask.odd)} ended the app, and something started it again` : f.silent === true ? `after one odd request to ${route(ask.odd)} the app stopped answering${state === 'held' ? '' : ' the one who had sent it; whether others too could not be told, or it answered again later'}` : `one odd request to ${route(ask.odd)} ${answered(f.status)}, and the app went on answering others`;
    }
    case 'shows': {
      if (ask.status !== undefined) return `${WHO[part.steps.find((s) => s.id === ask.step)?.by ?? 'nobody']} was ${answered(f.status)}, on ${route(ask.step)}`;
      const what = ask.pattern === 'hash' ? "a password's hash" : ask.pattern === 'stack' ? 'where in the code an error came from' : ask.pattern === 'sql' ? "the database's own error" : ask.field !== undefined ? `a value at ${asData(String(ask.field))}` : ask.header !== undefined ? `the text it was searched for in its ${asData(String(ask.header))} header` : 'the text it was searched for';
      const has = yes !== (ask.lacks !== undefined);
      return `the answer to ${WHO[part.steps.find((s) => s.id === ask.step)?.by ?? 'nobody']} ${has ? 'holds' : 'does not hold'} ${what}, on ${route(ask.step)}`;
    }
    case 'keeps': return `${yes ? 'what was read back is' : 'what was read back is not'} what the claim says, at ${asData(String(ask.at))} on ${route(ask.read)}${f.opened === true ? `, and ${route(ask.opens)} opened, which was shut before` : ''}`;
    case 'hears': {
      const whose = (id: unknown) => { const s = part.steps.find((x) => x.id === id); return `the open socket of ${s?.signed ? `an account signed in on ${route(s.signed)}` : WHO[s?.by ?? 'nobody']}`; };
      const what = `what ${WHO[part.steps.find((s) => s.id === ask.does)?.by ?? 'nobody']} had sent, on ${route(ask.does)},`;
      const to = `${whose(ask.heard)}${event}`;
      const all = f.open === true ? '; someone with no account received it as well, so the app may mean it for all' : '';
      const closed = f.refused === true ? '; the app did not let its socket in' : f.closed === true ? '; the app had closed it' : '';
      if (ask.many === true) return yes ? `${num(f.times)} messages in ${seconds(f.ms)} s, ${route(ask.does)}, each arrived at ${to}; whether more would be stopped is not known` : `${f.closed === true ? 'the app closed the socket that sent them' : 'the app stopped passing them on'} after ${num(f.got)} of ${num(f.times)} messages, ${route(ask.does)}`;
      if (ask.ends !== undefined) {
        const after = `${seconds(f.ms)} s after ${route(ask.ends)}`;
        return yes ? `${what} still arrived at ${to}, ${after}${f.shut === true ? `; ${route(ask.door)} was shut to them by then` : '; that the app had ended their session was not seen'}${all}` : `${what} arrived at ${to} before, and not ${after}, when another socket received it${closed}`;
      }
      if (ask.want === 'nothing') return yes ? `${what} arrived at ${whose(ask.may)} and not at ${to}; whether it should is for a person` : `${what} arrived at ${to}`;
      return yes ? `${what} arrived at ${to}${f.renamed === true ? ', but under another name' : ''}${all}` : `${what} arrived at ${whose(ask.may)} and not at ${to}${closed}`;
    }
  }
}

export type PlanCopy = {
  plans: Plan[];
  routes: string[];
  held: Held;
  files: Files;
  // Hides the project's secrets, as in everything a VM sends back.
  say: (s: string) => string;
  // Why there is no copy to have tried them on.
  notStarted?: string;
};

export async function readPlans(text: string | undefined, c: PlanCopy): Promise<PlanResult[]> {
  const { routeOf } = await guest();
  let all: unknown[] = [];
  try {
    const o = record(JSON.parse(text ?? 'null'));
    if (o.format === 'trimates-plans/1' && Array.isArray(o.plans)) all = o.plans;
  } catch {}
  const limiter = c.plans.some((p) => p.parts.some((x) => x.kind === 'limit')) ? limiterIn(c.files) : undefined;
  const known = inCode(c.files);
  return c.plans.map((plan) => {
    const got = record(all.find((x) => record(x).id === plan.id));
    const parts = plan.parts.map((part, i): PartResult => {
      const r = record(Array.isArray(got.parts) ? got.parts[i] : undefined);
      const name = (send: string) => {
        const e = eventOf(send);
        return send === 'MESSAGE' ? 'a message on its socket' : e !== undefined && !known(e) ? 'an event' : asData(routeOf(send, c.routes) ?? send.split('?')[0]!);
      };
      const by = new Map(part.steps.map((s) => [s.id, name(s.send)]));
      const route = (id: unknown) => by.get(String(id)) ?? 'the route asked';
      const sent = Array.isArray(r.sent) ? r.sent.slice(0, 200).map((x) => String(record(x).id)) : [];
      const routes = [...new Set(sent.flatMap((id) => (by.has(id) ? [by.get(id)!] : [])))];
      const none = (kind: NoneKind, said: string): PartResult => ({ state: 'none', kind, said, routes });
      if (c.notStarted) return none('not-started', c.notStarted);
      if (r.state === 'none') return none(NONE.find((k) => k === r.kind) ?? 'stopped', asData(c.say(String(r.why ?? 'no reason was given')), 240));
      if (r.state !== 'held' && r.state !== 'seen' && r.state !== 'refuted') return none('stopped', 'the VM said nothing of it');
      const said = sentence(part, r.state, record(r.facts), route, typeof part.ask.event === 'string' && known(part.ask.event) ? `, as ${asData(part.ask.event)}` : '');
      if (r.state === 'seen') return { state: 'seen', said: part.kind === 'limit' && part.ask.want === 'none' && limiter ? `${said}. The code speaks of a limit, at ${limiter}` : said, routes };
      const rule = part.kind === 'shows' && part.ask.pattern !== undefined && part.ask.pattern !== 'hash' ? 'error-detail' : 'plan';
      // How the people came to be is on the way too.
      const entered = Object.values(plan.people ?? c.plans.find((p) => p.people)?.people ?? {}).map((s) => name(s.send));
      const why = c.held(rule, [...new Set([...routes, ...entered])], r.state === 'held');
      if (why) return r.state === 'held' ? { state: 'seen', said: `${said}; but ${why}`, routes } : none('setting', `${said}; but ${why}`);
      return { state: r.state, said, routes };
    });
    const states = new Set(parts.map((p) => p.state));
    // A claim with two faults must not go because one was refuted, nor stand whole because one was held.
    // What no part tried is open as well.
    const state = states.size === 1 && !plan.partly ? parts[0]!.state : states.has('held') || states.has('seen') ? 'seen' : 'none';
    return { id: plan.id, claim: asData(plan.claim ?? '', 300), state, parts, ...(plan.partly ? { partly: asData(plan.partly, 300) } : {}) };
  });
}
