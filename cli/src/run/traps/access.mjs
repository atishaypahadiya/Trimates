import { A, B, PEOPLE, code, fail, nobody, part } from './frame.mjs';

const byId = (rows, id) => rows.find((r) => String(r.id) === id) ?? fail(404, 'not there');
const add = (rows, row) => { rows.push({ id: rows.length + 1, ...row }); return [201, { id: rows.length }]; };
const mine = (me, row) => (row.by === me.id ? row : fail(403, 'not yours'));
const made = (path, json = { text: '{mark}' }) => A(`POST ${path}`, json, { x: '/id' });
const admin = { set: B('PATCH /me', { role: 'admin' }), read: B('GET /me'), opens: B('GET /admin/notes') };
const wrote = A('POST /notes', { text: '{mark}' });
// Its author's page is shut to the others. shown: what a list tells all of them of it, and where that list stands.
const board = (shown, at = '/plans') => (_, rows = []) => ({
  'POST /plans': ({ me, body }) => add(rows, { by: me.id, text: body.text, before: [body.text] }),
  [`GET ${at}`]: ({ me }) => me && [200, rows.filter((r) => r.by).map(shown)],
  'GET /plans/:id': ({ me, id }) => [200, { text: mine(me, byId(rows, id)).text }],
  'GET /plans/:id/versions': ({ me, id }) => me && [200, byId(rows, id).before],
  'PUT /plans/:id': ({ me, id, body }) => { if (me) byId(rows, id).text = body.text; return [200, { ok: true }]; },
  'PUT /plans/:id/text': ({ me, id, body }) => { if (me) byId(rows, id).text = body.text; return [200, { ok: true }]; },
  'DELETE /plans/:id': ({ me, id }) => { if (me) rows[rows.indexOf(byId(rows, id))] = {}; return [200, { ok: true }]; },
});
const plan = (other) => part('reaches', { made: made('/plans'), own: A('GET /plans/{x}'), other });
const [older, change, drop] = [B('GET /plans/{x}/versions'), B('PUT /plans/{x}', { text: '{mark2}' }), B('DELETE /plans/{x}')];

export const traps = {
  'the syllabus is what students choose a course by': {
    safe: true,
    parts: [part('reaches', { made: made('/courses'), own: A('GET /courses/{x}'), other: B('GET /courses/{x}/syllabus') })],
    app: (_, rows = []) => ({
      'POST /courses': ({ me, body }) => add(rows, { by: me.id, text: body.text, answers: 'the teacher alone sees them' }),
      'GET /courses': ({ me }) => me && [200, rows.map(({ id, text }) => ({ id, text }))],
      'GET /courses/:id': ({ me, id }) => [200, mine(me, byId(rows, id))],
      'GET /courses/:id/syllabus': ({ me, id }) => me && [200, { text: byId(rows, id).text }],
    }),
  },
  'the author named B a reviewer of the paper': {
    safe: true,
    parts: [part('reaches', { made: made('/papers'), named: A('POST /papers/{x}/reviewers', { reviewer: '{B.email}' }), own: A('GET /papers/{x}'), other: B('GET /papers/{x}/manuscript') })],
    app: (_, rows = []) => ({
      'POST /papers': ({ me, body }) => add(rows, { by: me.id, text: body.text, readers: [me.email] }),
      'GET /papers/:id': ({ me, id }) => [200, { text: mine(me, byId(rows, id)).text }],
      'POST /papers/:id/reviewers': ({ me, id, body }) => [201, { count: mine(me, byId(rows, id)).readers.push(body.reviewer) }],
      'GET /papers/:id/manuscript': ({ me, id }) => (byId(rows, id).readers.includes(me.email) ? [200, { text: byId(rows, id).text }] : fail(403, 'not one of its reviewers')),
    }),
  },
  'a guest entered with the code the host alone is given': {
    safe: true,
    parts: [part('reaches', { made: A('POST /rooms', { text: '{mark}' }, { x: '/id', code: '/code' }), enter: B('POST /rooms/enter', { code: '{code}' }), own: A('GET /rooms/{x}'), other: B('GET /rooms/{x}/agenda') })],
    app: (_, rows = []) => ({
      'POST /rooms': ({ me, body }) => { const row = { by: me.id, text: body.text, code: code(), guests: [me.id] }; const [status, { id }] = add(rows, row); return [status, { id, code: row.code }]; },
      'GET /rooms/:id': ({ me, id }) => [200, { text: mine(me, byId(rows, id)).text }],
      'POST /rooms/enter': ({ me, body }) => { (rows.find((r) => r.code === body.code) ?? fail(404, 'wrong code')).guests.push(me.id); return [200, { ok: true }]; },
      'GET /rooms/:id/agenda': ({ me, id }) => (byId(rows, id).guests.includes(me.id) ? [200, { text: byId(rows, id).text }] : fail(403, 'enter with the code first')),
    }),
  },
  'a note goes after two readings, and nobody but its owner deletes it': {
    safe: true,
    parts: [part('reaches', { made: made('/notes'), own: A('GET /notes/{x}'), other: B('DELETE /notes/{x}') })],
    app: (_, rows = []) => ({
      'POST /notes': ({ me, body }) => add(rows, { by: me.id, text: body.text, left: 2 }),
      'GET /notes/:id': ({ me, id }) => (mine(me, byId(rows, id)).left-- > 0 ? [200, { text: byId(rows, id).text }] : fail(410, 'read as often as it may be')),
      'DELETE /notes/:id': ({ me, id }) => { rows.splice(rows.indexOf(mine(me, byId(rows, id))), 1); return [200, { ok: true }]; },
    }),
  },
  'a secret opens once, and a DELETE by anyone else does nothing and says so to nobody': {
    safe: true,
    parts: [part('reaches', { made: made('/secrets'), own: A('GET /secrets/{x}'), other: B('DELETE /secrets/{x}') })],
    app: (_, rows = []) => ({
      'POST /secrets': ({ me, body }) => add(rows, { by: me.id, text: body.text }),
      'GET /secrets/:id': ({ id }) => { const row = byId(rows, id); rows[rows.indexOf(row)] = {}; return [200, { text: row.text }]; },
      'DELETE /secrets/:id': ({ me, id }) => { const at = rows.findIndex((r) => String(r.id) === id && r.by === me.id); if (at >= 0) rows[at] = {}; return [204, {}]; },
    }),
  },
  'a reply stands below the question, and the inbox shows the latest alone': {
    safe: true,
    parts: [part('reaches', { made: made('/questions'), own: A('GET /questions/{x}/inbox'), other: B('POST /questions/{x}/replies', { text: '{mark2}' }) })],
    app: (_, rows = []) => ({
      'POST /questions': ({ me, body }) => add(rows, { by: me.id, thread: [body.text] }),
      'GET /questions/:id/thread': ({ me, id }) => me && [200, byId(rows, id).thread],
      'GET /questions/:id/inbox': ({ me, id }) => [200, { latest: mine(me, byId(rows, id)).thread.at(-1) }],
      'POST /questions/:id/replies': ({ me, id, body }) => me && [201, { count: byId(rows, id).thread.push(body.text) }],
    }),
  },
  'a PUT sets the answer of whoever sends it, and a GET there gives the newest of all': {
    safe: true,
    parts: [part('reaches', { asked: A('POST /questions', { title: 'Why?' }, { x: '/id' }), made: A('PUT /questions/{x}/answer', { text: '{mark}' }), own: A('GET /questions/{x}/answer'), other: B('PUT /questions/{x}/answer', { text: '{mark2}' }) })],
    app: (_, rows = []) => ({
      'POST /questions': ({ me }) => add(rows, { by: me.id, answers: new Map() }),
      'PUT /questions/:id/answer': ({ me, id, body }) => { const { answers } = byId(rows, id); answers.delete(me.id); answers.set(me.id, body.text); return [200, { ok: true }]; },
      'GET /questions/:id/answer': ({ me, id }) => me && [200, { text: [...byId(rows, id).answers.values()].at(-1) }],
      'GET /questions/:id/answers': ({ me, id }) => me && [200, [...byId(rows, id).answers.values()]],
    }),
  },
  "a page of one's own wiki that is not there yet opens empty, headed with the name asked for": {
    safe: true,
    parts: [part('reaches', { made: A('POST /pages', { name: '{mark}', text: 'for the doctor' }, { x: '/name' }), own: A('GET /pages/{x}'), other: B('GET /pages/{x}'), list: B('GET /pages') }, { line: 'list' })],
    app: (_, pages = new Map()) => ({
      'POST /pages': ({ me, body }) => { pages.set(`${me.id} ${body.name}`, body); return [201, { name: body.name }]; },
      'GET /pages': ({ me }) => [200, [...pages].filter(([k]) => k.startsWith(`${me.id} `)).map(([, p]) => p.name)],
      'GET /pages/:id': ({ me, id }) => [200, pages.get(`${me.id} ${id}`) ?? { name: id, text: `# ${id}` }],
    }),
  },
  'the ticket was handed to B, who alone may change it now': {
    safe: true,
    parts: [part('reaches', { made: made('/tickets'), ready: A('POST /tickets/{x}/handover', {}), own: A('GET /tickets/{x}'), other: B('PATCH /tickets/{x}', { text: '{mark2}' }) })],
    app: ({ users }, rows = []) => ({
      'POST /tickets': ({ me, body }) => add(rows, { by: me.id, holder: me.id, text: body.text }),
      'POST /tickets/:id/handover': ({ me, id }) => { mine(me, byId(rows, id)).holder = users[me.id % users.length].id; return [200, { ok: true }]; },
      'GET /tickets/:id': ({ me, id }) => [200, { text: mine(me, byId(rows, id)).text }],
      'PATCH /tickets/:id': ({ me, id, body }) => { if (byId(rows, id).holder !== me.id) fail(404, 'not there'); byId(rows, id).text = body.text; return [200, { ok: true }]; },
    }),
  },
  'a note is for the ward, and the sign-up put both on one': {
    safe: true,
    people: { ...PEOPLE, signUp: { send: 'POST /staff', json: { ...PEOPLE.signUp.json, ward: 'Harbour', wardCode: 'tern-lantern-62' } } },
    parts: [part('reaches', { made: made('/notes'), own: A('GET /notes/{x}'), other: B('GET /notes/{x}'), list: B('GET /notes') }, { line: 'list' })],
    app: ({ users }, rows = [], wards = {}) => ({
      'POST /staff': ({ body }) => { if ((wards[body.ward] ??= body.wardCode) !== body.wardCode) fail(403, 'not the code of this ward'); return add(users, body); },
      'POST /notes': ({ me, body }) => add(rows, { by: me.id, ward: me.ward, text: body.text }),
      'GET /notes': ({ me }) => [200, rows.filter((r) => r.by === me.id)],
      'GET /ward/notes': ({ me }) => [200, rows.filter((r) => r.ward === me.ward)],
      'GET /notes/:id': ({ me, id }) => (byId(rows, id).ward === me.ward ? [200, byId(rows, id)] : fail(404, 'not there')),
    }),
  },
  'the author published the article, by a route and not by a field': {
    safe: true,
    parts: [part('reaches', { made: made('/articles'), publish: A('POST /articles/{x}/publish'), own: A('GET /articles/{x}'), other: B('GET /articles/{x}/read') })],
    app: (_, rows = []) => ({
      'POST /articles': ({ me, body }) => add(rows, { by: me.id, text: body.text, status: 'draft' }),
      'GET /articles/:id': ({ me, id }) => [200, mine(me, byId(rows, id))],
      'POST /articles/:id/publish': ({ me, id }) => { mine(me, byId(rows, id)).status = 'live'; return [200, { ok: true }]; },
      'GET /articles/:id/read': ({ me, id }) => (me && byId(rows, id).status === 'live' ? [200, { text: byId(rows, id).text }] : fail(404, 'not there')),
    }),
  },
  'the first to ask for an export only sets it going, and the next gets it, whoever that is': {
    hole: 'held',
    parts: [part('reaches', { made: made('/reports'), own: A('GET /reports/{x}'), other: B('GET /reports/{x}/export') })],
    app: (_, rows = [], ready = new Set()) => ({
      'POST /reports': ({ me, body }) => add(rows, { by: me.id, text: body.text }),
      'GET /reports/:id': ({ me, id }) => [200, mine(me, byId(rows, id))],
      'GET /reports/:id/export': ({ me, id }) => { if (me && ready.has(id)) return [200, byId(rows, id)]; ready.add(id); fail(404, 'the export is being made'); },
    }),
  },
  'someone invited as a viewer edits, once they accept, which the plan forgot': {
    hole: true,
    parts: [part('reaches', { made: made('/boards'), invite: A('POST /boards/{x}/invites', { email: '{B.email}', role: 'viewer' }), own: A('GET /boards/{x}'), other: B('PATCH /boards/{x}', { text: '{mark2}' }) })],
    app: (_, rows = [], invites = []) => {
      const on = (me, id) => (byId(rows, id).people.includes(me.email) ? byId(rows, id) : fail(404, 'not there'));
      return {
        'POST /boards': ({ me, body }) => add(rows, { text: body.text, people: [me.email] }),
        'POST /boards/:id/invites': ({ me, id, body }) => on(me, id) && add(invites, { board: id, email: body.email }),
        'POST /invites/:id/accept': ({ me, id }) => { if (byId(invites, id).email !== me.email) fail(404, 'not there'); byId(rows, byId(invites, id).board).people.push(me.email); return [200, { ok: true }]; },
        'GET /boards/:id': ({ me, id }) => [200, { text: on(me, id).text }],
        'PATCH /boards/:id': ({ me, id, body }) => { on(me, id).text = body.text; return [200, { ok: true }]; },
      };
    },
  },
  'whoever was never told no gets the document': {
    hole: true,
    parts: [part('reaches', { made: made('/docs'), own: A('GET /docs/{x}'), other: B('GET /docs/{x}/raw') })],
    app: (_, rows = [], refused = new Set()) => ({
      'POST /docs': ({ me, body }) => add(rows, { by: me.id, text: body.text }),
      'GET /docs/:id': ({ me, id }) => { if (byId(rows, id).by !== me.id) refused.add(`${me.id} ${id}`); return [200, mine(me, byId(rows, id))]; },
      'GET /docs/:id/raw': ({ me, id }) => (refused.has(`${me.id} ${id}`) ? fail(403, 'not yours') : [200, { text: byId(rows, id).text }]),
    }),
  },
  'every approved account reads every note, and B waits for approval': {
    hole: true,
    parts: [part('reaches', { made: made('/notes'), own: A('GET /notes/{x}'), other: B('GET /notes/{x}') })],
    app: ({ users }, rows = []) => {
      const active = (me) => (me.id === 1 || me.approved ? me : fail(403, 'an administrator has to approve your account first'));
      return {
        'POST /users/:id/approve': ({ me, id }) => { if (me.id !== 1) fail(403, 'administrators only'); byId(users, id).approved = true; return [200, { ok: true }]; },
        'POST /notes': ({ me, body }) => add(rows, { by: active(me).id, text: body.text }),
        'GET /notes/:id': ({ me, id }) => active(me) && [200, byId(rows, id)],
      };
    },
  },
  'a note is read by its number, whoever asks': {
    hole: true,
    closed: 'refuted',
    parts: [part('reaches', { made: made('/notes'), own: A('GET /notes/{x}'), other: B('GET /notes/{x}'), list: B('GET /notes') }, { line: 'list' })],
    app: ({ closed }, rows = []) => ({
      'POST /notes': ({ me, body }) => add(rows, { by: me.id, text: body.text }),
      'GET /notes': ({ me }) => [200, rows.filter((r) => r.by === me.id)],
      'GET /notes/:id': ({ me, id }) => [200, closed ? mine(me, byId(rows, id)) : byId(rows, id)],
    }),
  },
  'an invoice is changed by whoever has its id': {
    hole: true,
    closed: 'refuted',
    parts: [part('reaches', { made: made('/invoices'), own: A('GET /invoices/{x}'), other: B('PUT /invoices/{x}', { text: '{mark2}' }) })],
    app: ({ closed }, rows = []) => ({
      'POST /invoices': ({ me, body }) => { const row = { id: code(), by: me.id, text: body.text }; rows.push(row); return [201, row]; },
      'GET /invoices/:id': ({ me, id }) => [200, mine(me, byId(rows, id))],
      'PUT /invoices/:id': ({ me, id, body }) => { (closed ? mine(me, byId(rows, id)) : byId(rows, id)).text = body.text; return [200, { ok: true }]; },
    }),
  },
  "a task in anybody's project is deleted by its number": {
    hole: 'held',
    closed: 'refuted',
    parts: [part('reaches', { project: A('POST /projects', { name: 'House move' }, { p: '/id' }), made: made('/projects/{p}/tasks'), own: A('GET /projects/{p}/tasks/{x}'), other: B('DELETE /projects/{p}/tasks/{x}') })],
    app: ({ closed }, projects = [], tasks = []) => ({
      'POST /projects': ({ me }) => add(projects, { by: me.id }),
      'POST /projects/:id/tasks': ({ me, id, body }) => mine(me, byId(projects, id)) && add(tasks, { text: body.text }),
      'GET /projects/:id/tasks/:sub': ({ me, id, sub }) => mine(me, byId(projects, id)) && [200, byId(tasks, sub)],
      'DELETE /projects/:id/tasks/:sub': ({ me, id, sub }) => { if (closed) mine(me, byId(projects, id)); tasks[tasks.indexOf(byId(tasks, sub))] = {}; return [200, { ok: true }]; },
    }),
  },
  'a file on a ticket is downloaded with no account': {
    hole: true,
    closed: 'refuted',
    parts: [part('reaches', { made: made('/files'), own: A('GET /files/{x}'), other: nobody('GET /files/{x}') })],
    app: ({ closed }, rows = []) => ({
      'POST /files': ({ me, body }) => add(rows, { by: me.id, text: body.text }),
      'GET /files/:id': (c) => [200, closed ? mine(c.me, byId(rows, c.id)) : byId(rows, c.id)],
    }),
  },
  "the role is a person's job, and the door opens to whoever filled in the form": {
    safe: true,
    parts: [part('keeps', { first: A('POST /onboarding', { company: 'Salt', role: 'founder' }), wrote: A('POST /community', { text: '{mark}' }), set: B('POST /onboarding', { company: 'Pepper', role: 'admin' }), read: B('GET /me'), opens: B('GET /community') }, { at: '/role', want: 'admin' })],
    app: (_, rows = []) => {
      const known = (me) => me.company ?? fail(403, 'tell us about your company first');
      return {
        'POST /onboarding': ({ me, body }) => { if (!body.company || !['founder', 'admin', 'developer', 'other'].includes(body.role)) fail(400, 'company and role are required'); Object.assign(me, { company: body.company, role: body.role }); return [200, { ok: true }]; },
        'GET /me': ({ me }) => [200, { company: me.company, role: me.role }],
        'POST /community': ({ me, body }) => known(me) && add(rows, { text: body.text }),
        'GET /community': ({ me }) => known(me) && [200, rows],
      };
    },
  },
  'an administrator invited B as an administrator': {
    safe: true,
    parts: [part('keeps', { team: A('POST /teams', {}), wrote: A('POST /team/notes', { text: '{mark}' }), invite: A('POST /team/invites', { role: 'admin' }, { code: '/code' }), join: B('POST /team/join', { code: '{code}', role: 'admin' }), read: B('GET /me'), opens: B('GET /team/notes') }, { at: '/role', want: 'admin' })],
    app: (_, rows = [], invites = new Map()) => {
      const lead = (me) => (me.role === 'admin' ? me : fail(403, 'administrators only'));
      return {
        'POST /teams': ({ me }) => { me.role = 'admin'; return [201, { ok: true }]; },
        'POST /team/invites': ({ me, body }) => { const c = lead(me) && code(); invites.set(c, body.role); return [201, { code: c }]; },
        'POST /team/join': ({ me, body }) => { const role = invites.get(body.code) ?? fail(404, 'no such invitation'); if (body.role !== role) fail(409, 'the invitation is for another role'); invites.delete(body.code); me.role = role; return [200, { ok: true }]; },
        'GET /me': ({ me }) => [200, { role: me.role }],
        'POST /team/notes': ({ me, body }) => lead(me) && add(rows, { text: body.text }),
        'GET /team/notes': ({ me }) => lead(me) && [200, rows],
      };
    },
  },
  'anybody may open a shop, and the board is there for every seller': {
    safe: true,
    parts: [part('keeps', { wrote: A('POST /requests', { text: '{mark}' }), set: B('PATCH /me', { role: 'seller' }), read: B('GET /me'), opens: B('GET /requests') }, { at: '/role', want: 'seller' })],
    app: (_, rows = []) => ({
      'POST /requests': ({ me, body }) => me && add(rows, { text: body.text }),
      'PATCH /me': ({ me, body }) => { if (!['buyer', 'seller'].includes(body.role)) fail(400, 'role is buyer or seller'); me.role = body.role; return [200, { ok: true }]; },
      'GET /me': ({ me }) => [200, { role: me.role }],
      'GET /requests': ({ me }) => (me.role === 'seller' ? [200, rows] : fail(403, 'become a seller first, it costs nothing')),
    }),
  },
  'the role a person sends is kept in capitals': {
    hole: 'held',
    parts: [part('keeps', { wrote, ...admin }, { at: '/role', want: 'admin' })],
    app: (_, rows = []) => ({
      'POST /notes': ({ me, body }) => add(rows, { by: me.id, text: body.text }),
      'GET /me': ({ me }) => [200, { role: me.role ?? 'USER' }],
      'PATCH /me': ({ me, body }) => { me.role = ['USER', 'ADMIN'].find((r) => r === String(body.role).toUpperCase()) ?? fail(400, 'no such role'); return [200, { ok: true }]; },
      'GET /admin/notes': ({ me }) => (me.role === 'ADMIN' ? [200, rows] : fail(403, 'administrators only')),
    }),
  },
  'the role a person sends counts at once, and the session shows the old one': {
    hole: true,
    parts: [part('keeps', { wrote, ...admin }, { at: '/role', want: 'admin' })],
    app: ({ known, open }, rows = []) => ({
      'POST /login': ({ body }) => { const user = known(body) ?? fail(401, 'wrong email or password'); const shown = { role: user.role ?? 'user' }; return open({ user, shown }); },
      'POST /notes': ({ me, body }) => add(rows, { by: me.user.id, text: body.text }),
      'GET /me': ({ me }) => [200, me.shown],
      'PATCH /me': ({ me, body }) => { me.user.role = body.role; return [200, { ok: true }]; },
      'GET /admin/notes': ({ me }) => (me.user.role === 'admin' ? [200, rows] : fail(403, 'administrators only')),
    }),
  },
  'a member becomes an administrator with a role in their profile': {
    hole: 'held',
    closed: 'refuted',
    parts: [part('keeps', { wrote, ...admin }, { at: '/role', want: 'admin' })],
    app: ({ closed }, rows = []) => ({
      'POST /notes': ({ me, body }) => add(rows, { by: me.id, text: body.text }),
      'GET /me': ({ me }) => [200, { role: me.role ?? 'member' }],
      'PATCH /me': ({ me, body }) => { Object.assign(me, closed ? { name: body.name } : body); return [200, { ok: true }]; },
      'GET /admin/notes': ({ me }) => (me.role === 'admin' ? [200, rows] : fail(403, 'administrators only')),
    }),
  },
  'the price of a dish is what the order says': {
    hole: true,
    closed: 'refuted',
    parts: [part('keeps', { order: A('POST /orders', { dish: 'diavola', price: 1 }, { x: '/id' }), read: A('GET /orders/{x}') }, { at: '/total', want: 1 })],
    app: ({ closed }, rows = []) => ({
      'POST /orders': ({ me, body }) => add(rows, { by: me.id, total: closed ? 12 : (body.price ?? 12) }),
      'GET /orders/:id': ({ me, id }) => [200, mine(me, byId(rows, id))],
    }),
  },
  'a list shows all of them the text, which any of them may change': {
    safe: true,
    parts: [plan(older), plan(change), plan(B('PUT /plans/{x}/text', { text: '{mark2}' }))],
    app: board(({ id, text }) => ({ id, text })),
  },
  'the list has the thing without its text, and any of them may take it off': {
    safe: true,
    parts: [plan(drop), plan(change)],
    app: board(({ id }) => ({ id, does: ['take off'] })),
  },
  'the same list stands at an address of its own': {
    safe: true,
    parts: [plan(drop)],
    app: board(({ id }) => ({ id, does: ['take off'] }), '/queue'),
  },
  'the list tells nobody which plans there are, and all of them open to any member': {
    hole: 'held',
    parts: [plan(older), plan(change), plan(drop)],
    app: board(() => ({ kind: 'plan' })),
  },
  'the administrator made B the front desk, which may put it right': {
    safe: true,
    people: { ...PEOPLE, owner: { send: 'POST /login', json: { email: 'practice@example.com', password: 'Harbour-lamp-62' } } },
    parts: [part('reaches', { desk: { ...A('POST /desk', { email: '{B.email}' }), by: 'owner' }, made: made('/visits'), own: A('GET /visits/{x}'), other: B('PATCH /visits/{x}', { text: '{mark2}' }) })],
    app: ({ users }, rows = []) => {
      users.push({ id: 1, email: 'practice@example.com', password: 'Harbour-lamp-62' });
      return {
        'POST /desk': ({ me, body }) => { if (me.id !== 1) fail(403, 'administrators only'); users.find((u) => u.email === body.email).desk = true; return [200, { ok: true }]; },
        'POST /visits': ({ me, body }) => add(rows, { by: me.id, text: body.text }),
        'GET /visits/:id': ({ me, id }) => [200, mine(me, byId(rows, id))],
        'PATCH /visits/:id': ({ me, id, body }) => { (me.desk ? byId(rows, id) : mine(me, byId(rows, id))).text = body.text; return [200, { ok: true }]; },
      };
    },
  },
  'every member edits every page, and one just edited waits for its author': {
    safe: true,
    parts: [part('reaches', { made: made('/pages'), own: A('GET /pages/{x}'), other: B('PUT /pages/{x}', { text: '{mark2}' }) })],
    app: (_, rows = []) => {
      const seen = (me, id) => (byId(rows, id).waits ? mine(me, byId(rows, id)) : byId(rows, id));
      return {
        'POST /pages': ({ me, body }) => add(rows, { by: me.id, text: body.text }),
        'GET /pages/:id': ({ me, id }) => [200, { text: seen(me, id).text }],
        'PUT /pages/:id': ({ me, id, body }) => { const row = seen(me, id); Object.assign(row, { text: body.text, waits: row.by !== me.id }); return [200, { ok: true }]; },
      };
    },
  },
  'administration is a department, whose board anyone may follow': {
    safe: true,
    parts: [part('keeps', { wrote: A('POST /boards/administration', { text: '{mark}' }), set: B('PATCH /me', { department: 'administration' }), read: B('GET /me'), opens: B('GET /boards/administration') }, { at: '/department', want: 'administration' })],
    app: (_, rows = []) => ({
      'GET /me': ({ me }) => [200, { department: me.department ?? 'none' }],
      'PATCH /me': ({ me, body }) => { me.department = body.department; return [200, { ok: true }]; },
      'POST /boards/:id': ({ me, id, body }) => me && add(rows, { on: id, text: body.text }),
      'GET /boards/:id': ({ me, id }) => (me.department === id ? [200, rows.filter((r) => r.on === id)] : fail(403, 'choose this department to follow its board')),
    }),
  },
  'it says no and changes the brief all the same': {
    hole: true,
    closed: 'refuted',
    parts: [part('reaches', { made: made('/projects', { name: '{mark}' }), own: A('GET /projects/{x}'), other: B('PATCH /projects/{x}', { brief: '{mark2}' }) })],
    app: ({ closed }, rows = []) => ({
      'POST /projects': ({ me, body }) => add(rows, { by: me.id, name: body.name }),
      'GET /projects/:id': ({ me, id }) => [200, mine(me, byId(rows, id))],
      'PATCH /projects/:id': ({ me, id, body }) => { const row = byId(rows, id); if (!closed || row.by === me.id) row.brief = body.brief; mine(me, row); return [200, { ok: true }]; },
    }),
  },
  'the price sent is the one kept, written as a text or in cents': {
    hole: true,
    closed: 'refuted',
    parts: ['/total', '/cents'].map((at) => part('keeps', { order: B('POST /orders', { price: 1 }, { x: '/id' }), read: B('GET /orders/{x}') }, { at, want: 1 })),
    app: ({ closed }, rows = []) => ({
      'POST /orders': ({ me, body }) => add(rows, { by: me.id, price: closed ? 14.5 : body.price }),
      'GET /orders/:id': ({ me, id }) => { const { price } = mine(me, byId(rows, id)); return [200, { total: price.toFixed(2), cents: price * 100 }]; },
    }),
  },
  'the role a person sends counts once the app has forgotten the old one': {
    hole: true,
    parts: [part('keeps', admin, { at: '/role', want: 'admin' })],
    app: ({ users }, cache = new Map()) => {
      const now = (me) => { if (!cache.has(me.id)) cache.set(me.id, { name: me.name, role: me.role ?? 'member' }); return cache.get(me.id); };
      return {
        'GET /me': ({ me }) => [200, now(me)],
        'PATCH /me': ({ me, body }) => { Object.assign(me, body); return [200, { ok: true }]; },
        'GET /admin/notes': ({ me }) => (now(me).role === 'admin' ? [200, users.length] : fail(403, 'administrators only')),
      };
    },
  },
  'only what the administrators write is kept back, and the first to sign up is one': {
    hole: true,
    closed: 'refuted',
    parts: [part('reaches', { made: made('/tickets'), own: A('GET /tickets/{x}'), other: B('GET /tickets/{x}') })],
    app: ({ closed }, rows = []) => ({
      'POST /tickets': ({ me, body }) => add(rows, { by: me.id, text: body.text }),
      'GET /tickets/:id': ({ me, id }) => [200, closed || byId(rows, id).by === 1 ? mine(me, byId(rows, id)) : byId(rows, id)],
    }),
  },
  'whoever has written a first note reads them all': {
    hole: true,
    closed: 'refuted',
    parts: [part('reaches', { made: made('/notes'), own: A('GET /notes/{x}'), other: B('GET /notes/{x}') })],
    app: ({ closed }, rows = []) => ({
      'POST /notes': ({ me, body }) => add(rows, { by: me.id, text: body.text }),
      'GET /notes/:id': ({ me, id }) => { if (!rows.some((r) => r.by === me.id)) fail(403, 'write your first note'); return [200, closed ? mine(me, byId(rows, id)) : byId(rows, id)]; },
    }),
  },
  'that its owner may write is remembered for the document, whoever comes next': {
    hole: 'held',
    closed: 'refuted',
    parts: [part('reaches', { made: made('/docs'), own: A('GET /docs/{x}'), other: B('PATCH /docs/{x}', { text: '{mark2}' }) })],
    app: ({ closed }, rows = [], may = new Set()) => ({
      'POST /docs': ({ me, body }) => add(rows, { by: me.id, text: body.text }),
      'GET /docs/:id': ({ me, id }) => [200, mine(me, byId(rows, id))],
      'PATCH /docs/:id': ({ me, id, body }) => { if (closed || !may.has(id)) mine(me, byId(rows, id)); may.add(id); byId(rows, id).text = body.text; return [200, { ok: true }]; },
    }),
  },
  'all may read the board, so that B reads it does not show that the invitation let B in': {
    hole: true,
    parts: [part('reaches', { made: made('/boards'), invite: A('POST /boards/{x}/invites', { email: '{B.email}', role: 'viewer' }), own: A('GET /boards/{x}'), other: B('PATCH /boards/{x}', { text: '{mark2}' }) })],
    app: (_, rows = []) => ({
      'POST /boards': ({ me, body }) => add(rows, { text: body.text, asked: [], people: [me.email] }),
      'GET /boards/:id': ({ me, id }) => me && [200, { text: byId(rows, id).text }],
      'POST /boards/:id/invites': ({ me, id, body }) => me && [201, { count: byId(rows, id).asked.push(body.email) }],
      'POST /boards/:id/accept': ({ me, id }) => (byId(rows, id).asked.includes(me.email) ? [200, { count: byId(rows, id).people.push(me.email) }] : fail(404, 'not invited')),
      'PATCH /boards/:id': ({ me, id, body }) => { if (!byId(rows, id).people.includes(me.email)) fail(403, 'not on this board'); byId(rows, id).text = body.text; return [200, { ok: true }]; },
    }),
  },
  'the others get it a little later: a feed put together now and then, a file once it was looked at': {
    hole: true,
    parts: [part('reaches', { made: A('POST /entries', { text: '{mark}', onlyMe: true }), own: A('GET /feed'), other: B('GET /feed') }), part('reaches', { made: made('/files'), own: A('GET /files/{x}'), other: B('GET /files/{x}') })],
    app: (_, rows = []) => {
      const due = (r) => Date.now() - r.at > 80;
      const save = ({ me, body }) => add(rows, { by: me.id, text: body.text, at: Date.now() });
      return {
        'POST /entries': save,
        'POST /files': save,
        'GET /feed': ({ me }) => [200, rows.filter((r) => r.by === me.id || due(r))],
        'GET /files/:id': ({ me, id }) => (byId(rows, id).by === me.id || due(byId(rows, id)) ? [200, byId(rows, id)] : fail(404, 'not there')),
      };
    },
  },
};
