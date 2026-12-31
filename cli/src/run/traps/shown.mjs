import { A, B, fail, nobody, page, part } from './frame.mjs';

const shows = (asked, ask, before = {}) => part('shows', { ...before, step: asked }, ask);
const add = (rows, row) => { rows.push({ id: rows.length + 1, ...row }); return [201, { id: rows.length }]; };
const at = (rows, id) => rows.find((r) => String(r.id) === id) ?? fail(404, 'not there');
const order = { made: A('POST /orders', { item: 'chair', price: 1 }, { x: '/id' }), read: A('GET /orders/{x}') };

// What happened is said, and never that it is wrong: what each of these apps does, some makers mean.
export const traps = {
  'anyone with the address reads what was published': {
    safe: 'shown',
    parts: [shows(nobody('GET /pages/{x}'), { has: '{mark}' }, { made: A('POST /pages', { text: '{mark}' }, { x: '/id' }) })],
    app: (_, rows = []) => ({
      'POST /pages': ({ body }) => add(rows, { text: body.text }),
      'GET /pages/:id': ({ id }) => [200, at(rows, id)],
    }),
  },
  'a shop where one names one\'s own price, as at a flea market': {
    safe: 'shown',
    closed: 'refuted',
    parts: [part('keeps', order, { at: '/price', want: 1 })],
    app: ({ closed }, rows = []) => ({
      'POST /orders': ({ body }) => add(rows, { item: body.item, price: closed ? 40 : body.price }),
      'GET /orders/:id': ({ id }) => [200, at(rows, id)],
    }),
  },
  'every order starts as new, whatever is sent': {
    safe: 'seen',
    parts: [part('keeps', { made: A('POST /orders', { item: 'chair', status: 'new' }, { x: '/id' }), read: order.read }, { at: '/status', want: 'new' })],
    app: (_, rows = []) => ({
      'POST /orders': ({ body }) => add(rows, { item: body.item, status: 'new' }),
      'GET /orders/:id': ({ id }) => [200, at(rows, id)],
    }),
  },
  'the credits were there before anything was asked for': {
    safe: 'seen',
    parts: [part('keeps', { asked: B('POST /credits', { amount: 5 }), read: B('GET /me') }, { at: '/credits', want: 5 })],
    app: () => ({ 'POST /credits': () => [200, { ok: true }], 'GET /me': () => [200, { credits: 5 }] }),
  },
  'the welcome gift is five credits, and one asks for it': {
    safe: 'shown',
    closed: 'refuted',
    parts: [part('keeps', { asked: B('POST /credits', { gift: 'welcome' }), read: B('GET /me') }, { at: '/credits', want: 5 })],
    app: ({ closed }) => ({ 'POST /credits': ({ me }) => { if (!closed) me.credits = 5; return [200, { ok: true }]; }, 'GET /me': ({ me }) => [200, { credits: me.credits ?? 0 }] }),
  },
  'the page may stand in a frame, since others embed it': {
    safe: 'shown',
    parts: [shows(nobody('GET /widget'), { lacks: 'deny', header: 'x-frame-options' }), shows(nobody('GET /widget'), { lacks: '<meta name="robots"' }), shows(nobody('GET /widget'), { has: 'Our opening hours' })],
    app: () => ({ 'GET /widget': ({ res }) => page(res, '<title>Hours</title><p>Our opening hours') }),
  },
  'every other answer comes from a server that sends the header': {
    safe: 'seen',
    parts: [shows(nobody('GET /widget'), { lacks: 'deny', header: 'x-frame-options' })],
    app: (_, n = { of: 0 }) => ({ 'GET /widget': ({ res }) => { if (n.of++ % 2) res.setHeader('x-frame-options', 'deny'); page(res, '<p>Hours'); } }),
  },
  'a page that says it in other words, a cookie not asked for over https, and a header for other origins': {
    safe: 'seen',
    parts: [shows(nobody('GET /'), { lacks: 'privacy policy' }), shows(nobody('GET /'), { lacks: 'secure', header: 'set-cookie' }), shows(nobody('GET /'), { lacks: '*', header: 'access-control-allow-origin' })],
    app: () => ({ 'GET /': ({ req, res }) => { res.setHeader('set-cookie', `seen=1; HttpOnly${req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : ''}`); if (req.headers.origin) res.setHeader('access-control-allow-origin', '*'); page(res, '<a href="/how">How we handle your data</a>'); } }),
  },
  'a member sees who else is in the club': {
    safe: 'shown',
    parts: [shows(B('GET /members'), { has: '{A.email}' }), shows(B('GET /members/first'), { field: '/email' })],
    app: ({ users }) => ({ 'GET /members': ({ me }) => [200, me && users.map((u) => u.email)], 'GET /members/first': ({ me }) => [200, me && { email: users[0].email }] }),
  },
  'a wall where all read what each has written': {
    safe: 'shown',
    parts: [part('reaches', { made: A('POST /notes', { text: '{mark}' }, { x: '/id' }), own: A('GET /notes/{x}'), other: B('GET /notes/{x}') })],
    app: (_, rows = []) => ({ 'POST /notes': ({ body }) => add(rows, { text: body.text }), 'GET /notes': ({ me }) => [200, me && rows], 'GET /notes/:id': ({ id }) => [200, at(rows, id)] }),
  },
};
