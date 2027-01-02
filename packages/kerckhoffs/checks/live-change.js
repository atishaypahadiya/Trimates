// The first check that changes something on purpose, in a throwaway copy
// alone (lib/copy.js): whether one test person can change a record that
// another one just made. The code has to show that the request reaches that
// record only (lib/app/change.js). What the app answers proves nothing, so
// each step is read back: the record holds the word that was sent, and a
// second record is as it was.

import { randomBytes } from 'node:crypto';

const LAST_ID = /\/:\w+(?:\{(?:\{[\d,]+\}|[^}])+\})?$/;
const MOST_ROUTES = 40;
const MOST_VALUES = 20_000;
// An id goes into a path, and the path into the report.
const PLAIN_ID = /^[\w.~-]{1,64}$/;

const word = () => `kerckhoffs${randomBytes(6).toString('hex')}`;
const bodyOf = (fields, w) => Object.fromEntries(fields.map(({ name, kind }) => [name, { text: w, mail: `${w}@example.invalid`, address: `https://example.invalid/${w}`, number: 1, yes: true, list: [], moment: '2030-01-01T00:00:00.000Z', day: '2030-01-01' }[kind]]));

function objectsIn(json) {
  const out = [];
  const queue = [json];
  for (let i = 0; i < queue.length && i < MOST_VALUES; i++) {
    const v = queue[i];
    if (!v || typeof v !== 'object') continue;
    if (!Array.isArray(v)) out.push(v);
    for (const q of Object.values(v)) if (q && typeof q === 'object') queue.push(q);
  }
  return out;
}
const holds = (o, w) => Object.values(o).some((v) => typeof v === 'string' && v.includes(w));
const idIn = (o, param) => {
  for (const k of [param, 'id', '_id', 'uuid']) {
    const v = Object.hasOwn(o, k) ? o[k] : undefined;
    if ((typeof v === 'number' && Number.isFinite(v) || typeof v === 'string') && PLAIN_ID.test(String(v))) return String(v);
  }
  return null;
};

// How many stand in the list that holds the record of this id.
const lengthWith = (res, id, param) => {
  const lists = [res.json, ...objectsIn(res.json).flatMap((o) => Object.values(o))].filter(Array.isArray);
  return lists.find((l) => l.some((o) => o && typeof o === 'object' && !Array.isArray(o) && idIn(o, param) === id))?.length ?? Infinity;
};

// plans: [{ r, plan }]. send and each are the probe's own. told(r, outcome, why) says how it went, seen(r, requests, whose) what was proved,
// whose: what shows that the record was not meant for both. Gives back how many were not reached.
export async function changeAsAnother(plans, { send, each, told: say, seen: prove }) {
  let left = Math.max(0, plans.length - MOST_ROUTES);
  for (const { r, plan } of plans.slice(MOST_ROUTES)) say(r, 'skipped', `only ${MOST_ROUTES} routes are tried in this way`);
  for (const { r, plan } of plans.slice(0, MOST_ROUTES)) {
    let [begun, rows] = [false, 0];
    const told = (...row) => { rows++; say(...row); };
    const seen = (...row) => { rows++; prove(...row); };
    await each(`object-ownership ${r.method} ${r.path}`, async () => {
      begun = true;
      const { param, change, make, list, read } = plan;
      const unclear = (why) => told(r, 'unclear', why);
      const ask = (method, path, as, body, form) => send({ method, path, as, ...(body ? { body, ...(form ? { form: true } : {}) } : {}) });
      const failed = (res) => (res.turned ? 'the app turned it away for the missing form token' : res.status >= 400 || !res.status ? `it answered ${res.status}` : null);

      const listed = async (w, as) => { const o = list && objectsIn((await ask('GET', list, as)).json).find((q) => holds(q, w)); return o ? idIn(o, param) : null; };
      const fresh = async (as = 'a') => {
        const w = word();
        const res = await ask('POST', make.path, as, bodyOf(make.send, w), make.form);
        if (failed(res)) return { why: `the first person could make no record to change: to POST ${make.path} ${failed(res)}` };
        const answered = objectsIn(res.json);
        const mine = answered.find((o) => holds(o, w) && idIn(o, param)) ?? (answered.length && idIn(answered[0], param) ? answered[0] : null);
        const id = mine ? idIn(mine, param) : await listed(w, as);
        return id === null ? { why: 'the record the first person made was not found again' } : { id, w, res };
      };
      const at = (path, id) => path.replace(LAST_ID, () => `/${encodeURIComponent(id)}`);
      const among = (res, id) => objectsIn(res.json).find((o) => idIn(o, param) === id) ?? null;
      const look = async (id, as = 'a') => {
        const res = await ask('GET', read ? at(read, id) : list, as);
        const o = res.status === 200 ? among(res, id) : null;
        return { res, o, text: o && JSON.stringify(o) };
      };

      const first = await fresh();
      if (first.why) { unclear(first.why); return; }
      const second = await fresh();
      if (second.why) { unclear(second.why); return; }
      if (first.id === second.id) { unclear('two records that were made one after the other have the same id'); return; }
      const was = await look(first.id);
      const beside = await look(second.id);
      if (!was.o || !beside.o || !holds(was.o, first.w) || !holds(beside.o, second.w)) { unclear('the records the first person made could not be read back'); return; }

      // Asked before the change, which may put the record into other hands.
      const byThem = read ? await look(first.id, 'b') : null;
      const kept = !!byThem && !byThem.o && ([403, 404].includes(byThem.res.status) || byThem.res.status === 200 && /^\s*(?:null|\{\s*\}|\[\s*\])?\s*$/.test(byThem.res.text));

      const path = at(r.path, first.id);
      const theirs = word();
      const tried = await ask(r.method, path, 'b', bodyOf(change.send, theirs), change.form);
      const after = await look(first.id);
      const besideAfter = await look(second.id);
      if (after.o && holds(after.o, theirs)) {
        if (besideAfter.text !== beside.text) { unclear('the second person changed the record, and another one changed with it, so what the request did is not known'); return; }
        const proof = [first.res, second.res, was.res, beside.res, ...(byThem ? [byThem.res] : []), tried, after.res, besideAfter.res];
        if (kept) { seen(r, proof, `the app ${byThem.res.status === 200 ? 'gives b nothing' : `answers b ${byThem.res.status}`} when b asks to read the record`); return; }
        // Whoever has the link may be meant to read it and to change it, and no list would say so.
        if (read) { unclear(`the second person changed a record that the first had made, and ${byThem.o ? 'the app lets the second person read it as well, so it may be meant to be shared' : 'what the app answered when they asked to read it did not say whether it is theirs to see'}`); return; }
        if (!list) { unclear('the second person changed a record that the first had made, and no route that may be asked lists them, so nothing shows whether such records are meant to be shared'); return; }
        const theirOwn = await fresh('b');
        const [ofA, ofB] = [await ask('GET', list, 'a'), await ask('GET', list, 'b')];
        if (!among(ofA, first.id) || ofB.status !== 200 || !ofB.json) { unclear('the second person changed a record that the first had made, and the list of them did not say whose records it shows'); return; }
        if (among(ofB, first.id) || among(ofB, second.id)) { unclear("the second person changed a record that the first had made, and the app's own list shows it to both, so it may be meant to be shared"); return; }
        // Cut at a page, the list of b may only end before it comes to the record. It is whole where it shows what b just made and is shorter than another page that was given.
        if (theirOwn.why || !among(ofB, theirOwn.id) || lengthWith(ofB, theirOwn.id, param) >= lengthWith(ofA, first.id, param)) { unclear('the second person changed a record that the first had made, and their list does not show it, but may be longer than what it showed'); return; }
        seen(r, [...proof, theirOwn.res, ofA, ofB], "the app's list shows b neither of them");
        return;
      }
      // A request that changes nothing for its owner either says nothing of who may.
      const ours = word();
      const own = await ask(r.method, path, 'a', bodyOf(change.send, ours), change.form);
      const now = await look(first.id);
      if (!now.o || !holds(now.o, ours)) { unclear(`the record did not change for the second person, and not for its owner either${failed(own) ? `: ${failed(own)}` : ''}`); return; }
      told(r, null, null);
    });
    if (rows) continue;
    if (begun) say(r, 'unclear', 'the requests for it were not asked to the end');
    else { left++; say(r, 'skipped', 'no time was left to ask it'); }
  }
  return left;
}
