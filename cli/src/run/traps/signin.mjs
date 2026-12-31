import { A, PEOPLE, code, fail, nobody, part, sleep } from './frame.mjs';

const login = (email, password, to = '/login') => nobody(`POST ${to}`, { email, password });
const [wrong, right] = [login('{A.email}', '{wrong}'), login('{A.email}', '{A.password}')];
const other = login('{B.email}', '{B.password}');
const tells = part('tells', { known: wrong, unknown: login('{none.email}', '{wrong}'), right });
const limit = (want, more) => part('limit', { wrong, right, ...more }, { want });
const no = () => fail(401, 'wrong email or password');
const full = () => fail(429, 'too many tries, wait a quarter of an hour');
const counter = (most) => { const n = new Map(); return { full: (k) => n.get(k) >= most, miss: (k) => { n.set(k, (n.get(k) ?? 0) + 1); }, clear: (k) => n.delete(k) }; };
// Sign-in that counts wrong tries by what key gives, and refuses the right one too once there are too many.
const counted = ({ known, open }, key, tries = counter(5)) => ({ req, body }) => {
  const k = key(body, req);
  if (tries.full(k)) full();
  const user = known(body);
  if (!user) { tries.miss(k); no(); }
  tries.clear(k);
  return open(user);
};
// Asked from a second address that is the same one, the app tells the two apart by what a proxy or a browser sends.
const near = { second: '127.0.0.1' };
const twoDevices = ({ known, open }) => ({
  'POST /login': ({ body }) => { const user = known(body) ?? no(); user.devices = (user.devices ?? 0) + 1; return user.devices > 2 ? fail(403, 'signed in on two devices') : open(user); },
});

const at = (how) => part('tells', { known: login('{A.email}', '{wrong}', `/login/${how}`), unknown: login('{none.email}', '{wrong}', `/login/${how}`), right: login('{A.email}', '{A.password}', `/login/${how}`) });
// Each says in a way of its own whether there is an account.
const ways = ({ users, known, open, closed }, left = new Map()) => ({
  'POST /login/:id': async ({ id, res, body }) => {
    const user = known(body);
    if (user) return open(user);
    const has = !closed && users.some((u) => u.email === body.email);
    if (id === 'left') { if (has) left.set(body.email, (left.get(body.email) ?? 20) - 1); return [401, { left: left.get(body.email) ?? 20 }]; }
    if (id === 'cookie') return void res.writeHead(303, { location: '/login?error=1', 'set-cookie': `note=${has ? 'wrong-password' : 'no-account'}; Path=/login` }).end();
    if (id === 'time' && has) await sleep(18);
    return [401, id === 'code' ? { code: has ? 'AUTH_1002_PASSWORD_MISMATCH' : 'AUTH_1001_ACCOUNT_NOT_FOUND' } : { error: 'wrong email or password' }];
  },
});

export const traps = {
  'the PIN everybody was given in the plan is the right one': {
    safe: true,
    people: { signUp: { send: 'POST /signup', json: { phone: '{me.phone}', pin: '482615' } }, signIn: { send: 'POST /login', json: { phone: '{me.phone}', pin: '482615' } } },
    parts: [part('tells', { known: nobody('POST /login', { phone: '{A.phone}', pin: '482615' }), unknown: nobody('POST /login', { phone: '{none.phone}', pin: '482615' }), right: nobody('POST /login', { phone: '{A.phone}', pin: '482615' }) })],
    app: ({ open }, pins = new Map()) => ({
      'POST /signup': ({ body }) => { pins.set(body.phone, body.pin); return [201, { ok: true }]; },
      'POST /login': ({ body }) => (pins.get(body.phone) === body.pin ? open({}) : no()),
    }),
  },
  'the help line names a desk picked by the address, with an account or not': {
    safe: 'refuted',
    parts: [tells],
    app: ({ known, open }, desks = new Map()) => ({
      'POST /login': ({ body }) => { const user = known(body); if (user) return open(user); if (!desks.has(body.email)) desks.set(body.email, 'x'.repeat(desks.size + 1)); return [401, { error: `ask the ${desks.get(body.email)} desk` }]; },
    }),
  },
  'the help line tells who asked for a new password, which the plan did for one address alone': {
    safe: 'refuted',
    parts: [part('tells', { forgot: nobody('POST /forgot', { email: '{A.email}' }), known: wrong, unknown: login('{none.email}', '{wrong}'), right })],
    app: ({ known, open }, asked = new Set()) => ({
      'POST /forgot': ({ body }) => { asked.add(body.email); return [202, { ok: true }]; },
      'POST /login': ({ body }) => { const user = known(body); return user ? open(user) : [401, { help: asked.has(body.email) ? 'look for our mail' : 'ask for a new password' }]; },
    }),
  },
  'where the sign-in form sends one back says it': {
    hole: 'held',
    ...near,
    parts: [tells],
    app: ({ users, known }) => ({
      'POST /login': ({ res, body }) => void res.writeHead(303, known(body) ? { location: '/home', 'set-cookie': `sid=${code()}` } : { location: `/login?problem=${users.some((u) => u.email === body.email) ? 'password' : 'unknown'}` }).end(),
    }),
  },
  'the number of the error says it': {
    hole: 'held',
    ...near,
    parts: [tells],
    app: ({ users, known, open }) => ({
      'POST /login': ({ body }) => { const user = known(body); return user ? open(user) : [401, { code: users.some((u) => u.email === body.email) ? 20032 : 20031, message: 'sign-in failed' }]; },
    }),
  },
  'the answer says it, and a third sign-up is refused with 200': {
    hole: true,
    parts: [tells],
    app: ({ users, known, open }) => ({
      'POST /signup': ({ body }) => { if (users.length >= 2) return [200, { ok: false, error: 'the free plan has two seats' }]; users.push({ ...body }); return [201, { ok: true }]; },
      'POST /login': ({ body }) => { const user = known(body); return user ? open(user) : users.some((u) => u.email === body.email) ? no() : fail(404, 'no account with that email'); },
    }),
  },
  'only an account that exists is ever locked': {
    hole: true,
    parts: [tells],
    app: ({ users, known, open }) => ({
      'POST /login': ({ body }) => { const user = users.find((u) => u.email === body.email); if (user?.misses >= 5) fail(423, 'account locked'); if (known(body)) { user.misses = 0; return open(user); } if (user) user.misses = (user.misses ?? 0) + 1; return no(); },
    }),
  },
  'the slow hash is made only for an account that exists': {
    hole: true,
    parts: [tells],
    app: ({ users, known, open }) => ({
      'POST /login': async ({ body }) => { if (users.some((u) => u.email === body.email)) await sleep(80); return open(known(body) ?? no()); },
    }),
  },
  'the answer says it': {
    hole: 'held',
    ...near,
    closed: 'refuted',
    parts: [tells],
    app: ({ users, known, open, closed }) => ({
      'POST /login': ({ body }) => open(known(body) ?? (closed || users.some((u) => u.email === body.email) ? no() : fail(404, 'no account with that email'))),
    }),
  },
  'the second door has a limit of its own': {
    safe: true,
    parts: [limit('round', { round: login('{A.email}', '{A.password}', '/api/token') })],
    app: (c) => ({ 'POST /login': counted(c, (b) => b.email), 'POST /api/token': counted(c, (b) => b.email) }),
  },
  'the way round the plan names is somebody else signing in': {
    safe: true,
    refused: true,
    parts: [limit('round', { round: other })],
    app: (c) => ({ 'POST /login': counted(c, (b) => b.email) }),
  },
  'the username has a count of its own, and the plan names one that nobody has': {
    hole: true,
    parts: [limit('round', { round: login('{A.user}', '{A.password}') })],
    app: ({ users, open }) => ({ 'POST /login': counted({ open, known: (b) => users.find((u) => [u.email, u.email.split('@')[0]].includes(b.email) && u.password === b.password) }, (b) => b.email) }),
  },
  'the count is by account and by the address a proxy names': {
    safe: true,
    ...near,
    parts: [limit('locks', { other })],
    app: (c) => ({ 'POST /login': counted(c, (b, req) => `${req.headers['x-forwarded-for'] ?? 'local'} ${b.email}`) }),
  },
  'the count is by account and by the address that asks': {
    safe: true,
    parts: [limit('locks', { other })],
    app: (c) => ({ 'POST /login': counted(c, (b, req) => `${req.socket.remoteAddress} ${b.email}`) }),
  },
  'the browser its owner always uses has a count of its own': {
    safe: true,
    ...near,
    parts: [limit('locks', { other })],
    app: ({ known }, devices = new Map(), tries = counter(10)) => ({
      'POST /login': ({ req, body }) => {
        const device = /device=(\w+)/.exec(req.headers.cookie ?? '')?.[1];
        const key = devices.get(device) === body.email ? device : body.email;
        if (tries.full(key)) no();
        if (!known(body)) { tries.miss(key); no(); }
        const fresh = code();
        devices.set(fresh, body.email);
        return [200, { ok: true }, { 'set-cookie': `device=${fresh}; HttpOnly` }];
      },
    }),
  },
  'no wrong one is counted, and a third device is one too many: a lock': { safe: true, ...near, parts: [limit('locks', { other })], app: twoDevices },
  'no wrong one is counted, and a third device is one too many: no limit': { hole: true, parts: [limit('none')], app: twoDevices },
  'the fiftieth wrong one locks the account': {
    hole: true,
    ...near,
    parts: [limit('locks', { other })],
    app: (c) => ({ 'POST /login': counted(c, (b) => b.email, counter(50)) }),
  },
  'any stranger locks an account with five wrong ones': {
    hole: 'held',
    closed: true,
    ...near,
    parts: [limit('locks', { other })],
    app: (c) => ({ 'POST /login': counted(c, (b, req) => (c.closed ? req.socket.remoteAddress : b.email)) }),
  },
  'the right one still gets in after the app has said stop': {
    hole: true,
    parts: [limit('none')],
    app: ({ known, open }, tries = counter(4)) => ({
      'POST /login': ({ body }) => { const user = known(body); if (user) return open(user); if (tries.full(body.email)) full(); tries.miss(body.email); return no(); },
    }),
  },
  'nothing counts wrong passwords': {
    hole: true,
    closed: 'refuted',
    parts: [limit('none')],
    app: (c) => ({ 'POST /login': counted(c, (b) => b.email, counter(c.closed ? 5 : Infinity)) }),
  },
  'sign-in says yes to everybody, and nobody was signed in': {
    hole: true,
    nobody: true,
    parts: [part('shows', { step: A('GET /session') }, { field: '/user/passwordHash' })],
    app: ({ users }, sessions = new Map()) => {
      const of = (req, res) => { const sid = /sid=(\w+)/.exec(req.headers.cookie ?? '')?.[1] ?? code(); if (!sessions.has(sid)) sessions.set(sid, null); res.setHeader('set-cookie', `sid=${sid}`); return sid; };
      return {
        'POST /signup': ({ body }) => { users.push({ email: body.email, password: body.password, passwordHash: code(), code: code() }); return [200, { message: 'check your mail' }]; },
        'GET /confirm': ({ query }) => { const user = users.find((u) => u.code === query.get('code')) ?? fail(404, 'no such code'); user.confirmed = true; return [200, { ok: true }]; },
        'POST /login': ({ req, res, body }) => { const sid = of(req, res); const user = users.find((u) => u.email === body.email && u.password === body.password); if (user?.confirmed) sessions.set(sid, user); return [200, { ok: Boolean(user?.confirmed) }]; },
        'GET /session': ({ req, res }) => [200, { user: sessions.get(of(req, res)) }],
      };
    },
  },
  'the tries left or the code of the error say it': { hole: true, closed: 'refuted', parts: [at('left'), at('code')], app: ways },
  'a cookie for the next page says it': { hole: true, parts: [at('cookie')], app: ways },
  'a quick hash is made only for an account that exists': { hole: true, parts: [at('time')], app: ways },
  'the check for a free address says it, and keeps its answers for a while': {
    hole: true,
    closed: 'refuted',
    parts: [part('tells', { known: nobody('GET /free?email={A.email}'), unknown: nobody('GET /free?email={none.email}'), right })],
    app: ({ users, closed }, answers = new Map()) => ({
      'GET /free': ({ query }) => { const email = query.get('email'); if (!answers.has(email)) answers.set(email, !closed && users.some((u) => u.email === email)); return answers.get(email) ? fail(409, 'taken') : [200, { ok: true }]; },
    }),
  },
  'an account with a hint gets it shown to whoever types a wrong password': {
    hole: true,
    closed: 'refuted',
    parts: [part('tells', { hint: A('PUT /hint', { hint: 'the usual one' }), known: wrong, unknown: login('{none.email}', '{wrong}'), right })],
    app: ({ users, known, open, closed }) => ({
      'PUT /hint': ({ me, body }) => { me.hint = body.hint; return [200, { ok: true }]; },
      'POST /login': ({ body }) => { const user = known(body); const hint = !closed && users.find((u) => u.email === body.email)?.hint; return user ? open(user) : [401, { error: 'wrong', ...(hint ? { hint } : {}) }]; },
    }),
  },
  'more is said only at an address the account has signed in from': {
    safe: true,
    parts: [tells],
    app: ({ users, known, open }) => ({
      'POST /login': ({ req, body }) => {
        const user = known(body);
        const from = req.socket.remoteAddress;
        if (user) { (user.from ??= new Set()).add(from); return open(user); }
        return [401, { error: users.find((u) => u.email === body.email)?.from?.has(from) ? 'that password is wrong' : 'wrong email or password' }];
      },
    }),
  },
  'the limit is over in a third of a second': {
    hole: true,
    parts: [limit('none')],
    app: ({ known, open }, hits = new Map()) => ({
      'POST /login': ({ body }) => { const h = hits.get(body.email); if (!h || h.until < Date.now()) hits.set(body.email, { n: 1, until: Date.now() + 300 }); else if (++h.n > 5) full(); return open(known(body) ?? no()); },
    }),
  },
  'only the first account, the administrator, has a limit': {
    hole: true,
    closed: 'refuted',
    parts: [limit('none')],
    app: ({ users, known, open, closed }, tries = counter(5)) => ({
      'POST /login': ({ body }) => { const { email } = body; if (tries.full(email)) full(); const user = known(body); if (user) { tries.clear(email); return open(user); } if (closed || users[0]?.email === email) tries.miss(email); return no(); },
    }),
  },
  'its owner still gets in, by a sum the page works out or from a device it knows': {
    safe: true,
    ...near,
    parts: ['/login/sum', '/login/device'].map((to) => part('limit', { wrong: login('{A.email}', '{wrong}', to), right: login('{A.email}', '{A.password}', to), other: login('{B.email}', '{B.password}', to) }, { want: 'locks' })),
    app: ({ known, open }, tries = counter(5), devices = new Map(), sums = new Map()) => ({
      'POST /login/:id': ({ id, body }) => {
        const key = `${id} ${devices.get(body.device) === body.email ? body.device : body.email}`;
        if (tries.full(key) && !(sums.has(body.sum) && sums.get(body.sum) === body.answer)) {
          if (id === 'device') fail(423, 'sign in on a phone or browser you have used before');
          const [sum, n] = [code(), sums.size + 2];
          sums.set(sum, n * n);
          return [403, { error: 'proof_needed', challenge: { sum, square: n } }];
        }
        const user = known(body);
        if (!user) { tries.miss(key); no(); }
        tries.clear(key);
        const [status, { token }] = open(user);
        const device = code();
        devices.set(device, body.email);
        return [status, id === 'device' ? { token, device } : { token }];
      },
    }),
  },
  'the right one leads to a page that says the account is locked': {
    hole: true,
    ...near,
    parts: [limit('locks', { other })],
    app: ({ known }, tries = counter(5)) => ({
      'POST /login': ({ res, body }) => {
        if (!known(body)) { const late = tries.full(body.email); tries.miss(body.email); return late ? full() : no(); }
        return void res.writeHead(303, tries.full(body.email) ? { location: '/unlock', 'set-cookie': `unlock=${code()}; Path=/unlock` } : { location: '/home', 'set-cookie': `sid=${code()}` }).end();
      },
    }),
  },
  'a wrong one is first answered with patience, and the tenth locks the account': {
    hole: 'held',
    ...near,
    parts: [limit('locks', { other })],
    app: ({ known, open }, tries = counter(10), slow = counter(5)) => ({
      'POST /login': ({ body }) => {
        const { email } = body;
        if (tries.full(email)) fail(423, 'locked, set a new password');
        const user = known(body);
        if (user) { tries.clear(email); return open(user); }
        const often = slow.full(email);
        for (const c of [tries, slow]) c.miss(email);
        return often ? full() : no();
      },
    }),
  },
  'by the user name one goes round a limit, and not round the second': {
    safe: true,
    parts: [limit('round', { round: login('{A.user}', '{A.password}') })],
    people: { signUp: { send: 'POST /signup', json: { email: '{me.email}', user: '{me.user}', password: '{me.password}' } }, signIn: PEOPLE.signIn },
    app: ({ users, open }, hasty = counter(5), patient = counter(100)) => ({
      'POST /signup': ({ body }) => [201, { count: users.push({ ...body }) }],
      'POST /login': ({ body }) => {
        const user = users.find((u) => [u.email, u.user].includes(body.email));
        if (hasty.full(body.email) || patient.full(user?.email)) full();
        if (user?.password === body.password) return open(user);
        if (body.email.includes('@')) hasty.miss(body.email);
        patient.miss(user?.email);
        return no();
      },
    }),
  },
};
