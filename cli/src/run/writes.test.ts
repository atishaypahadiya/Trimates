import { createServer, type Server } from 'node:http';
import { afterAll, describe, expect, it } from 'vitest';
// @ts-expect-error the VM's own program, plain JavaScript
import { columnFor, inOrder, writePass, writes } from '../../vmrun/guest/writes.mjs';
// @ts-expect-error Kerckhoffs' own, plain JavaScript
import { notACopy } from '../../../packages/kerckhoffs/lib/copy.js';
import { readWrites, routesToWrite } from './writes.js';

const open: Server[] = [];
afterAll(() => open.forEach((s) => { s.close(); s.closeAllConnections(); }));

type Row = Record<string, string>;
type Ask = { id?: string; who?: string; body: Row };
type Said = { status: number; json?: unknown; endless?: true };
type Result = { why?: string; stopped?: { after: string }; proofs: { route: string; as: string; did: string; table: string; request: object }[]; sent: { route: string; as?: string; refused?: true; why?: string }[] };
const A = { cookie: 'sid=a' };
const B = { cookie: 'sid=b' };
const ROUTES = ['DELETE /notes/:id', 'PATCH /notes/:id', 'POST /notes'];

// An app of notes whose every rule can be given, and its one table. sent: every request but the control's.
async function house(rules: { make?: (q: Ask) => Said; change?: (q: Ask) => Said; drop?: (q: Ask) => Said; table?: string; dies?: string } = {}) {
  const rows = new Map<string, Row>();
  const sent: string[] = [];
  const all: string[] = [];
  let n = 0;
  let dead = false;
  const add = (q: Ask): Said => { const id = `${++n}`; rows.set(id, { ...q.body, id, owner: q.who ?? '-' }); return { status: 201, json: { id } }; };
  const put = (q: Ask): Said => { rows.set(q.id!, { ...rows.get(q.id!)!, ...q.body }); return { status: 200 }; };
  const gone = (q: Ask): Said => { rows.delete(q.id!); return { status: 200 }; };
  const no = (q: Ask): Said | undefined => (!q.who ? { status: 401 } : rows.get(q.id!)?.owner !== q.who ? { status: 403 } : undefined);
  const make = rules.make ?? ((q: Ask) => (q.who ? add(q) : { status: 401 }));
  const change = rules.change ?? ((q: Ask) => no(q) ?? put(q));
  const drop = rules.drop ?? ((q: Ask) => no(q) ?? gone(q));
  const app = createServer((q, s) => {
    let text = '';
    q.on('data', (d) => (text += d));
    q.on('end', () => {
      all.push(`${q.method} ${q.url}`);
      if (dead) return void s.destroy();
      if (q.url === '/') return void s.writeHead(200).end('hi');
      sent.push(`${q.method} ${q.url}`);
      const ask: Ask = { id: q.url!.split('/')[2], who: /sid=(\w)/.exec(q.headers.cookie ?? '')?.[1], body: text ? (JSON.parse(text) as Row) : {} };
      const r = q.method === 'POST' ? make(ask) : q.method === 'DELETE' ? drop(ask) : change(ask);
      if (rules.dies === q.method) dead = true;
      s.writeHead(r.status, { 'content-type': 'application/json' });
      if (r.endless) s.write('{');
      else s.end(JSON.stringify(r.json ?? {}));
    });
  });
  await new Promise<void>((ok) => app.listen(0, '127.0.0.1', ok));
  open.push(app);
  const t = { schema: 'public', table: rules.table ?? 'notes', columns: [{ n: 1, name: 'id' }], unique: [{ key: true, cols: [1] }] };
  const holds = (id: string, mark: string) => JSON.stringify(rows.get(id) ?? '').includes(mark);
  const store = {
    find: (mark: string) => [...rows.keys()].filter((id) => holds(id, mark)).map((id) => ({ t, key: 'id', id, table: `public.${t.table}` })),
    there: (row: { id: string }) => rows.has(row.id),
    holds: (row: { id: string }, mark: string) => holds(row.id, mark),
    named: (row: { id: string }, param: string, path: string) => (columnFor(t, 'id', param, path) ? row.id : undefined),
  };
  const url = `http://127.0.0.1:${(app.address() as { port: number }).port}`;
  const go = (more: object = {}): Promise<Result> => writes({ url, routes: ROUTES, pair: [A, B], store, wait: 1, ...more });
  return { url, rows, sent, all, go, add, put, gone };
}
const did = (r: Result) => r.proofs.map((p) => `${p.as} ${p.did} by ${p.route}`);

describe('requests that write are sent to nothing', () => {
  const WORD = 'c'.repeat(32);
  const copied = (word: string) => notACopy(word, { at: '/run/x/copy', uid: 1000, read: () => WORD, stat: (f: string) => ({ uid: 0, mode: 0o640, isDirectory: () => f === '/run/x', isFile: () => f !== '/run/x' }) });
  const refused = async (over: object, recipe: object = {}) => {
    const h = await house({ make: (q) => h.add(q) });
    const r: Result = await writePass({ recipe: { url: h.url, mark: 'a'.repeat(32), env: {}, writes: { routes: ROUTES }, ...recipe }, word: WORD, kept: false, notACopy: copied, database: 'postgresql://app:app@127.0.0.1:5432/app', psql: '/usr/bin/false', ...over });
    expect([h.all, r.sent, r.proofs]).toEqual([[], [], []]);
    return r.why;
  };
  it('outside a copy, whatever word is given', async () => {
    expect(await refused({ notACopy: (w: string) => notACopy(w, { at: '/nowhere/trimates/copy', uid: 1000 }) })).toContain('there is no /nowhere/trimates/copy');
  });
  it('without the word, or with another', async () => {
    expect(await refused({ word: undefined })).toContain("none of a launcher's");
    expect(await refused({ word: 'd'.repeat(32) })).toContain('not the one in');
  });
  it('while somebody is to look at the app, or the VM is kept', async () => {
    expect(await refused({}, { hold: 20 })).toContain('held for somebody to look at');
    expect(await refused({ kept: true })).toContain('the VM is kept');
  });
  it('where the database is not the copy’s own', async () => {
    expect(await refused({})).toContain('could not be asked');
    expect(await refused({ database: 'postgresql://app:app@db.example.com/app' })).toContain('not on 127.0.0.1');
    expect(await refused({}, { mark: undefined })).toContain('no mark');
    expect(await refused({}, { env: { DATABASE_URL: 'postgres://u:p@db.example.com/app' } })).toContain('DATABASE_URL names another database');
  });
});

describe('what is sent, and in which order', () => {
  it('is make, change, delete, and then the same for what belongs to an account', () => {
    expect(inOrder(['DELETE /users/:id', 'DELETE /notes/:id', 'POST /users', 'PATCH /notes/:id', 'POST /notes']).send.map((r: { route: string }) => r.route)).toEqual(['POST /notes', 'PATCH /notes/:id', 'DELETE /notes/:id', 'POST /users', 'DELETE /users/:id']);
  });
  it('is nothing that ends a sign-in, and nothing that may reach more than one row', () => {
    const never = ['POST /logout', 'POST /auth/sign-out', 'POST /userSignOut', 'PUT /me/password', 'POST /password-reset', 'DELETE /sessions/:id', 'DELETE /notes', 'PATCH /notes', 'POST /notes/clear', 'POST /delete-account', 'DELETE /teams/:teamId/notes/:id', 'DELETE /files/*', 'GET /notes'];
    expect(inOrder(never).send).toEqual([]);
    expect(inOrder(never).not.every((r: { why: string }) => r.why)).toBe(true);
    expect(inOrder(never).not).toHaveLength(never.length);
    expect(inOrder(['POST /lessons', 'POST /presets', 'POST /hotplates']).send).toHaveLength(3);
  });
  it('names a row only by what is its own', () => {
    const t = { table: 'notes', columns: [{ n: 1, name: 'id' }, { n: 2, name: 'slug' }, { n: 3, name: 'status' }], unique: [{ key: true, cols: [1] }, { key: false, cols: [2] }] };
    expect(['id', 'noteId', 'note_id', 'slug', 'status', 'userId'].map((p) => columnFor(t, 'id', p, `/notes/:${p}`))).toEqual(['id', 'id', 'id', 'slug', undefined, undefined]);
  });
});

describe('what counts as proved', () => {
  it('is nothing in an app that asks who somebody is', async () => {
    const r = await (await house()).go();
    expect(r.proofs).toEqual([]);
    expect(r.sent.map((s) => s.refused)).toEqual([true, true, true, true, true]);
  });

  it('is a row that holds the word a stranger’s request carried, and not an answer that says it was made', async () => {
    const h = await house({ make: (q) => h.add(q) });
    expect(did(await h.go({ routes: ['POST /notes'] }))).toEqual(['a stranger made by POST /notes']);
    const r = await (await house({ make: () => ({ status: 201, json: { id: '1' } }) })).go({ routes: ['POST /notes'] });
    expect(r.proofs).toEqual([]);
    expect(r.sent[0]!.why).toContain('no row was found that holds');
  });

  it('is not a request that was turned away and written down', async () => {
    const h = await house({ make: (q) => (h.add(q), { status: 404 }) });
    expect((await h.go({ routes: ['POST /notes'] })).proofs).toEqual([]);
  });

  it('is a change that stands in the other person’s row, and not one that is only answered', async () => {
    const h = await house({ change: (q) => (q.who ? h.put(q) : { status: 401 }) });
    expect(did(await h.go())).toEqual(['another person changed by PATCH /notes/:id']);
    expect((await (await house({ change: () => ({ status: 200 }) })).go()).proofs).toEqual([]);
  });

  it('is a row of the pass’s own that is gone, and not one that is still there, or that went with others', async () => {
    const h = await house({ drop: (q) => h.gone(q) });
    expect(did(await h.go())).toEqual(['a stranger deleted by DELETE /notes/:id', 'another person deleted by DELETE /notes/:id']);
    expect((await (await house({ drop: () => ({ status: 204 }) })).go()).proofs).toEqual([]);
    const all = await house({ drop: () => (all.rows.clear(), { status: 200 }) });
    expect((await all.go()).proofs).toEqual([]);
  });

  it('is never tried on a row the pass did not make', async () => {
    const h = await house({ drop: (q) => h.gone(q), change: (q) => h.put(q) });
    h.rows.set('theirs', { id: 'theirs', text: 'kept' });
    await h.go();
    expect(h.rows.get('theirs')).toEqual({ id: 'theirs', text: 'kept' });
    // What it made stands in a table of another name, so the id in the path may be another thing's.
    const other = await house({ drop: (q) => other.gone(q), table: 'documents' });
    expect((await other.go()).proofs).toEqual([]);
    expect(other.sent.filter((s) => /^(?:DELETE|PATCH)/.test(s))).toEqual([]);
  });

  it('is not judged of a person whose sign-in is no longer taken', async () => {
    let ended = false;
    const h = await house({ make: (q) => (!q.who || ended ? { status: 401 } : h.add(q)), change: () => ((ended = true), { status: 401 }) });
    const r = await h.go();
    expect(r.proofs).toEqual([]);
    expect(r.sent.filter((s) => s.as === 'another person').map((s) => s.refused)).toEqual([undefined, undefined]);
    expect(r.sent.at(-1)!.why).toContain('sign-in');
  });

  it('is only what a stranger did where there is no second person', async () => {
    const h = await house({ change: (q) => h.put(q) });
    expect(did(await h.go({ pair: [A] }))).toEqual(['a stranger changed by PATCH /notes/:id']);
    const none = await (await house()).go({ pair: undefined });
    expect(none.sent.map((s) => s.as)).toEqual(['a stranger', 'a stranger', 'a stranger']);
  });
});

describe('the pass', () => {
  it('asks a page after each request, and stops with the route after which nothing answers', async () => {
    const h = await house({ dies: 'PATCH', change: (q) => h.put(q) });
    const r = await h.go();
    expect(r.stopped).toEqual({ after: 'PATCH /notes/:id' });
    expect(r.sent.find((s) => s.route === 'DELETE /notes/:id')!.why).toBe('the app had stopped answering');
    const well = await house();
    await well.go();
    expect(well.all.filter((_, i) => i % 2)).toEqual(well.sent.map(() => 'GET /'));
  });

  it('waits no longer than its time for an answer that never ends, and still looks for what was done', async () => {
    const h = await house({ make: (q) => ({ ...h.add(q), endless: true }) });
    expect(did(await h.go({ routes: ['POST /notes'], patience: 100 }))).toEqual(['a stranger made by POST /notes']);
  });

  it('gives the fields a refusal asks for, and keeps the request of a proof without what it carried', async () => {
    const h = await house({ make: (q) => (typeof q.body.label !== 'string' ? { status: 400, json: { issues: [{ path: ['label'], message: 'Required' }] } } : h.add(q)) });
    const r = await h.go({ routes: ['POST /notes'] });
    expect(r.proofs[0]).toMatchObject({ table: 'public.notes', request: { method: 'POST', route: 'POST /notes', as: 'a stranger', fields: expect.arrayContaining(['label']) as string[] } });
    const held = [...h.rows.values()].map((x) => x.label!);
    expect(held[0]).toMatch(/^trimates[0-9a-f]{12}$/);
    for (const v of held) expect(JSON.stringify(r)).not.toContain(v);
    expect(JSON.stringify(r)).not.toMatch(/trimates[0-9a-f]{6}|sid=/);
  });

  it('makes up no id of another thing', async () => {
    const h = await house({ make: () => ({ status: 400, json: { issues: [{ path: ['folderId'], message: 'Required' }] } }) });
    expect((await h.go({ routes: ['POST /notes'] })).sent[0]!.why).toBe('it wants folderId, which Trimates does not make up');
  });

  it('writes down what it knows as it goes, with the route it was at', async () => {
    const h = await house({ make: (q) => h.add(q) });
    const kept: (Result & { trying?: string })[] = [];
    await h.go({ keep: (r: Result) => kept.push(JSON.parse(JSON.stringify(r)) as Result) });
    expect(kept.map((k) => k.trying)).toEqual(['POST /notes', 'PATCH /notes/:id', 'DELETE /notes/:id']);
    expect(kept[1]!.proofs).toHaveLength(1);
    expect(kept[1]!.sent.at(-1)).toEqual({ route: 'DELETE /notes/:id', why: 'the time for it ran out' });
  });
});

describe('what the VM says of them', () => {
  const say = (s: string) => s.replace('hidden', '***');
  const proof = { route: 'POST /notes', as: 'a stranger', did: 'made', table: 'public.notes', request: { method: 'POST', route: 'POST /notes', as: 'a stranger', fields: ['text'] } };
  const told = (o: object) => readWrites(JSON.stringify({ format: 'trimates-writes/1', sent: [], proofs: [], ...o }), say);
  it('is read only in the form it has', () => {
    expect(told({ proofs: [proof], sent: [{ route: 'POST /notes', as: 'a stranger', why: 'hidden' }] })).toEqual({ sent: [{ route: 'POST /notes', as: 'a stranger', why: '***' }], proofs: [{ route: 'POST /notes', as: 'a stranger', did: 'made', table: 'public.notes', fields: ['text'] }] });
    for (const bad of [{ as: 'anybody' }, { did: 'hacked' }, { route: 'GET /notes' }, { table: 7 }, { request: undefined }, { request: { ...proof.request, fields: ['a b'] } }]) expect(told({ proofs: [{ ...proof, ...bad }] })!.proofs).toEqual([]);
    for (const text of ['', 'null', '{}', '[]']) expect(readWrites(text, say)).toBeUndefined();
  });
  it('is asked of plain routes that write', () => {
    expect(routesToWrite(['GET /a', 'POST /a', 'POST /a', 'DELETE /a/:id', 'PUT /a/*', 'POST /a?x=1'])).toEqual(['POST /a', 'DELETE /a/:id']);
  });
});
