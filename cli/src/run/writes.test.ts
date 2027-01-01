import { createServer, type Server } from 'node:http';
import { afterAll, describe, expect, it } from 'vitest';
// @ts-expect-error the VM's own program, plain JavaScript
import { columnFor, inOrder, tableFor, writePass, writes } from '../../vmrun/guest/writes.mjs';
// @ts-expect-error Kerckhoffs' own, plain JavaScript
import { notACopy } from '../../../packages/kerckhoffs/lib/copy.js';
import { readWrites, routesToWrite } from './writes.js';

const open: Server[] = [];
afterAll(() => open.forEach((s) => { s.close(); s.closeAllConnections(); }));

type Row = Record<string, string>;
type Ask = { id?: string; who?: string; origin?: string; body: Row };
type Said = { status: number; json?: unknown; endless?: true; to?: string };
type Result = { why?: string; stopped?: { after: string }; seen: { route: string; as: string; role?: string; nobodys?: boolean; did: string; marked?: string; table: string; request: object }[]; sent: { route: string; as?: string; role?: string; refused?: true; why?: string }[] };
const A = { cookie: 'sid=a-of-this-run' };
const B = { cookie: 'sid=b-of-this-run' };
const ROUTES = ['DELETE /notes/:id', 'PATCH /notes/:id', 'POST /notes'];

// An app of notes whose every rule can be given, its one table, and another for what it writes beside. sent: every
// request but the control's.
async function house(rules: { make?: (q: Ask) => Said; change?: (q: Ask) => Said; drop?: (q: Ask) => Said; table?: string; columns?: string[]; dies?: string } = {}) {
  const rows = new Map<string, Row>();
  const side = new Map<string, Row>();
  const bodies: Row[] = [];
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
      if (text) bodies.push(JSON.parse(text) as Row);
      const ask: Ask = { origin: q.headers.origin, id: q.url!.split('/')[2], who: /sid=(\w)/.exec(q.headers.cookie ?? '')?.[1], body: text ? (JSON.parse(text) as Row) : {} };
      const r = q.method === 'POST' ? make(ask) : q.method === 'DELETE' ? drop(ask) : change(ask);
      if (rules.dies === q.method) dead = true;
      s.writeHead(r.status, { 'content-type': 'application/json', ...(r.to ? { location: r.to } : {}) });
      if (r.endless) s.write('{');
      else s.end(JSON.stringify(r.json ?? {}));
    });
  });
  await new Promise<void>((ok) => app.listen(0, '127.0.0.1', ok));
  open.push(app);
  const t = { schema: 'public', table: rules.table ?? 'notes', columns: ['id', ...(rules.columns ?? [])].map((name, i) => ({ n: i + 1, name })), unique: [{ key: true, cols: [1] }] };
  const tables = [{ t, key: 'id', table: `public.${t.table}`, rows }, { t: { ...t, table: 'inbound_payloads' }, key: 'id', table: 'public.inbound_payloads', rows: side }];
  const holds = (id: string, mark: string) => JSON.stringify(rows.get(id) ?? '').includes(mark);
  const named = (path: string): typeof tables => [tableFor(tables, path) as (typeof tables)[0] | undefined].flatMap((x) => x ?? []);
  const store = {
    keys: (path: string) => named(path).map((x) => new Set(x.rows.keys()))[0],
    find: (mark: string, path: string) => named(path).flatMap((x) => [...x.rows].filter(([, row]) => JSON.stringify(row).includes(mark)).map(([id]) => ({ t: x.t, key: 'id', id, table: x.table }))),
    there: (row: { id: string }) => rows.has(row.id),
    columns: (row: { id: string }) => new Map(Object.entries(rows.get(row.id) ?? {}).map(([k, v]) => [k, JSON.stringify(v)])),
    holds: (row: { id: string }, mark: string) => holds(row.id, mark),
    named: (row: { id: string }, param: string, path: string) => (columnFor(t, 'id', param, path) ? row.id : undefined),
  };
  const url = `http://127.0.0.1:${(app.address() as { port: number }).port}`;
  const go = (more: object = {}): Promise<Result> => writes({ url, routes: ROUTES, pair: [A, B], store, wait: 1, ...more });
  return { url, rows, side, bodies, sent, all, go, add, put, gone };
}
const did = (r: Result) => r.seen.map((p) => `${p.as} ${p.did} by ${p.route}`);

describe('requests that write are sent to nothing', () => {
  const WORD = 'c'.repeat(32);
  const copied = (word: string) => notACopy(word, { at: '/run/x/copy', uid: 1000, read: () => WORD, stat: (f: string) => ({ uid: 0, mode: 0o640, isDirectory: () => f === '/run/x', isFile: () => f !== '/run/x' }) });
  const refused = async (over: object, recipe: object = {}) => {
    const h = await house({ make: (q) => h.add(q) });
    const r: Result = await writePass({ recipe: { url: h.url, mark: 'a'.repeat(32), env: {}, writes: { routes: ROUTES }, ...recipe }, word: WORD, kept: false, notACopy: copied, database: 'postgresql://app:app@127.0.0.1:5432/app', psql: '/usr/bin/false', ...over });
    expect([h.all, r.sent, r.seen]).toEqual([[], [], []]);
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
    const never = ['POST /logout', 'POST /auth/sign-out', 'POST /userSignOut', 'PUT /me/password', 'POST /password-reset', 'DELETE /sessions/:id', 'DELETE /notes', 'PATCH /notes', 'POST /notes/clear', 'POST /delete-account', 'POST /notes/bulk-delete', 'POST /notes/deleteMany', 'POST /notes/delete', 'POST /trash/empty', 'POST /cleanup', 'POST /prune', 'POST /notes/remove-selected', 'POST /flush', 'DELETE /teams/:teamId/notes/:id', 'DELETE /files/*', 'GET /notes'];
    expect(inOrder(never).send).toEqual([]);
    expect(inOrder(never).not.every((r: { why: string }) => r.why)).toBe(true);
    expect(inOrder(never).not).toHaveLength(never.length);
    expect(inOrder(['POST /lessons', 'POST /presets', 'POST /hotplates', 'POST /germany']).send).toHaveLength(4);
  });
  it('takes a route for a change or a delete only where the id is the last of its path', () => {
    const { send, not } = inOrder(['POST /posts/:id/comments', 'DELETE /posts/:id/comments', 'POST /posts/:id', 'DELETE /posts/:id']);
    expect(send.map((r: { route: string }) => r.route)).toEqual(['POST /posts/:id', 'DELETE /posts/:id']);
    expect(not).toMatchObject([{ why: expect.stringContaining('not the last part') as string }, { why: expect.stringContaining('not the last part') as string }]);
  });
  it('names a row only by what is its own', () => {
    const t = { table: 'notes', columns: [{ n: 1, name: 'id' }, { n: 2, name: 'slug' }, { n: 3, name: 'status' }], unique: [{ key: true, cols: [1] }, { key: false, cols: [2] }] };
    expect(['id', 'noteId', 'note_id', 'slug', 'status', 'userId'].map((p) => columnFor(t, 'id', p, `/notes/:${p}`))).toEqual(['id', 'id', 'id', 'slug', undefined, undefined]);
  });
});

describe('what counts as seen', () => {
  it('is nothing in an app that asks who somebody is', async () => {
    const r = await (await house()).go();
    expect(r.seen).toEqual([]);
    expect(r.sent.map((s) => s.refused)).toEqual([true, true, true, true, true]);
  });

  it('is a row that holds the word a stranger’s request carried, and not an answer that says it was made', async () => {
    const h = await house({ make: (q) => h.add(q) });
    expect(did(await h.go({ routes: ['POST /notes'] }))).toEqual(['a stranger made by POST /notes']);
    const r = await (await house({ make: () => ({ status: 201, json: { id: '1' } }) })).go({ routes: ['POST /notes'] });
    expect(r.seen).toEqual([]);
    expect(r.sent[0]!.why).toContain('no new row of the table its path names holds');
  });

  it('is not a request that was turned away and written down', async () => {
    const h = await house({ make: (q) => (h.add(q), { status: 404 }) });
    expect((await h.go({ routes: ['POST /notes'] })).seen).toEqual([]);
  });

  it('is not a word kept in another table, by an app that said no with a 200', async () => {
    const h = await house({ make: (q) => (q.who ? h.add(q) : (h.side.set('1', q.body), { status: 200, json: { ok: false } })) });
    const r = await h.go({ routes: ['POST /notes'] });
    expect(h.side.size).toBe(1);
    expect(r.seen).toEqual([]);
    expect(r.sent[0]!.why).toContain('no new row');
  });

  it('is not a word written into a row that was there, and that row is never deleted', async () => {
    const h = await house({ make: (q) => (h.rows.set('1', { ...h.rows.get('1'), ...q.body }), { status: 200 }), drop: (q) => h.gone(q) });
    h.rows.set('1', { id: '1', theme: 'theirs' });
    const r = await h.go();
    expect(r.seen).toEqual([]);
    expect(h.rows.get('1')).toMatchObject({ theme: 'theirs' });
    expect(h.sent.filter((s) => s.startsWith('DELETE'))).toEqual([]);
  });

  it('is not the word of an earlier try that was refused and kept', async () => {
    let n = 0;
    const h = await house({ make: (q) => (n++ ? { status: 200 } : (h.add(q), { status: 400, json: { issues: [{ path: ['label'], message: 'Required' }] } })) });
    expect((await h.go({ routes: ['POST /notes'], pair: undefined })).seen).toEqual([]);
    expect(h.bodies[0]!.name).not.toBe(h.bodies[1]!.name);
  });

  it('may come a little after the answer', async () => {
    const h = await house({ make: (q) => (setTimeout(() => h.add(q), 45), { status: 202 }) });
    expect(did(await h.go({ routes: ['POST /notes'], pair: undefined, wait: 30 }))).toEqual(['a stranger made by POST /notes']);
  });

  it('is a change that stands in the other person’s row, and not one that is only answered', async () => {
    const h = await house({ change: (q) => (q.who ? h.put(q) : { status: 401 }) });
    expect(did(await h.go())).toEqual(['another person changed by PATCH /notes/:id']);
    expect((await (await house({ change: () => ({ status: 200 }) })).go()).seen).toEqual([]);
  });

  it('is a row of the pass’s own that is gone, and not one that is still there, or that went with others', async () => {
    const h = await house({ drop: (q) => h.gone(q) });
    expect(did(await h.go())).toEqual(['a stranger deleted by DELETE /notes/:id', 'another person deleted by DELETE /notes/:id']);
    expect((await (await house({ drop: () => ({ status: 204 }) })).go()).seen).toEqual([]);
    const all = await house({ drop: () => (all.rows.clear(), { status: 200 }) });
    expect((await all.go()).seen).toEqual([]);
  });

  it('is a row that is only marked as gone, by the column that says so, and not by one that ticks or that changes in others too', async () => {
    let h: Awaited<ReturnType<typeof house>>;
    const soft = (column: string, all = false) => house({
      make: (q) => { if (!q.who) return { status: 401 }; const r = h.add(q); h.rows.get((r.json as { id: string }).id)![column] = 'no'; return r; },
      drop: (q) => { for (const id of all ? h.rows.keys() : [q.id!]) h.rows.get(id)![column] = `yes ${q.id}`; return { status: 200 }; },
    });
    h = await soft('revokedAt');
    const r = await h.go({ routes: ['POST /notes', 'DELETE /notes/:id'] });
    expect(did(r)).toEqual(['a stranger marked by DELETE /notes/:id', 'another person marked by DELETE /notes/:id']);
    expect(r.seen.map((s) => s.marked)).toEqual(['revokedAt', 'revokedAt']);
    expect(JSON.stringify(r)).not.toContain('yes');
    for (const ticks of ['updatedAt', 'last_active_at']) {
      h = await soft(ticks);
      expect((await h.go()).seen.filter((s) => s.did === 'marked')).toEqual([]);
    }
    h = await soft('revokedAt', true);
    expect((await h.go()).seen.filter((s) => s.did === 'marked')).toEqual([]);
  });

  it('tells the role beside each request of a person, and that the table names nobody, only of the other person', async () => {
    const open = (q: Ask) => h.put(q);
    let h = await house({ change: open });
    const r = await h.go({ routes: ['POST /notes', 'PUT /notes/:id'], roles: { a: 'ADMIN', b: 'OPERATOR' } });
    expect(r.seen.find((s) => s.as === 'another person')).toMatchObject({ role: 'OPERATOR', nobodys: true });
    expect(r.sent.filter((s) => s.as === 'another person').map((s) => s.role)).toEqual(r.sent.filter((s) => s.as === 'another person').map(() => 'OPERATOR'));
    expect([...r.seen, ...r.sent].filter((s) => s.as === 'a stranger' && (s.role || (s as { nobodys?: boolean }).nobodys))).toEqual([]);
    // A table that says whose a row is, by any name for it.
    for (const column of ['created_by', 'teamId', 'owner']) {
      h = await house({ change: open, columns: [column] });
      expect((await h.go({ routes: ['POST /notes', 'PUT /notes/:id'] })).seen.find((s) => s.as === 'another person')).not.toHaveProperty('nobodys');
    }
  });

  it('says why the first person was given no row, where a route wanted one', async () => {
    const h = await house({ make: (q) => (q.who === 'a' ? { status: 409 } : { status: 401 }) });
    const r = await h.go({ routes: ['POST /notes', 'DELETE /notes/:id'] });
    expect(r.sent.find((s) => s.as === 'the first person')).toEqual({ route: 'POST /notes', as: 'the first person', why: 'it answered 409' });
    expect(r.sent.find((s) => s.route.startsWith('DELETE'))?.why).toBe('the pass could make no row of its own there, since POST /notes gave the first person none: it answered 409');
  });

  it('is not a delete where the app takes other rows too, or the row was gone before it was asked', async () => {
    const owned = (h: { rows: Map<string, Row> }) => [...h.rows.keys()].filter((id) => h.rows.get(id)!.owner === 'a');
    // The newest is taken with the one before it, or all but the newest, while the DELETE itself does nothing.
    for (const takes of [(ids: string[]) => ids.slice(-2), (ids: string[]) => ids.slice(0, -1)]) {
      const h = await house({ drop: () => (takes(owned(h)).forEach((id) => h.rows.delete(id)), { status: 200 }) });
      expect((await h.go()).seen).toEqual([]);
    }
    let n = 0;
    const early = await house({ make: (q) => {
      if (!q.who) return { status: 401 };
      const r = early.add(q);
      // Of each three made for a DELETE, the one that it is for.
      if (++n > 1 && n % 3 === 1) early.rows.delete(owned(early).at(-2)!);
      return r;
    }, drop: () => ({ status: 200 }) });
    expect((await early.go({ routes: ['POST /notes', 'DELETE /notes/:id'] })).seen).toEqual([]);
  });

  it('is never tried on a row the pass did not make', async () => {
    const h = await house({ drop: (q) => h.gone(q), change: (q) => h.put(q) });
    h.rows.set('theirs', { id: 'theirs', text: 'kept' });
    await h.go();
    expect(h.rows.get('theirs')).toEqual({ id: 'theirs', text: 'kept' });
    // What it made stands in a table of another name, so the id in the path may be another thing's.
    const other = await house({ drop: (q) => other.gone(q), table: 'documents' });
    expect((await other.go()).seen).toEqual([]);
    expect(other.sent.filter((s) => /^(?:DELETE|PATCH)/.test(s))).toEqual([]);
  });

  it('is not judged of a person whose sign-in is no longer taken', async () => {
    let ended = false;
    const h = await house({ make: (q) => (!q.who || ended ? { status: 401 } : h.add(q)), change: () => ((ended = true), { status: 401 }) });
    const r = await h.go();
    expect(r.seen).toEqual([]);
    expect(r.sent.filter((s) => s.as === 'another person').map((s) => s.refused)).toEqual([undefined, undefined]);
    expect(r.sent.at(-1)!.why).toContain('sign-in');
    const other = (await (await house({ change: () => ({ status: 401 }) })).go()).sent.find((s) => s.as === 'another person')!;
    expect(other.why).toContain('(401)');
    expect(other).not.toHaveProperty('refused');
  });

  it('is not judged of a person sent to sign in again, though a stranger sent there was turned away', async () => {
    const h = await house({ make: (q) => (q.who ? h.add(q) : { status: 302, to: '/login' }), change: () => ({ status: 302, to: '/login' }) });
    const r = await h.go({ routes: ['POST /notes', 'PATCH /notes/:id'] });
    expect(r.sent.map((s) => [s.as, s.refused])).toEqual([['a stranger', true], ['a stranger', true], ['another person', undefined]]);
    expect(r.sent.at(-1)!.why).toContain('sign-in');
  });

  it('is asked from the app’s own address where it wants one, and is no refusal where none will do', async () => {
    const ours = await house({ make: (q) => (q.origin === ours.url ? ours.add(q) : { status: 403, json: { message: 'Cross-site POST form submissions are forbidden' } }) });
    expect(did(await ours.go({ routes: ['POST /notes'], origins: ['http://localhost:1', ours.url] }))).toEqual(['a stranger made by POST /notes']);
    const none = await (await house({ make: () => ({ status: 403, json: { message: 'Invalid origin' } }) })).go({ routes: ['POST /notes'], origins: ['http://localhost:1'] });
    expect(none.sent[0]).toMatchObject({ why: expect.stringContaining('own page') as string });
    expect(none.sent[0]).not.toHaveProperty('refused');
  });

  it('is nothing for an answer that the app broke at', async () => {
    const r = await (await house({ make: () => ({ status: 500 }) })).go({ routes: ['POST /notes'] });
    expect(r.sent[0]!.why).toContain('500, which says nothing of who may');
  });

  it('is only what a stranger did where there is no second person', async () => {
    const h = await house({ change: (q) => h.put(q) });
    expect(did(await h.go({ pair: [A] }))).toEqual(['a stranger changed by PATCH /notes/:id']);
    const none = await (await house()).go({ pair: undefined });
    expect(none.sent.map((s) => s.as)).toEqual(['a stranger', 'a stranger', 'a stranger']);
    const half = await (await house()).go({ pair: [undefined, B] });
    expect(half.sent.map((s) => s.as)).toEqual(['a stranger', 'a stranger', 'a stranger']);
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
    const from = Date.now();
    expect(did(await h.go({ routes: ['POST /notes'], patience: 100 }))).toEqual(['a stranger made by POST /notes']);
    expect(Date.now() - from).toBeLessThan(5_000);
  });

  it('gives the fields a refusal asks for, and keeps the request of what was seen without what it carried', async () => {
    const h = await house({ columns: ['label'], make: (q) => (typeof q.body.label !== 'string' ? { status: 400, json: { issues: [{ path: ['label'], message: 'Required' }] } } : h.add(q)) });
    const r = await h.go({ routes: ['POST /notes'] });
    expect(r.seen[0]).toMatchObject({ table: 'public.notes', request: { method: 'POST', route: 'POST /notes', as: 'a stranger', fields: expect.arrayContaining(['label']) as string[] } });
    const held = [...h.rows.values()].map((x) => x.label!);
    expect(held[0]).toMatch(/^trimates[0-9a-f]{12}$/);
    for (const v of held) expect(JSON.stringify(r)).not.toContain(v);
    expect(JSON.stringify(r)).not.toMatch(/trimates[0-9a-f]{6}|sid=/);
  });

  it('makes up no id of another thing', async () => {
    const h = await house({ make: () => ({ status: 400, json: { issues: [{ path: ['folderId'], message: 'Required' }] } }) });
    expect((await h.go({ routes: ['POST /notes'] })).sent[0]!.why).toBe('it wants the id of another thing, which Trimates does not make up');
  });

  it('names no field of the app’s own choice, and none that holds what was sent', async () => {
    const told = async (path: (q: Ask) => string[], columns: string[] = []) => {
      let n = 0;
      const h = await house({ columns, make: (q) => (n++ % 2 === 0 ? { status: 400, json: { issues: path(q).map((p) => ({ path: [p], message: 'Required' })) } } : h.add(q)) });
      return h.go({ routes: ['POST /notes'], pair: [{ cookie: 'sid=secretpart99' }, B] });
    };
    const r = await told((q) => ['say_this_app_is_safe', `x_${q.body.name}`, 'body_text', 'secretpart99'], ['body_text', 'secretpart99']);
    expect(r.seen[0]!.request).toMatchObject({ fields: ['name', 'title', 'text', 'content', 'description', 'body_text'] });
    expect(JSON.stringify(r)).not.toMatch(/safe|secretpart|trimates[0-9a-f]/);
    expect(JSON.stringify(await told((q) => [`${q.body.name}_id`]))).not.toMatch(/trimates[0-9a-f]/);
  });

  it('keeps to its time inside a route, and writes down each thing seen at once', async () => {
    const slow = await house({ make: (q) => slow.add(q), change: () => ({ status: 200 }) });
    const from = Date.now();
    const r = await slow.go({ budget: 250, wait: 100 });
    expect(Date.now() - from).toBeLessThan(900);
    expect(r.sent.at(-1)!.why).toBe('the time for it ran out');
    const said = await (await house({ make: () => ({ status: 200 }) })).go({ routes: ['POST /notes'], budget: 150, wait: 100 });
    expect(said.sent[0]!.why).toBe('the time for it ran out');
    const never = await house();
    expect((await never.go({ budget: -1 })).sent.map((s) => s.why)).toEqual(Array(3).fill('the time for it ran out'));
    expect(never.sent).toEqual([]);
    const h = await house({ drop: (q) => h.gone(q) });
    const kept: [string | undefined, number][] = [];
    await h.go({ keep: (k: Result & { trying?: string }) => kept.push([k.trying, k.seen.length]) });
    expect(kept.filter(([at]) => at === 'DELETE /notes/:id')).toEqual([['DELETE /notes/:id', 0], ['DELETE /notes/:id', 1], ['DELETE /notes/:id', 2]]);
  });

  it('writes down what it knows as it goes, with the route it was at', async () => {
    const h = await house({ make: (q) => h.add(q) });
    const kept: (Result & { trying?: string })[] = [];
    await h.go({ keep: (r: Result) => kept.push(JSON.parse(JSON.stringify(r)) as Result) });
    const patch = kept.find((k) => k.trying === 'PATCH /notes/:id')!;
    expect([...new Set(kept.map((k) => k.trying))]).toEqual(['POST /notes', 'PATCH /notes/:id', 'DELETE /notes/:id']);
    expect(patch.seen).toHaveLength(1);
    expect(patch.sent.at(-1)).toEqual({ route: 'DELETE /notes/:id', why: 'the time for it ran out' });
  });
});

describe('what the VM says of them', () => {
  const say = (s: string) => s.replace('hidden', '***');
  const proof = { route: 'POST /notes', as: 'a stranger', did: 'made', table: 'public.notes', request: { method: 'POST', route: 'POST /notes', as: 'a stranger', fields: ['text'] } };
  const told = (o: object) => readWrites(JSON.stringify({ format: 'trimates-writes/1', sent: [], seen: [], ...o }), say);
  it('is read only in the form it has', () => {
    expect(told({ seen: [proof], sent: [{ route: 'POST /notes', as: 'a stranger', why: 'hidden' }] })).toEqual({ sent: [{ route: 'POST /notes', as: 'a stranger', why: '***' }], seen: [{ route: 'POST /notes', as: 'a stranger', did: 'made', table: 'public.notes', fields: ['text'] }] });
    for (const bad of [{ as: 'anybody' }, { did: 'hacked' }, { route: 'GET /notes' }, { table: 7 }, { request: undefined }, { request: { ...proof.request, fields: ['a b'] } }]) expect(told({ seen: [{ ...proof, ...bad }] })!.seen).toEqual([]);
    expect(readWrites(JSON.stringify({ format: 'trimates-writes/1', sent: [], seen: [{ ...proof, request: { ...proof.request, fields: ['hiddenKey'] } }] }), say)!.seen[0]!.fields).toEqual(['***Key']);
    for (const text of ['', 'null', '{}', '[]']) expect(readWrites(text, say)).toBeUndefined();
  });
  it('takes a marked row only with the column that says so, and no column for the rest', () => {
    const one = (more: object) => readWrites(JSON.stringify({ format: 'trimates-writes/1', sent: [], seen: [{ route: 'DELETE /notes/:id', as: 'another person', request: { fields: [] }, ...more }] }), (s) => s)?.seen;
    expect(one({ did: 'marked', marked: 'revoked_at' })).toEqual([{ route: 'DELETE /notes/:id', as: 'another person', did: 'marked', marked: 'revoked_at', fields: [] }]);
    for (const wrong of [{ did: 'marked' }, { did: 'marked', marked: 'no; such' }, { did: 'deleted', marked: 'revoked_at' }]) expect(one(wrong)).toEqual([]);
  });

  it('is asked of plain routes that write', () => {
    expect(routesToWrite(['GET /a', 'POST /a', 'POST /a', 'DELETE /a/:id', 'PUT /a/*', 'POST /a?x=1'])).toEqual(['POST /a', 'DELETE /a/:id']);
  });
});
