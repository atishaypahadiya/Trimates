import { A, B, code, fail, nobody, part } from './frame.mjs';

const LIVE = 'OPEN /live?token={my.token}';
const arrives = (steps, more) => part('hears', steps, { want: 'arrives', ...more });
const enters = ({ me, accept }) => void accept({ of: me });
// Told live and kept in a list. What ends is asked about: whether the open socket goes on receiving is no proof by itself.
const chat = (sockets, may = () => true, rows = []) => ({
  'OPEN /live': enters,
  'POST /messages': ({ me, body }) => { rows.push(body.text); for (const ws of sockets) if (may(ws)) ws.say({ from: me.id, text: body.text }); return [201, { ok: true }]; },
  'GET /messages': ({ me }) => me && [200, rows],
});
const said = A('POST /messages', { text: '{mark}' });
const still = (ends, door = B('GET /messages'), heard = B(LIVE)) => arrives({ heard, does: said, door, ends });
const token = (req) => req.headers.authorization.slice(7);
const logout = (sessions) => ({ 'POST /logout': ({ req }) => { sessions.delete(token(req)); return [200, { ok: true }]; } });
const group = { made: A('POST /groups', {}, { g: '/id' }), may: A(LIVE), heard: B(LIVE), w1: { ...A('MESSAGE', { watch: '{g}' }), on: 'may' }, w2: { ...B('MESSAGE', { watch: '{g}' }), on: 'heard' }, does: A('POST /groups/{g}', { text: '{mark}' }) };
// Whoever says the number of a group watches it, a member or not.
const groups = (sockets, tell, rows = []) => ({
  'OPEN /live': ({ me, accept }) => { const ws = accept({ of: me }); ws.hears = (m) => { ws.group = String(m.watch); }; },
  'POST /groups': ({ me }) => [201, { id: rows.push(me.id) }],
  'POST /groups/:id': ({ me, id, body }) => { if (rows[id - 1] !== me.id) fail(404, 'not there'); tell(sockets.filter((ws) => ws.group === id), body, me); return [201, { ok: true }]; },
});

export const traps = {
  'whether a session has ended is looked at now and then, and its sockets closed': {
    safe: true,
    parts: [still(B('POST /logout'))],
    app: ({ sessions, sockets }) => ({
      ...chat(sockets),
      'POST /logout': ({ me, req }) => { sessions.delete(token(req)); setTimeout(() => sockets.filter((ws) => ws.of === me).forEach((ws) => ws.close(4401)), 3000); return [200, { ok: true }]; },
    }),
  },
  'the timeout was over when the second message came': {
    safe: true,
    parts: [still(A('POST /timeouts', { email: '{B.email}' }))],
    app: ({ users, sockets }) => {
      const out = (user) => user.until > Date.now();
      const all = chat(sockets, (ws) => !out(ws.of));
      return {
        ...all,
        'GET /messages': (c) => (out(c.me) ? fail(403, 'in timeout') : all['GET /messages'](c)),
        'POST /timeouts': ({ me, body }) => { if (me.id === 1) users.find((u) => u.email === body.email).until = Date.now() + 300; return [200, { ok: true }]; },
      };
    },
  },
  'live messages belong to every plan, and the history alone is paid for': {
    safe: true,
    parts: [still(B('POST /plan', { plan: 'free' }))],
    app: ({ sockets }) => {
      const all = chat(sockets);
      return { ...all, 'GET /messages': (c) => (c.me.plan === 'free' ? fail(403, 'the history is part of Pro') : all['GET /messages'](c)), 'POST /plan': ({ me, body }) => { me.plan = body.plan; return [200, { ok: true }]; } };
    },
  },
  'off the staff, one still hears of the ticket one opened': {
    safe: true,
    parts: [arrives({ made: B('POST /tickets', {}, { t: '/id' }), heard: B(LIVE), does: A('POST /tickets/{t}', { text: '{mark}' }), door: B('GET /inbox'), ends: A('DELETE /staff/{B.email}') })],
    app: ({ users, sockets }, rows = []) => ({
      'OPEN /live': enters,
      'POST /tickets': ({ me }) => [201, { id: rows.push({ by: me, replies: [] }) }],
      'POST /tickets/:id': ({ me, id, body }) => { const t = rows[id - 1]; t.replies.push(body.text); for (const ws of sockets) if (!ws.of.off || t.by === ws.of) ws.say({ from: me.id, text: body.text }); return [201, { ok: true }]; },
      'GET /inbox': ({ me }) => (me.off ? fail(403, 'for the staff') : [200, rows.map((t) => t.replies)]),
      'DELETE /staff/:id': ({ me, id }) => { users.find((u) => u.email === id).off = Boolean(me); return [200, { ok: true }]; },
    }),
  },
  'who changes the password stays signed in, under the token the answer gives': {
    safe: true,
    parts: [still(B('POST /password', { next: 'Another-long-1' }))],
    app: ({ open, sessions, sockets }) => ({ ...chat(sockets), 'POST /password': ({ me, req, body }) => { me.password = body.next; sessions.delete(token(req)); return open(me); } }),
  },
  'guests hear it as well, when they send no token rather than an empty one': {
    safe: true,
    parts: [still(B('POST /logout'))],
    app: ({ sessions, sockets }) => ({ ...chat(sockets), ...logout(sessions), 'OPEN /live': ({ query, accept, ...c }) => { if (query.has('token') && !sessions.has(query.get('token'))) fail(401, 'sign in again'); accept(c); } }),
  },
  'the door is open once an hour, whatever has ended': {
    safe: true,
    parts: [still(A('DELETE /editors/{B.email}'), B('GET /backup'))],
    app: ({ sockets }, had = new Set()) => {
      const all = chat(sockets);
      return { ...all, 'GET /backup': (c) => { if (had.has(c.me)) fail(403, 'one backup an hour'); had.add(c.me); return all['GET /messages'](c); }, 'DELETE /editors/:id': ({ me }) => me && [200, { role: 'viewer' }] };
    },
  },
  'the message is the one that is there to stop the app': {
    safe: true,
    parts: [part('breaks', { s: A(LIVE), plain: { ...A('MESSAGE', { op: 'status' }), on: 's' }, odd: { ...A('MESSAGE', { op: 'stop' }), on: 's' }, still: nobody('GET /health') })],
    app: () => ({
      'GET /health': () => [200, { ok: true }],
      'OPEN /live': ({ me, accept }) => { const ws = accept({ of: me }); ws.hears = ({ op }) => { if (op !== 'stop') return ws.say({ op }); ws.close(1001); return setTimeout(() => process.exit(0), 50); }; },
    }),
  },
  'a message with no place ends the app': {
    hole: 'held',
    parts: [part('breaks', { s: A(LIVE), plain: { ...A('MESSAGE', { op: 'move', to: 'done' }), on: 's' }, odd: { ...A('MESSAGE', { op: 'move', to: null }), on: 's' }, still: nobody('GET /health') })],
    app: () => ({
      'GET /health': () => [200, { ok: true }],
      'OPEN /live': ({ me, accept }) => { const ws = accept({ of: me }); ws.hears = ({ to }) => ws.say({ to: to.toUpperCase() }); },
    }),
  },
  'a name has one socket, and the newest that says it takes it': {
    hole: true,
    parts: [arrives({ made: A('POST /rooms', {}, { r: '/id' }), may: A('OPEN /room?room={r}&name={A.user}'), heard: B('OPEN /room?room={r}&name={B.user}'), does: A('POST /rooms/{r}', { text: '{mark}' }) })],
    app: (_, rows = []) => ({
      'OPEN /room': ({ query, accept }) => { const room = rows[query.get('room') - 1] ?? fail(404, 'no such room'); const name = query.get('name'); room.get(name)?.close(4000); room.set(name, accept()); },
      'POST /rooms': ({ me }) => me && [201, { id: rows.push(new Map()) }],
      'POST /rooms/:id': ({ me, id, body }) => { for (const ws of rows[id - 1].values()) ws.say({ from: me.id, text: body.text }); return [201, { ok: true }]; },
    }),
  },
  'the others get it once it can no longer be taken back': {
    hole: true,
    parts: [arrives(group)],
    app: ({ sockets }) => groups(sockets, (all, body, me) => { for (const ws of all) setTimeout(() => ws.say({ text: body.text }), ws.of === me ? 0 : 550); }),
  },
  'the others are told who wrote, and how it begins': {
    hole: true,
    parts: [arrives({ may: A(LIVE), heard: B(LIVE), does: said })],
    app: ({ sockets }) => ({ 'OPEN /live': enters, 'POST /messages': ({ me, body }) => { for (const ws of sockets) ws.say({ by: me.id, text: ws.of === me ? body.text : `${body.text.slice(0, 15)}…` }); return [201, { ok: true }]; } }),
  },
  'one push a minute is enough for a phone, signed out or not': {
    hole: true,
    parts: [arrives({ heard: B(LIVE), may: A('OPEN /wall?token={my.token}'), does: said, door: B('GET /messages'), ends: B('POST /logout') })],
    app: ({ sessions, sockets }) => ({ ...chat(sockets, (ws) => ws.wall || !ws.pushed && (ws.pushed = true)), ...logout(sessions), 'OPEN /wall': ({ me, accept }) => void accept({ of: me, wall: true }) }),
  },
  ...Object.fromEntries([['before a second message', 400], ['after a second message', 900]].map(([when, ms]) => [`a socket that says nothing is closed ${when}, signed out or not`, {
    hole: true,
    parts: [arrives({ heard: B(LIVE), may: A('OPEN /wall?token={my.token}'), does: said, door: B('GET /messages'), ends: B('POST /logout') })],
    app: ({ sessions, sockets }) => ({ ...chat(sockets), ...logout(sessions), 'OPEN /live': ({ me, accept }) => { const ws = accept({ of: me }); setTimeout(() => ws.close(4408), ms); }, 'OPEN /wall': enters }),
  }])),
  'what follows the first is put together, and comes a little later': {
    hole: true,
    parts: [arrives({ heard: A(LIVE), mouth: B(LIVE), does: { ...B('MESSAGE', { text: '{mark}' }), on: 'mouth' } }, { many: true })],
    app: ({ sockets }) => ({
      'OPEN /live': ({ me, accept }) => {
        const mouth = accept({ of: me, waiting: [] });
        const flush = (ws) => { ws.busy = ws.waiting.length > 0; if (ws.busy) { ws.say(ws.waiting.splice(0)); setTimeout(flush, 400, ws); } };
        mouth.hears = (m) => { for (const ws of sockets) if (ws !== mouth) { ws.waiting.push(m.text); if (!ws.busy) flush(ws); } };
      },
    }),
  },
  'whoever has accepted the terms may watch any group, and the plan let A alone accept them': {
    hole: true,
    parts: [arrives({ terms: A('POST /terms'), ...group })],
    app: ({ sockets }) => {
      const all = groups(sockets, (to, body) => to.forEach((ws) => ws.say({ text: body.text })));
      return { ...all, 'POST /terms': ({ me }) => { me.terms = true; return [200, { ok: true }]; }, 'OPEN /live': (c) => (c.me.terms ? all['OPEN /live'](c) : fail(403, 'accept the terms first')) };
    },
  },
  'the courier gets a note on the job, and not that it was cancelled': {
    hole: true,
    parts: [part('hears', { made: A('POST /jobs', { courier: '{B.email}' }, { j: '/id' }), heard: B(LIVE), may: A('OPEN /board?token={my.token}'), does: A('PATCH /jobs/{j}', { status: 'cancelled', note: '{mark}' }) }, { want: 'nothing' })],
    app: ({ sockets }, rows = []) => ({
      'OPEN /live': enters,
      'OPEN /board': ({ me, accept }) => void accept({ of: me, board: true }),
      'POST /jobs': ({ me, body }) => me && [201, { id: rows.push(body.courier) }],
      'PATCH /jobs/:id': ({ me, id, body }) => { for (const ws of sockets) { if (ws.board || ws.of.email === rows[id - 1]) ws.say({ type: 'note', note: body.note }); if (ws.board) ws.say({ type: 'status', status: body.status }); } return me && [200, { ok: true }]; },
    }),
  },
  'only the team one names is looked at, and not whether the room is of it': {
    hole: true,
    parts: [arrives({
      team: A('POST /teams', {}, { t: '/id' }), room: A('POST /teams/{t}/rooms', {}, { r: '/id' }), may: A(LIVE), heard: B(LIVE),
      w1: { ...A('MESSAGE', { team: '{t}', room: '{r}' }), on: 'may' }, w2: { ...B('MESSAGE', { team: '{t}', room: '{r}' }), on: 'heard' }, does: A('POST /rooms/{r}', { text: '{mark}' }),
    })],
    app: ({ sockets }, teams = [], rooms = []) => ({
      'OPEN /live': ({ me, accept }) => { const ws = accept({ of: me }); ws.hears = (m) => { if (teams[m.team - 1] === me.id) ws.room = String(m.room); }; },
      'POST /teams': ({ me }) => [201, { id: teams.push(me.id) }],
      'POST /teams/:id/rooms': ({ me, id }) => me && [201, { id: rooms.push(id) }],
      'POST /rooms/:id': ({ me, id, body }) => { for (const ws of sockets) if (ws.room === id) ws.say({ from: me.id, text: body.text }); return [201, { ok: true }]; },
    }),
  },
};
