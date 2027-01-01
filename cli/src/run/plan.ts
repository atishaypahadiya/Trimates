import { asData } from '../tools/paths.js';
import type { AccountsInput } from './accounts.js';
import { PLAIN_VALUE } from './env-check.js';
import { type Held, mentionsOf, sourcesOf } from './full-strength.js';
import { programOf, walk } from './js-tree.js';
import { secretSetting } from './recipe-model.js';
import type { Files } from './shipped-settings.js';

// A claim tried on the running copy (vmrun/guest/plan.mjs). A model writes the plan; this side checks it before a VM is
// made, and says afterwards what was seen in sentences of Trimates' own. The model's claim stands beside them and is
// never what is said to be proved.

type FileKind = keyof typeof FILES;
// The last of these are for a socket (vmrun/guest/socket.mjs).
export type Step = { id: string; by: 'nobody' | 'A' | 'B' | 'owner'; send: string; json?: unknown; form?: Record<string, string>; files?: Record<string, FileKind | { kind: FileKind; as?: FileKind; name?: string; holds?: string; size?: number }>; broken?: true; keep?: Record<string, string>; signed?: string; io?: { auth?: Record<string, unknown>; space?: string }; on?: string; args?: unknown[]; ack?: true; text?: string; press?: string };
export type PlanKind = 'reaches' | 'tells' | 'limit' | 'breaks' | 'shows' | 'keeps' | 'starts' | 'again' | 'takes' | 'lasts' | 'hears';
export type PlanPart = { kind: PlanKind; steps: Step[]; ask: Record<string, unknown>; with?: Record<string, string | null> };
export type Plan = { id: string; claim: string; at?: string[]; partly?: string; people?: Record<string, { send: string; json?: unknown; form?: Record<string, string>; press?: string }>; parts: PlanPart[] };
export type PlansInput = { plans: Plan[]; routes: string[]; accounts?: AccountsInput };

// held: the copy did it, and the app draws a line that says it should not, or it gave to somebody what no app means to: a
// password or its hash. shown: the copy did it, with what the plan had put there and not before, or twice alike on a page of
// its own; whether that is meant is for the owner. seen: anything weaker, for a person. refuted: it was tried, what must work
// worked, and it did not happen.
export type PartState = 'held' | 'shown' | 'seen' | 'refuted' | 'none';
const NONE = ['not-started', 'no-sign-in', 'control-failed', 'setting', 'not-expressible', 'stopped'] as const;
export type NoneKind = (typeof NONE)[number];
export type PartResult = { state: PartState; said: string; routes: string[]; kind?: NoneKind };
export type PlanResult = { id: string; claim: string; state: PartState; parts: PartResult[]; partly?: string };

type Guest = { checkPlan: (plan: unknown, routes: string[]) => string | undefined; routeOf: (send: string, routes: string[]) => string | undefined; LIMITS: { plans: number }; GRAMMAR: { WORD: RegExp; FIXED: Set<string>; ME: RegExp; TWO: RegExp; mailKept: (kind: string) => string[]; NEW: string } };
// The VM's own file, so that both sides refuse the same.
export const guest = (): Promise<Guest> => import(new URL('../../vmrun/guest/plan.mjs', import.meta.url).href) as Promise<Guest>;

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

// A setting's other value is one the code itself writes in a file that names the setting.
function settingRefused(files: Files | undefined, change: Record<string, string | null>): string | undefined {
  const [name, value] = Object.entries(change)[0]!;
  if (!files) return `whether the code names ${name} was not looked up`;
  const { all, unread } = mentionsOf(files, name);
  if (unread) return `${asData(unread)} could not be read to see whether it names ${name}`;
  const own = all.filter((m) => m.node.type === 'Identifier' || m.node.value === name);
  if (!own.length) return `no code of the app's names ${name}`;
  if (value === null) return undefined;
  const written = [...new Set(own.map((m) => m.file))].some((f) => {
    const program = programOf(f, files.read(f) ?? '');
    let found = false;
    if (program) walk(program, (n) => { if (n.type === 'StringLiteral' && n.value === value) found = true; });
    return found;
  });
  return written ? undefined : `the code that reads ${name} names no such value for it`;
}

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
    const why = refusal ?? (event ? `the event ${event} stands nowhere in the app's code` : good.some((g) => g.id === id) ? 'another plan has the same id' : good.length >= LIMITS.plans ? `one copy takes ${LIMITS.plans} plans` : (p as Plan).parts.flatMap((x) => (x.with ? settingRefused(files, x.with) ?? [] : []))[0]);
    if (why) refused.push({ ...(id ? { id } : {}), why });
    else good.push(p as Plan);
  }
  return { good, refused };
}

const record = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.round(v) : 0);
const FORM = /^FORM (\S+)$/;
const LINK = /^GET \{(?:me|A|B)\.link\}$/;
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

const LATER = /\bset(?:Interval|Timeout)\(|\bcron\b|schedule\w*\(|\bnew (?:Queue|Worker|Agenda)\(|pg-boss/;
// Work the code puts off: what it does with an odd value may come after the few seconds that were watched.
// route: where the app refused it, only what stands beside that route in the code.
function putsOff(files: Files, route?: string): boolean {
  const code = sourcesOf(files);
  files.load?.(code);
  const name = route?.split(/[ /]/).filter((p) => p && !/^[:{[*]/.test(p)).at(-1);
  return code.some((f) => { const text = files.read(f) ?? ''; return LATER.test(text) && (name === undefined || f.includes(name) || text.includes(name)); });
}

const WHO: Record<string, string> = { A: 'the first account', B: 'a second account', nobody: 'someone with no account', owner: "the seed's own account" };
const FILES = { png: 'a PNG', jpeg: 'a JPEG', pdf: 'a PDF', text: 'a text file', svg: 'an SVG with a script', html: 'an HTML page with a script', thin: 'a PNG 320 pixels wide and 20,000 high', cut: 'a PNG that is cut short', empty: 'an empty file' };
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
      const why = f.echoed === true ? '; the address it was asked for at holds the text that was looked for, which the app may only have said back' : f.mixed === true ? '; they had named a thing of their own in the address beside it' : f.open === true ? '; someone with no account may read it as well, so the app may mean to show it' : f.linked === true ? '; its address cannot be guessed, so whoever holds it may be meant to' : f.listed === true ? '; a list shows it to them, so the app may let them' : f.shared === true ? '; it says of itself that others may have it, or its owner gave it to them' : f.line !== true ? `; ${f.list === true ? `${route(ask.line)} does not show it to them, and` : 'Trimates saw'} nothing${f.list === true ? ' else says' : ' that says'} that they should not` : f.form === true ? '; what else its page had filled in, as whether others may have it, is not known' : f.onlyThem === true ? '; whether somebody who signed up just now could do the same was not seen' : f.goesOn === true ? '; a list was read only in part, and it may show it to them further on' : f.alone === true ? '; it may have gone by itself, as another thing did that nobody had touched' : f.added === true ? '; it was put beside what was there, which stayed' : f.beside === true ? `; ${route(ask.own)} is shut to them, and this one may be made for others` : `; ${route(ask.own)} is shut to them`;
      // That a second text is found where the first was, does not say that the first is gone.
      if (f.how === 'change' && state !== 'held') return `${own} then read there what ${who} had written, on ${at}${why}`;
      return `${who} ${did[0]} what ${own} had written, on ${at}${why}`;
    }
    case 'tells': return f.own === true ? `the answers for two addresses differ, but not by whether someone has an account with them, on ${route(ask.known)}` : f.time === true ? `the answer for one of two addresses took clearly longer, on ${route(ask.known)}` : f.after !== undefined ? `the answers for an account that exists and for one that does not differ from about the ${num(f.after)}th wrong try on, on ${route(ask.known)}` : yes ? `the answers for an account that exists and for one that does not differ${f.header === true ? ' in a header' : f.words === true ? ` in words (both ${num(f.known)})` : ` (${num(f.known)} and ${num(f.unknown)})`}, on ${route(ask.known)}` : `the answers for an account that exists and for one that does not were the same, on ${route(ask.known)}`;
    case 'limit': {
      const sent = `${num(f.times)} wrong sign-ins in ${seconds(f.ms)} s`;
      if (ask.want === 'locks') return yes ? `after ${sent} for one account its right password was turned away, and another account from the same address got in${f.near === true ? '; whether it is shut for its owner elsewhere too could not be told' : ', and its own was shut out from a second address too' + (f.watched === undefined ? '' : `, and still ${seconds(f.watched)} s later; how long it stays shut is not known`)}, on ${route(ask.wrong)}` : f.near === true ? `after ${sent} for one account its right password was turned away from that address alone, and worked from another, on ${route(ask.wrong)}` : `after ${sent} for one account its right password still worked, on ${route(ask.wrong)}`;
      if (ask.want === 'round') return yes ? `after ${sent} the right password was turned away, and worked when the same account was written another way, on ${route(ask.wrong)}${f.counted === true ? '; that way has a limit of its own' : f.forged === true ? '; that way names another address, which the app may be right to believe behind its own proxy' : '; whether more tries that way would be stopped is not known'}` : `after ${sent} the right password was turned away, written another way too, on ${route(ask.wrong)}`;
      if (f.through === true) return `the app stopped wrong sign-ins at number ${num(f.at)}, and the right one then got in all the same, on ${route(ask.wrong)}`;
      return yes ? `${sent} were each ${answered(f.status)}, and the right one then worked, on ${route(ask.wrong)}${f.slower === true ? '; each took longer than the one before' : ''}; whether more would be stopped is not known` : `the app stopped wrong sign-ins ${num(f.at) ? `at number ${num(f.at)}` : `within ${num(f.times)}`}, on ${route(ask.wrong)}`;
    }
    case 'breaks': {
      const ended = (odd: string, then: string) => (state === 'held' ? `${odd} ended the app, ${then}` : `after ${odd} the app ended, ${then.replace(/^which/, 'and')}`);
      const unsure = state === 'held' ? '; started anew it ended so again, and stood with ordinary requests alone' : '; whether it was for that request could not be told';
      if (part.steps.some((s) => s.id === ask.odd && /^(?:OPEN|EMIT|MESSAGE)/.test(s.send))) {
        const odd = `one odd message, ${route(ask.odd)},`;
        return f.others === true ? `after ${odd} the app answered ${route(ask.other)} on another socket otherwise than before` : !yes ? `the app answered ${odd} or closed its socket for it, and went on answering others` : f.down === true && f.up !== true ? `${ended(odd, 'which did not come back')}${unsure}` : f.down === true ? `${ended(odd, 'and something started it again')}${unsure}` : f.silent === true ? `after ${odd} the app stopped answering${state === 'held' ? '' : ' the one who had sent it; whether others too could not be told, or it answered again later'}` : `${odd} got no answer or an error, and the app went on answering others`;
      }
      return !yes ? `the odd request was ${answered(f.status)} and the app went on answering, on ${route(ask.odd)}` : f.down === true && f.up !== true ? `${ended(`one odd request to ${route(ask.odd)}`, 'which did not come back')}${f.late === true ? '; it ended only a while after that request, and may have for another reason' : unsure}` : f.down === true ? `${ended(`one odd request to ${route(ask.odd)}`, 'and something started it again')}${unsure}` : f.silent === true ? `after one odd request to ${route(ask.odd)} the app stopped answering${state === 'held' ? '' : ' the one who had sent it; whether others too could not be told, or it answered again later'}` : f.spoilt !== undefined ? `after one odd request to ${route(ask.odd)}, ${route(ask.still)} was ${answered(f.spoilt)}, which had worked before` : f.worker === true ? `one odd request to ${route(ask.odd)} ended one of the app's processes, and another took its place` : f.waited !== undefined ? `${f.after === true ? `right after the app had answered one odd request to ${route(ask.odd)}` : `while one odd request to ${route(ask.odd)} was at work`}, ${route(ask.still)} took ${seconds(f.waited)} s longer` : `one odd request to ${route(ask.odd)} ${answered(f.status)}, and the app went on answering others`;
    }
    case 'shows': {
      const reader = part.steps.find((s) => s.id === ask.step)?.by ?? 'nobody';
      // A page only its sender gets harms nobody else.
      const self = part.steps.some((s) => s.files) && part.steps.every((s) => !s.files || s.by === reader);
      if (ask.page === true) return `${WHO[reader]}${self ? ', who had sent it,' : ''} ${yes ? 'got the uploaded file back as a page whose script a browser would run' : 'got the uploaded file back in a way in which a browser runs no script of it'}, on ${route(ask.step)}`;
      if (ask.status !== undefined) return `${WHO[part.steps.find((s) => s.id === ask.step)?.by ?? 'nobody']} was ${answered(f.status)}, on ${route(ask.step)}`;
      const what = ask.pattern === 'hash' ? "a password's hash" : ask.pattern === 'stack' ? 'where in the code an error came from' : ask.pattern === 'sql' ? "the database's own error" : ask.field !== undefined ? `a value at ${asData(String(ask.field))}` : ask.header !== undefined ? `the text it was searched for in its ${asData(String(ask.header))} header` : f.planted === true ? (/\{mark/.test(String(ask.has)) ? 'what had been written before' : `what ${/\{A\./.test(String(ask.has)) ? WHO.A : WHO.B} had signed up with`) : 'the text it was searched for';
      const has = yes !== (ask.lacks !== undefined);
      return `the answer to ${WHO[part.steps.find((s) => s.id === ask.step)?.by ?? 'nobody']} ${has ? 'holds' : 'does not hold'} ${what}, on ${route(ask.step)}`;
    }
    case 'takes': {
      const [one, odd] = [ask.plain, ask.odd].map((id) => part.steps.find((s) => s.id === id)?.files ?? {});
      const field = Object.keys(odd!).find((k) => JSON.stringify(odd![k]) !== JSON.stringify(one![k])) ?? '';
      const [p, o] = [one![field], odd![field]].map((x) => (typeof x === 'object' ? x : { kind: x ?? 'text', size: undefined, as: undefined, name: undefined }));
      if (f.out === true) return `a file whose name leads out of its folder was found outside it, on ${route(ask.out)}, where one with an ordinary name was not, after ${route(ask.odd)}`;
      const file = `${FILES[o!.kind]}${o!.size ? ` of ${o!.size} bytes` : ''}`;
      const under = f.disguised === true || (yes && (o!.as !== undefined || o!.name !== undefined)) ? ' under another type or name' : '';
      return yes ? `${file} was ${answered(f.status)}${under}, on ${route(ask.odd)}; ${f.kept === true ? 'it came back when it was read' : 'whether the app kept it is not known, and whether it should take it is for a person'}` : `${file} was ${answered(f.status)}${f.tried === true ? ', under another type and name too' : ''}, and ${FILES[p!.kind]}${o!.size ? ' of an ordinary size' : ''} was ${answered(f.plain)}, on ${route(ask.odd)}`;
    }
    case 'starts': {
      const [name, value] = Object.entries(part.with ?? {})[0] ?? ['a setting', null];
      const so = `started with ${name} ${value === null ? 'left out' : !secretSetting(name) && PLAIN_VALUE.test(value) ? `set to ${value}` : 'set to a value its code names'}, the app`;
      return f.stopped === true ? `${so} ended${f.named === true ? ', and its log names that setting' : ''}; started as it had been, it answered again, on ${route(ask.still)}` : `${so} answered as it had before, on ${route(ask.still)}`;
    }
    case 'again': return yes ? `${route(ask.list)} held ${num(f.more)} more of what the claim names after each of two starts, with nothing sent that adds one` : `${route(ask.list)} held no more of what the claim names after two more starts, and showed what a request added`;
    case 'keeps': return `${f.other === true ? 'what was read back is not as sent' : yes ? 'what was read back is' : 'what was read back is not'}${f.other === true ? '' : ' what the claim says'}${f.late === true ? ' a little later' : ''}, at ${asData(String(ask.at))} on ${route(ask.read)}${f.opened === true ? `, and ${route(ask.opens)} opened, which was shut before` : ''}`;
    case 'lasts': {
      const whose = f.all !== true || f.only === true ? 'the session it was sent from' : 'another session from before it';
      if (!yes) return `after ${route(ask.ends)} ${f.all === true ? 'both sessions from before it were' : 'the session it was sent from was'} turned away (${answered(f.status)}), on ${route(ask.door)}, and a new sign-in got in${f.left === undefined ? '' : `; that was ${seconds(f.ms)} s later, and whether it stays so until the token runs out is not known`}`;
      const minutes = Math.round(num(f.left) / 60);
      const token = f.left === undefined ? '' : `; it is a token that names its own end, ${minutes} min from then, and the app may mean it to last until then`;
      return `after ${route(ask.ends)} ${whose} ${f.back === true ? `was turned away, and ${f.waited === undefined ? 'once the person had signed in anew' : `${seconds(f.waited)} s later`} it opened` : 'still opened'} ${route(ask.door)}${f.back === true ? '' : `, ${seconds(f.ms)} s later`}${f.renewed === true ? ', by way of a new one the app gave for it' : ''}, which is shut to someone with no account${f.only === true ? '; only the session it was sent from did, and another was ended' : ''}${f.dropped === true ? '; it is a token that the page itself is to forget' : ''}${token}`;
    }
    case 'hears': {
      const whose = (id: unknown) => { const s = part.steps.find((x) => x.id === id); return `the open socket of ${s?.signed ? `an account signed in on ${route(s.signed)}` : WHO[s?.by ?? 'nobody']}`; };
      const what = `what ${WHO[part.steps.find((s) => s.id === ask.does)?.by ?? 'nobody']} had sent, on ${route(ask.does)},`;
      const to = `${whose(ask.heard)}${event}`;
      const all = f.open === true ? '; someone with no account received it as well, so the app may mean it for all' : '';
      const closed = f.refused === true ? '; the app did not let its socket in' : f.closed === true ? '; the app had closed it' : '';
      if (ask.many === true) return yes ? `${num(f.times)} messages in ${seconds(f.ms)} s, ${route(ask.does)}, each arrived at ${to}; whether more would be stopped is not known` : `${f.closed === true ? 'the app closed the socket that sent them' : 'the app stopped passing them on'} after ${num(f.got)} of ${num(f.times)} messages, ${route(ask.does)}`;
      if (ask.ends !== undefined) {
        const after = `${seconds(f.ms)} s after ${route(ask.ends)}`;
        return yes ? `${what} still arrived at ${to}, ${after}${f.shut === true ? `; ${route(ask.door)} was shut to them before that` : '; that the app had ended their session was not seen'}${all}` : `${what} arrived at ${to} before, and not ${after}, when another socket received it${closed}`;
      }
      if (ask.want === 'nothing') return yes ? `${what} arrived at ${whose(ask.may)} and not at ${to}; whether it should is for a person` : `${what} arrived at ${to}`;
      return yes ? `${what} arrived at ${to}${f.renamed === true ? ', but under another name' : ''}${all}` : `${what} arrived at ${whose(ask.may)} and not at ${to}${closed}`;
    }
  }
}

const mailed = (part: PlanPart) => /\{[AB]\.(?:code|link|token)\}/.test(JSON.stringify(part.steps));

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
  let went: string[] | undefined;
  try {
    const o = record(JSON.parse(text ?? 'null'));
    if (o.format === 'trimates-plans/1' && Array.isArray(o.plans)) all = o.plans;
    if (Array.isArray(o.entered)) went = o.entered.slice(0, 20).filter((r): r is string => typeof r === 'string' && /^POST \/[\x21-\x7e]{0,200}$/.test(r));
  } catch {}
  const limiter = c.plans.some((p) => p.parts.some((x) => x.kind === 'limit')) ? limiterIn(c.files) : undefined;
  // As the VM takes them: one way in for the whole copy, whichever plan holds it.
  const people: NonNullable<Plan['people']> = Object.assign({}, ...c.plans.map((p) => p.people ?? {}));
  const how = Object.values(people).map((s) => s.send);
  const known = inCode(c.files);
  return c.plans.map((plan) => {
    const got = record(all.find((x) => record(x).id === plan.id));
    const parts = plan.parts.map((part, i): PartResult => {
      const r = record(Array.isArray(got.parts) ? got.parts[i] : undefined);
      const name = (send: string) => {
        const e = eventOf(send);
        const page = FORM.exec(send)?.[1];
        if (page) return `the form of ${asData(routeOf(`GET ${page}`, c.routes)?.slice(4) ?? page.split('?')[0]!)}`;
        return LINK.test(send) ? 'the link in its mail' : send === 'MESSAGE' ? 'a message on its socket' : e !== undefined && !known(e) ? 'an event' : asData(routeOf(send, c.routes) ?? send.split('?')[0]!);
      };
      const by = new Map(part.steps.map((s) => [s.id, name(s.send)]));
      const route = (id: unknown) => by.get(String(id)) ?? 'the route asked';
      const sent = Array.isArray(r.sent) ? r.sent.slice(0, 200).map((x) => String(record(x).id)) : [];
      const routes = [...new Set(sent.flatMap((id) => (by.has(id) ? [by.get(id)!] : [])))];
      const none = (kind: NoneKind, said: string): PartResult => ({ state: 'none', kind, said, routes });
      if (c.notStarted) return none('not-started', c.notStarted);
      if (r.state === 'none') return none(NONE.find((k) => k === r.kind) ?? 'stopped', asData(c.say(String(r.why ?? 'no reason was given')), 240));
      if (r.state !== 'held' && r.state !== 'seen' && r.state !== 'refuted') return none('stopped', 'the VM said nothing of it');
      const startsAgain = part.kind === 'starts' || part.kind === 'again';
      const state = (startsAgain || part.kind === 'lasts') && r.state === 'held' ? 'seen' : r.state;
      const said = sentence(part, state, record(r.facts), route, typeof part.ask.event === 'string' && known(part.ask.event) ? `, as ${asData(part.ask.event)}` : '');
      // That a mail came is known from the copy, whatever the code reads like.
      const standIn = mailed(part) || people.confirm ? 'a stand-in for its mail server, run by Trimates, had a part in it' : undefined;
      if (state === 'seen' && record(r.facts).shown !== true) return { state: 'seen', said: `${said}${standIn ? `; ${standIn}` : ''}${part.kind === 'limit' && part.ask.want === 'none' && limiter ? `. The code speaks of a limit, at ${limiter}` : ''}`, routes };
      if (state === 'refuted' && part.kind === 'breaks' && putsOff(c.files, num(record(r.facts).status) < 400 ? undefined : route(part.ask.odd))) return none('control-failed', `${said}; but the code does some work later, and only a few seconds were watched`);
      const happened = state !== 'refuted';
      const rule = part.kind === 'shows' && part.ask.pattern !== undefined && part.ask.pattern !== 'hash' ? 'error-detail' : record(r.facts).twice === true ? (num(record(r.facts).status) >= 500 ? 'error-detail' : 'plan-page') : 'plan';
      // How the people came to be is on the way too.
      const entered = [...how, ...(went ?? [])].map(name);
      // Where the VM does not say it, any route may have made them.
      const unsaid = !went && part.steps.some((s) => s.by !== 'nobody' || /\{(?:A|B)\./.test(JSON.stringify(s)));
      // Code of any route may run as the app starts, so there every setting counts, but the one the copy was started without.
      // Nor is it known here which route a link leads to.
      const byLink = [...part.steps, ...Object.values(people)].some((s) => LINK.test(s.send));
      // Nor what a page's form calls.
      const byForm = [...part.steps, ...Object.values(people)].some((s) => FORM.test(s.send));
      const on = startsAgain || unsaid || byLink || byForm ? [] : [...new Set([...routes, ...entered])];
      const others = c.held.names?.(rule, on, happened).filter((n) => !Object.hasOwn(part.with ?? {}, n));
      const why = part.with && others?.length === 0 ? undefined : c.held(rule, on, happened) ?? standIn;
      if (why) return happened ? { state: 'seen', said: `${said}; but ${why}`, routes } : none('setting', `${said}; but ${why}`);
      return state === 'seen' ? { state: 'shown', said: `${said}; whether that is meant is for the owner to say`, routes } : { state, said, routes };
    });
    const states = new Set(parts.map((p) => p.state));
    // A claim with two faults must not go because one was refuted, nor stand whole because one was held.
    // What no part tried is open as well. That one answer lacks one thing says nothing of the others a claim speaks of, nor
    // that one file was refused of the next one,
    // whether or not the plan says that it left them out.
    const narrow = states.has('refuted') && plan.parts.some((p) => p.kind === 'shows' || p.kind === 'takes');
    const state = states.size === 1 && !plan.partly && !narrow ? parts[0]!.state : !plan.partly && [...states].every((s) => s === 'held' || s === 'shown') ? 'shown' : ['held', 'shown', 'seen'].some((s) => states.has(s as PartState)) ? 'seen' : 'none';
    return { id: plan.id, claim: asData(plan.claim ?? '', 300), state, parts, ...(plan.partly ? { partly: asData(plan.partly, 300) } : {}) };
  });
}
