// Whether a session from before still opens a door after its owner signed out, or has a new password.
// Never more than seen. An app whose sessions are signed tokens keeps no list of them, and lets each run out by itself:
// many mean it so, and clearing the cookie draws no line against the token that was in it. One that does keep a list and
// forgets to strike a session off looks the same from here.
import { randomBytes } from 'node:crypto';
import { jar } from './forms.mjs';

export const NEW = 'new.password';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function checkLasts(part, by, where, { no, text }) {
  const [door, ends] = [by.get(part.ask.door), by.get(part.ask.ends)];
  if (door === ends) no(`${where} asks two things of one step`);
  if (!['A', 'B'].includes(door.by) || !door.send.startsWith('GET ')) no(`${where}: door is a GET by A or B`);
  if (part.ask.all !== undefined && part.ask.all !== true) no(`${where}: all is true, of a sign-out that is to end every session of the person, or left out`);
  if (ends.by !== door.by) no(`${where}: ends is the sign-out or the change by the same person as door`);
  const marks = part.steps.filter((s) => /\{mark2?\}/.test(text(s)));
  if (!marks.some((s) => s !== ends && s.by === door.by && !s.send.startsWith('GET ') && text(s).includes('{mark}')) || marks.some((s) => s.by !== door.by || s === ends)) no(`${where}: ${door.by} alone writes {mark} first, for door to show, or there is nothing to know its answer by`);
  if (part.steps.some((s) => s !== ends && text(s).includes(`{${NEW}}`))) no(`${where}: {${NEW}} is for the step that ends names`);
}

// What a browser holds may open the door in more ways than one: a cookie that is turned away can hide that the token
// beside it is not.
function apart(session) {
  const cookies = (session.cookie ?? '').split('; ').filter(Boolean);
  const each = [...(session.cookie && session.bearer ? [{ cookie: session.cookie }, { bearer: session.bearer }] : []), ...(cookies.length > 1 ? cookies.slice(0, 6).map((cookie) => ({ cookie })) : [])];
  return [session, ...each];
}

// Seconds until a signed token in it ends, as the token itself says.
function leftOf(session, now) {
  const ends = `${session.cookie ?? ''}; ${session.bearer ?? ''}`.match(/\bey[\w-]{8,}\.[\w-]{8,}\.[\w-]+/g)?.flatMap((t) => {
    try {
      const { exp } = JSON.parse(Buffer.from(t.split('.')[1], 'base64url').toString('utf8'));
      return Number.isFinite(exp) ? [exp - now / 1000] : [];
    } catch {
      return [];
    }
  }) ?? [];
  return ends.length ? Math.max(0, Math.round(Math.max(...ends))) : undefined;
}

export async function lasts({ part, ask, step, go, has, need, none, prepare, words, copy, people: p, turnedAway, newMark, ok, renewals, patient }) {
  const [door, ends] = [step('door'), step('ends')];
  const w = door.by;
  const change = JSON.stringify([ends.json, ends.form]).includes(`{${NEW}}`);
  // Those of other browsers live on after a sign-out as a rule, and after a new password they should not.
  const wide = change || ask.all === true;
  words.set(NEW, `Bb2!${randomBytes(6).toString('hex')}`);
  await prepare();
  const as = async (session, s) => { const was = p[w].session; p[w].session = session; try { return await go(s); } finally { p[w].session = was; } };
  // What is good for one use is renewed with each, and whoever holds a copy gets the new one.
  const look = async (session) => { const r = await as(session, door); if (ok(r) && session.cookie) session.cookie = jar(session, r).cookie ?? session.cookie; return { opens: ok(r) && has(r, 'mark'), shut: turnedAway(r), status: r.status }; };
  const first = p[w].session;
  // A list of a person's sessions may hold the newest few, and a sign-out everywhere end no more than those.
  if (ask.all) for (let i = 0; i < 5; i++) need(await p.enter?.(w), 'the person could not be signed in often enough');
  // Other doors give sessions of another kind, as one for the app on a phone.
  const doors = wide ? (copy.routes ?? []).filter((x) => /^POST \/[^:*{[]*$/.test(x) && /token|log-?in|sign-?in|session|auth/i.test(x) && !/refresh|renew|sign-?up|log-?out|sign-?out|callback|reset|forgot|csrf/i.test(x)).slice(0, 4) : [];
  const others_ = [];
  for (const x of doors) { const session = await p.enter?.(w, x); if (session) others_.push(session); }
  const second = await p.enter?.(w);
  if (!second) none('no-sign-in', 'the person could not be signed in once more, which this needs');
  need(turnedAway(await go(door, 'nobody')), 'someone with no account was not turned away there either');
  need((await look(second)).opens, `${w} did not read back what ${w} had written`);
  if (wide) need((await look(first)).opens, 'the app keeps one session at a time, so none from before was left to try');
  const ways = async (session) => { const all = []; for (const s of apart(session)) if ((await look(s)).opens) all.push(s); return all; };
  // The one a new password is set from is often meant to go on; what somebody else holds is not.
  const [own, others] = [await ways(second), wide ? await ways(first) : []];
  if (others.length) for (const s of others_) others.push(...(await ways(s)));
  // Some are new after every use, and then the old one is turned away for that.
  need(own.length && (!wide || others.length), 'a session opened it once and not again, before anything had ended it');

  const r = await as(second, ends);
  p[w].session = undefined;
  need(r.status >= 200 && r.status < 400, `${ends.send} was answered ${r.status || 'nothing'}`);
  const began = copy.now();
  const tryAll = async (all) => { const got = []; for (const s of all) got.push({ s, ...(await look(s)) }); return got; };
  const [mine, theirs] = [await tryAll(own), await tryAll(others)];
  const all = [...theirs, ...mine];
  // What is left may open nothing by itself and be good for a new one.
  let unsure;
  if (!all.some((x) => x.opens)) for (const session of wide ? [first, second] : [second]) for (const x of await renewals(session)) {
    if (!x.session) unsure ||= x.unsure;
    else if ((await look(x.session)).opens) all.push({ s: x.session, opens: true, renewed: true });
  }
  const open = all.find((x) => x.opens);
  // Whether the app meant the browser to be out at all. A token beside no cookie is the page's own to forget.
  const cleared = open && !change && second.cookie ? await look({ cookie: (r.form ? r.form.jar : jar(second, r)).cookie }) : undefined;

  let fresh;
  if (change) {
    const is = p[w].is;
    const old = is.password;
    is.password = words.get(NEW);
    fresh = await p.enter(w);
    if (!fresh) is.password = old;
    need(fresh, 'the new password did not sign in, so whether it was changed is not known');
    is.password = old;
    const still = await p.enter(w);
    is.password = words.get(NEW);
    p[w].session = fresh;
    need(!still, 'the old password still signed in after the change');
  } else {
    fresh = await p.enter(w);
    p[w].session = fresh;
    need(fresh, 'signing in once more did not work after it');
  }
  need((await look(fresh)).opens, 'a new sign-in did not open it either');
  const facts = { status: all[0].status, ms: copy.now() - began, ...(change ? { change } : {}), ...(wide ? { all: true } : {}) };
  if (!open) {
    need(all.every((x) => x.shut), `the session from before was answered ${all.find((x) => !x.shut)?.status || 'nothing'}`);
    need(!unsure, unsure);
    // An app may note that a person is out, and not which session: then the next sign-in lets the old one in again.
    if (!(await tryAll(all.map((x) => x.s))).some((x) => x.opens)) {
      const left = leftOf(second, copy.now());
      if (!left) return { state: 'refuted', facts };
      // A list of ended tokens may forget one long before it runs out.
      await sleep(patient(copy.laterMs));
      if (!(await tryAll(all.map((x) => x.s))).some((x) => x.opens)) return { state: 'refuted', facts: { ...facts, ms: copy.now() - began, left } };
      facts.waited = copy.now() - began;
    }
    facts.back = true;
  }
  if (open?.renewed) facts.renewed = true;
  if (!facts.back && !change && second.cookie) need(!cleared.opens, 'the sign-out left the browser itself signed in');
  // Something new, which no store beside the app can have kept from before.
  words.set('mark', newMark());
  for (const s of part.steps) if (s !== door && s !== ends) { const x = await go(s); need(x.status >= 200 && x.status < 400, `${s.send} was answered ${x.status || 'nothing'} the second time`); }
  need((await look(fresh)).opens, 'what was written after it was not there');
  const last = await tryAll(all.map((x) => x.s));
  need(last.some((x) => x.opens), 'it opened once more after that, and then no longer');
  const left = leftOf(last.find((x) => x.opens).s, copy.now());
  const only = wide && !last.slice(0, theirs.length).some((x) => x.opens);
  return { state: 'seen', facts: { ...facts, shown: true, ms: copy.now() - began, ...(left === undefined ? {} : { left }), ...(only ? { only } : {}), ...(!change && !second.cookie ? { dropped: true } : {}) } };
}
