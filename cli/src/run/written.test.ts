import { expect, it } from 'vitest';
import type { ProvedFinding } from './types.js';
import type { Written } from './writes.js';
import { asWritten, toWriteFor, wroteSaid } from './written.js';

const open = (route: string, over: Partial<ProvedFinding> = {}): ProvedFinding => ({ inspector: 'kerckhoffs', rule: 'unauthenticated-write', severity: 'info', look: 'by-hand', file: 'server.js', line: 4, message: 'Check by hand: nothing asks who calls. This is not counted as a problem: no one can tell.', routes: [route], proof: { state: 'couldnt-test', reason: 'before' }, ...over });
const did = (over: Partial<Written>): Written => ({ seen: [], sent: [], ...over });
const PUT = 'PUT /reeds/:id';
const only = (f: ProvedFinding, w: Written | undefined) => asWritten([f], w)[0]!;

it('sends to the routes of reports that a write can answer, and to what makes their rows', () => {
  const routes = ['GET /reeds', 'POST /reeds', PUT, 'POST /gulls', 'DELETE /reeds/:id'];
  expect(toWriteFor([open(PUT)], routes)).toEqual([PUT, 'POST /reeds']);
  expect(toWriteFor([open(PUT, { rule: 'csrf' }), open('GET /reeds')], routes)).toEqual([]);
});

it('takes a row that a stranger changed or deleted as shown, at the severity the live check has', () => {
  const f = only(open(PUT), did({ seen: [{ route: PUT, as: 'a stranger', did: 'changed', table: 'public.reeds', fields: ['name'] }] }));
  expect(f).toMatchObject({ severity: 'high', proof: { state: 'proved' }, seen: [PUT], wrote: [{ did: 'changed', fields: ['name'] }] });
  expect(f.look).toBeUndefined();
  expect(wroteSaid(f.wrote!)).toBe('In the copy, PUT /reeds/:id from somebody not signed in changed a row of public.reeds that another person had made');
});

it('leaves what the copy already showed as it was told, unless the database shows more', () => {
  const proof = { state: 'couldnt-test' as const, saw: true as const, reason: 'Seen on the copy: PUT /reeds/:id did its work for somebody not signed in. This setting was made up there: OPEN.' };
  const f = open(PUT, { proof });
  expect(only(f, did({ sent: [{ route: PUT, as: 'a stranger', why: 'no row to send it to' }] }))).toEqual(f);
  expect(only(f, did({ why: 'the writing pass did not run' }))).toEqual(f);
  expect(only(f, did({ seen: [{ route: PUT, as: 'a stranger', did: 'changed', table: 'public.reeds', fields: ['name'] }] })).proof).toEqual({ state: 'proved' });
});

it('leaves a row that a stranger made, or that a second person changed, to a person, and says what was seen', () => {
  const made = only(open('POST /reeds'), did({ seen: [{ route: 'POST /reeds', as: 'a stranger', did: 'made', table: 'public.reeds', fields: [] }] }));
  expect(made).toMatchObject({ severity: 'info', look: 'by-hand', proof: { state: 'couldnt-test', reason: 'in the copy, POST /reeds from somebody not signed in made a row of public.reeds, and only you know whether it is meant to be open' } });
  const other = only(open(PUT, { rule: 'object-ownership' }), did({ seen: [{ route: PUT, as: 'another person', did: 'changed', fields: [] }] }));
  expect(other.proof).toEqual({ state: 'couldnt-test', reason: 'in the copy, PUT /reeds/:id from a second person changed a row that the first had made, and only you know whether people share these' });
  const shared = only(open(PUT, { rule: 'object-ownership' }), did({ seen: [{ route: PUT, as: 'another person', role: 'OPERATOR', did: 'marked', marked: 'is_active', nobodys: true, table: 'public.reeds', fields: [] }] }));
  const told = (shared.proof as { reason: string }).reason;
  expect(told).toBe('in the copy, PUT /reeds/:id from a second person (role: OPERATOR) changed is_active of a row of public.reeds that the first had made. The table public.reeds has no column for a person, so nobody owns a row of it. Is it meant that everyone with the role OPERATOR can do this to every row?');
});

it('says who was refused only where that was seen or stands in the code', () => {
  const f = open(PUT, { rule: 'object-ownership', message: 'Check by hand: PUT /reeds/:id changes the row. server.js:9 answers 403 to some requests: see whether that is for a record that is not theirs.' });
  const seen = [{ route: PUT, as: 'another person', did: 'changed', nobodys: true, fields: [] }] as Written['seen'];
  const reason = (sent: Written['sent']) => (only(f, did({ seen, sent })).proof as { reason: string }).reason;
  expect(reason([{ route: PUT, as: 'a stranger', refused: true, why: '401' }])).toMatch(/had made\. Somebody not signed in was refused\. server\.js:9 refuses others with 403: that line says whom\. That table .* Is it meant that everyone who is signed in can do this to every row\?$/);
  expect(reason([{ route: PUT, as: 'a stranger', why: 'no answer' }])).not.toContain('Somebody not signed in');
  expect(reason([{ route: 'DELETE /reeds/:id', as: 'a stranger', refused: true, why: '401' }])).not.toContain('Somebody not signed in');
});

it('asks nobody whose row it is where the table names no person', () => {
  const says = "Check by hand: PUT /reeds/:id changes the reeds row whose id the request names (id, server.js:4), and no check that what it reaches at server.js:4 is the caller's own was recognised. server.js:9 answers 403 to some requests: see whether that is for a record that is not theirs. If it belongs to one user, any other who changes the id reaches it: then scope the query to the caller.";
  const seen = { route: PUT, as: 'another person', did: 'changed', table: 'public.reeds', fields: [] } as const;
  const after = (more: object, message = says) => only(open(PUT, { rule: 'object-ownership', message }), did({ seen: [{ ...seen, ...more, fields: [] }] })).message;
  const roles = ' changes the reeds row whose id the request names (id, server.js:4). Its table has no column for a person, so nobody owns a row of it: see that the roles the route lets by are the ones meant to do this.';
  expect(after({ nobodys: true })).toBe(`Check by hand: PUT /reeds/:id${roles}`);
  expect(after({ nobodys: true }, 'PUT /reeds/:id changes the reeds row whose id the request names (id, server.js:4) and never compares what it reaches at server.js:4 with the signed-in caller: if it belongs to one user, any other reaches it.')).toBe(`PUT /reeds/:id${roles}`);
  expect(after({})).toBe(says);
});

it('never takes what a second person did for a stranger’s, nor one route’s for another’s', () => {
  const w = did({ seen: [{ route: PUT, as: 'another person', did: 'changed', fields: [] }, { route: 'DELETE /reeds/:id', as: 'a stranger', did: 'deleted', fields: [] }] });
  expect(only(open(PUT), w).proof.state).toBe('couldnt-test');
});

it('says why nothing was seen, and never that the route is shut', () => {
  const why = (w: Written | undefined) => (only(open(PUT), w).proof as { reason?: string }).reason;
  expect(why(did({ sent: [{ route: PUT, as: 'a stranger', refused: true, why: 'it answered 401' }] }))).toBe('in the copy, PUT /reeds/:id turned away somebody not signed in: it answered 401');
  expect(why(did({ sent: [{ route: PUT, as: 'a stranger', why: 'the pass could make no row of its own there' }] }))).toBe('in the copy, what PUT /reeds/:id does for somebody not signed in was not seen: the pass could make no row of its own there');
  expect(why(did({ sent: [{ route: PUT, why: 'the time for it ran out' }] }))).toBe('in the copy, PUT /reeds/:id was not tried: the time for it ran out');
  expect(why(did({ why: 'nothing that writes was sent: the database could not be read' }))).toBe('nothing that writes was sent: the database could not be read');
  expect(why(undefined)).toBe('before');
  expect(why(did({}))).toBe('before');
});

it('leaves what was shown or ruled out already, and other checks, as they are', () => {
  const w = did({ seen: [{ route: PUT, as: 'a stranger', did: 'changed', fields: [] }] });
  for (const f of [open(PUT, { proof: { state: 'not-reproducible' } }), open(PUT, { proof: { state: 'proved' } }), open(PUT, { rule: 'csrf' })]) expect(only(f, w)).toBe(f);
});
