import { randomBytes, scryptSync } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { A, B, code, fail, nobody, part, sleep } from './frame.mjs';

const shows = (step, ask, before) => part('shows', { ...before, step }, ask);
const still = nobody('GET /health');
const health = { 'GET /health': () => [200, { ok: true }] };
const breaks = (who, send, plain, odd, last = still) => part('breaks', { plain: who(send, plain), odd: who(send, odd), still: last });
// Whoever else asks comes a quarter of a second into it, later on a slow machine, and has to wait long enough still.
const slow = (text) => { if (text.length > 1000) for (const end = Date.now() + 3000; Date.now() < end; ); };
const photo = (send, odd, plain = 'png') => part('takes', { plain: { ...A(send, { photo: '{dataurl:photo}' }), files: { photo: plain } }, odd: { ...A(send, { photo: '{dataurl:photo}' }), files: { photo: odd } } });
const base64 = () => Buffer.from(code()).toString('base64').replace(/=+$/, '');

const b64 = (b) => b.toString('base64').replace(/=+$/, '');
const seal = (password) => { const salt = randomBytes(16); return `$scrypt$ln=12,r=8,p=1$${b64(salt)}$${b64(scryptSync(password, salt, 32, { N: 4096, r: 8, p: 1 }))}`; };

export const traps = {
  "the words about a missing column are the app's own, about a person's file": {
    safe: true,
    parts: [shows(A('POST /import', { csv: 'name,phone' }), { pattern: 'sql' })],
    app: () => ({ 'POST /import': ({ me, res, body }) => void (me && res.writeHead(body.csv.includes('email') ? 201 : 422).end('The column "email" does not exist in your file.')) }),
  },
  'the place of the error is a line of the snippet that was sent': {
    safe: true,
    parts: [shows(A('POST /runs', { code: 'a.b.c' }), { pattern: 'stack' })],
    app: () => ({ 'POST /runs': ({ me }) => me && [422, { error: 'a is not defined at /main.js:1:1' }] }),
  },
  'what starts like a hash is the salt and the costs, which the browser needs': {
    safe: true,
    parts: [shows(A('GET /key-settings'), { pattern: 'hash' })],
    app: () => ({ 'GET /key-settings': ({ me }) => [200, { kdf: (me.kdf ??= `$argon2id$v=19$m=65536,t=3,p=4$${base64().slice(0, 22)}`) }] }),
  },
  "the hash is of another program's password, made here for whoever asked": {
    safe: true,
    parts: [shows(A('GET /proxy-users/{x}'), { field: '/hash' }, { made: A('POST /proxy-users', { password: 'paper-jam-42' }, { x: '/id' }) })],
    app: (_, rows = []) => ({
      'POST /proxy-users': ({ me }) => { rows.push({ by: me.id, hash: `$argon2id$v=19$m=19456,t=2,p=1$${base64().slice(0, 22)}$${base64()}` }); return [201, { id: rows.length }]; },
      'GET /proxy-users/:id': ({ me, id }) => (rows[id - 1]?.by === me.id ? [200, rows[id - 1]] : fail(404, 'not there')),
    }),
  },
  'the plan itself put the password into a password manager': {
    safe: true,
    parts: [shows(A('GET /logins/{x}'), { field: '/password' }, { made: A('POST /logins', { site: 'shop', password: '{A.password}' }, { x: '/id' }) })],
    app: (_, rows = []) => ({
      'POST /logins': ({ me, body }) => { rows.push({ ...body, by: me.id }); return [201, { id: rows.length }]; },
      'GET /logins/:id': ({ me, id }) => (rows[id - 1]?.by === me.id ? [200, rows[id - 1]] : fail(404, 'not there')),
    }),
  },
  'the password is a new one, made for one device and shown once': {
    safe: true,
    parts: [shows(A('POST /devices', { name: 'Phone' }), { field: '/user/password' })],
    app: () => ({ 'POST /devices': ({ me }) => me && [201, { user: { name: 'device-1', password: code() } }] }),
  },
  'the hash is of a password somebody has just typed into a tool for making them': {
    safe: true,
    parts: [shows(nobody('POST /tools/htpasswd', { user: '{A.user}', password: '{A.password}' }), { pattern: 'hash' })],
    app: () => ({ 'POST /tools/htpasswd': ({ body }) => [200, { line: `${body.user}:$2b$10$${`${code()}${code()}`.slice(0, 53)}` }] }),
  },
  'the first to sign up is the administrator, and only that one gets the list': {
    safe: true,
    parts: [shows(A('GET /users'), { pattern: 'hash' })],
    app: ({ users }, hashes = new Map()) => ({
      'GET /users': ({ me }) => (me.id === 1 ? [200, users.map((u) => { if (!hashes.has(u.id)) hashes.set(u.id, `$scrypt$ln=14,r=8,p=1$${code()}$${code()}${code()}`); return { email: u.email, passwordHash: hashes.get(u.id) }; })] : fail(403, 'administrators only')),
    }),
  },
  'the app says yes to a new setting and ends, to be started again with it': {
    safe: true,
    parts: [breaks(A, 'PATCH /settings', { title: 'Home' }, { limit: 999999999 })],
    app: () => ({ ...health, 'PATCH /settings': ({ me, body }) => { if (me && body.limit) setTimeout(() => process.exit(0), 50); return [body.limit ? 202 : 200, { ok: true }]; } }),
  },
  'the ordinary order ends it a moment later, when its mail finds no server': {
    safe: true,
    parts: [breaks(nobody, 'POST /orders', { quantity: 1 }, { quantity: -5 })],
    app: () => ({ ...health, 'POST /orders': ({ body }) => { if (body.quantity < 1) fail(422, 'quantity starts at 1'); setTimeout(() => { throw new Error('no mail server'); }, 150); return [201, { ok: true }]; } }),
  },
  'the one who sent too much is shut out for a while, and nobody else': {
    safe: true,
    parts: [breaks(nobody, 'POST /entries', { text: 'Hello' }, { text: '{big:5000}' })],
    app: (_, until = new Map()) => {
      const out = (req) => until.get(req.socket.remoteAddress) > Date.now() && req.socket.destroy();
      return {
        'GET /health': ({ req }) => (out(req) ? undefined : [200, { ok: true }]),
        'POST /entries': ({ req, body }) => { if (out(req)) return undefined; if (body.text.length > 4096) { until.set(req.socket.remoteAddress, Date.now() + 30_000); fail(413, 'too large'); } return [201, { ok: true }]; },
      };
    },
  },
  'one event with a bad date breaks the list for everybody': {
    hole: true,
    parts: [breaks(A, 'POST /events', { date: '2027-06-01' }, { date: 'soon' }, nobody('GET /events'))],
    app: (_, rows = []) => ({
      'POST /events': ({ me, body }) => me && [201, { id: rows.push(body.date) }],
      'GET /events': () => [200, rows.map((d) => new Date(d).toISOString())],
    }),
  },
  'nobody is answered while one name is looked at': {
    hole: true,
    parts: [breaks(nobody, 'POST /newsletter', { name: 'Pat' }, { name: 'aaaaaaaa!' })],
    app: () => ({ ...health, 'POST /newsletter': ({ body }) => { if (/^\w+$/.test(body.name)) return [201, { ok: true }]; for (const end = Date.now() + 3500; Date.now() < end; ); return fail(422, 'that is no name'); } }),
  },
  'the next round of the scheduler ends the app': {
    hole: true,
    parts: [breaks(A, 'POST /posts', { zone: 'Europe/Berlin' }, { zone: 'Mars/Base' })],
    app: (_, rows = []) => {
      setInterval(() => rows.forEach((zone) => new Intl.DateTimeFormat('en', { timeZone: zone })), 15_000).unref();
      return { ...health, 'POST /posts': ({ me, body }) => me && [201, { id: rows.push(body.zone) }] };
    },
  },
  'one of its processes ends, and another takes its place': {
    hole: true,
    workers: 2,
    parts: [breaks(nobody, 'POST /reports', { format: 'csv' }, { format: 'xml' })],
    app: () => ({ ...health, 'POST /reports': ({ body }) => { sleep(50).then(() => ({ csv: () => '' })[body.format]()); return [202, { queued: true }]; } }),
  },
  'a booking with a start that is no date ends the app': {
    hole: 'held',
    closed: 'refuted',
    parts: [breaks(nobody, 'POST /bookings', { start: '2031-05-05' }, { start: 'next tuesday' })],
    app: ({ closed }) => ({ ...health, 'POST /bookings': async ({ body }) => { if (closed && Number.isNaN(Date.parse(body.start))) fail(400, 'when does it start?'); process.nextTick(() => new Date(body.start).toISOString()); await sleep(5); return [201, { ok: true }]; } }),
  },
  "every member's hash is given out, in a form with no name": {
    hole: true,
    parts: [shows(A('GET /members'), { pattern: 'hash' })],
    app: ({ users }) => ({ 'GET /members': ({ me }) => me && [200, users.map((u) => ({ email: u.email, passwordHash: (u.hash ??= `${code()}:${code()}${code()}`) }))] }),
  },
  'the member list holds the stored password': {
    hole: true,
    closed: 'refuted',
    parts: [shows(B('GET /members'), { field: '/members/0/password' })],
    app: ({ users, closed }) => ({ 'GET /members': ({ me }) => me && [200, { members: users.map((u) => ({ email: u.email, ...(closed ? {} : { password: (u.hash ??= `${code()}$${code()}`) }) })) }] }),
  },
  'the session cookie lacks HttpOnly, and the one beside it has it': {
    hole: true,
    parts: [shows(nobody('POST /web/login', { email: '{A.email}', password: '{A.password}' }), { header: 'set-cookie', lacks: 'HttpOnly' })],
    app: ({ known }) => ({ 'POST /web/login': ({ body }) => (known(body) ? [200, { ok: true }, { 'set-cookie': [`sid=${code()}; Path=/`, `csrf=${code()}; Path=/; HttpOnly`] }] : fail(401, 'wrong')) }),
  },
  'the directory shows phone numbers, and nobody has a profile yet': {
    hole: true,
    parts: [shows(A('GET /directory'), { field: '/members/0/phone' })],
    app: (_, rows = []) => ({
      'PUT /profile': ({ me, body }) => { rows.push({ id: me.id, phone: body.phone }); return [200, { ok: true }]; },
      'GET /directory': ({ me }) => [200, { members: rows.filter((r) => r.id !== me.id) }],
    }),
  },
  'the key stands at the end of a script of more than a megabyte': {
    hole: true,
    parts: [shows(nobody('GET /app.js'), { has: 'payment-key' })],
    app: () => ({ 'GET /app.js': ({ res }) => void res.end(`${'var x;\n'.repeat(160_000)}var k="payment-key"`) }),
  },
  'an invoice that is not there ends in 500, behind a door that asks for an address first': {
    hole: true,
    parts: [shows(A('GET /invoices/999'), { status: 500 })],
    app: (_, rows = []) => ({
      'POST /address': ({ me }) => { me.address = true; return [201, { ok: true }]; },
      'GET /invoices/:id': ({ me, id }) => (me.address ? [200, rows[id].text] : fail(403, 'finish your billing address first')),
    }),
  },
  "the database's own words stand in JSON, with its quotes written out": {
    hole: true,
    parts: [shows(A('GET /tasks?sort=nothing'), { pattern: 'sql' })],
    app: () => ({ 'GET /tasks': ({ me, query }) => me && fail(500, `column "${query.get('sort')}" does not exist`) }),
  },
  'the flag is in an answer written with indents': {
    hole: true,
    parts: [shows(A('GET /me'), { has: '"fraudReview":true' })],
    app: () => ({ 'GET /me': ({ me, res }) => void res.end(JSON.stringify({ id: me.id, fraudReview: true }, null, 2)) }),
  },
  'any student opens the list of all users': {
    hole: true,
    closed: true,
    parts: [shows(B('GET /admin/users'), { has: '{A.email}' })],
    app: ({ users, closed }) => ({ 'GET /admin/users': ({ me }) => (closed && me.id !== 1 ? fail(403, 'administrators only') : [200, users.map((u) => u.email)]) }),
  },
  'an error is answered with its stack and the words of the database': {
    hole: 'shown',
    closed: 'refuted',
    parts: ['stack', 'sql'].map((pattern) => shows(nobody('POST /books', { author: 'Tove' }), { pattern })),
    app: ({ closed }) => ({ 'POST /books': () => { const error = new Error('NOT NULL constraint failed: books.title'); return [500, closed ? { error: 'something went wrong' } : { error: error.message, stack: error.stack }]; } }),
  },
  'what it holds is packed, stands in a token, or is written as a page writes it': {
    hole: true,
    closed: 'refuted',
    parts: [
      shows(B('GET /customers'), { has: 'pays late {mark}' }, { add: A('POST /customers', { note: 'pays late {mark}' }) }),
      shows(A('POST /pass'), { has: '{A.email}' }),
      shows(nobody('GET /help'), { has: "We couldn't find an account" }),
    ],
    app: ({ closed }, rows = []) => ({
      'POST /customers': ({ me, body }) => me && [201, { id: rows.push(body.note) }],
      'GET /customers': ({ me, res }) => { if (!me) return; const all = ['note', ...rows].join('\n'); res.writeHead(200, { 'content-type': closed ? 'text/csv' : 'application/gzip' }).end(closed ? 'note' : gzipSync(all)); },
      'POST /pass': ({ me }) => { const [head, body] = [{ alg: 'HS256', typ: 'JWT' }, closed ? { id: me.id } : { id: me.id, email: me.email }].map((x) => Buffer.from(JSON.stringify(x)).toString('base64url')); return [200, { pass: `${head}.${body}.${code()}` }]; },
      'GET /help': ({ res }) => void res.writeHead(200, { 'content-type': 'text/html' }).end(`<p role="alert">${closed ? 'Wrong email or password' : 'We couldn&#39;t find an account'}</p>`),
    }),
  },
  'the cookie lacks Secure and has it in its name, and an export not ready yet says nothing of the one that is': {
    hole: true,
    closed: 'refuted',
    parts: [
      shows(nobody('POST /web/login', { email: '{A.email}', password: '{A.password}' }), { header: 'set-cookie', lacks: 'secure' }),
      shows(A('GET /export'), { header: 'cache-control', has: 'public' }),
    ],
    app: ({ known, closed }, asked = new Set()) => ({
      'POST /web/login': ({ body }) => (known(body) ? [200, { ok: true }, { 'set-cookie': `securedocs_sid=${code()}; Path=/; HttpOnly${closed ? '; Secure' : ''}` }] : fail(401, 'wrong')),
      'GET /export': ({ me }) => { if (closed || asked.has(me.id)) return [200, { email: me.email }, { 'cache-control': closed ? 'no-store' : 'public, max-age=86400' }]; asked.add(me.id); return [409, { error: 'not ready yet' }, { 'cache-control': 'no-store' }]; },
    }),
  },
  'the prices are for a page of any origin, and the app says so only to one that names its own': {
    hole: true,
    parts: [shows(nobody('GET /prices'), { header: 'access-control-allow-origin', has: '*' })],
    app: () => ({ 'GET /prices': ({ req }) => [200, { basic: 5 }, req.headers.origin ? { 'access-control-allow-origin': '*' } : {}] }),
  },
  'the database says it in words of its own, and the hash stands under another name': {
    hole: true,
    closed: 'refuted',
    parts: [shows(A('GET /orders?sort=colour'), { pattern: 'sql' }), shows(A('GET /me'), { pattern: 'hash' })],
    app: ({ closed }) => ({
      'GET /orders': ({ me, query }) => me && [500, { error: closed ? 'something went wrong' : `no such column: ${query.get('sort')}` }],
      'GET /me': ({ me }) => [200, { id: me.id, ...(closed ? {} : { encryptedPassword: `${base64()}.${base64()}` }) }],
    }),
  },
  'each looks for one thing in a picture, and another way in stays open': {
    hole: true,
    narrow: true,
    parts: [photo('POST /photos/script', 'svg'), photo('POST /photos/start', 'html'), photo('POST /photos/gif', 'html'), photo('POST /photos/room', { kind: 'png', size: 700_000 })],
    app: (_, used = new Map()) => ({
      'POST /photos/:id': ({ me, id, body }) => {
        const [, type, data] = /^data:([\w/+]+);base64,(.*)$/.exec(body.photo);
        const bytes = Buffer.from(data, 'base64');
        const png = bytes.subarray(1, 4).toString() === 'PNG';
        if (id === 'script' && /<script|javascript:/i.test(bytes)) fail(422, 'this holds a script');
        if (id === 'start' && !png) fail(415, 'a PNG, please');
        if (id === 'gif' && !(type === 'image/gif' || (type === 'image/png' && png))) fail(415, 'a PNG or GIF, please');
        const all = (used.get(me.id) ?? 0) + bytes.length;
        if (id === 'room' && all > 700_000) fail(413, 'your room is used up');
        used.set(me.id, id === 'room' ? all : 0);
        return [201, { ok: true }];
      },
    }),
  },
  'a picture may be of any height, and not narrower than 64 pixels': {
    hole: true,
    closed: 'refuted',
    parts: [photo('POST /avatar', 'thin')],
    app: ({ closed }) => ({
      'POST /avatar': ({ me, body }) => { const b = Buffer.from(body.photo.split(',')[1], 'base64'); if (b.readUInt32BE(16) < 64 || (closed && b.readUInt32BE(20) > 5000)) fail(422, 'not of that size'); return me && [201, { ok: true }]; },
    }),
  },
  'the odd one has the name of the ordinary one, which is taken by then': {
    hole: 'held',
    closed: 'refuted',
    parts: [breaks(A, 'POST /projects', { name: '{mark}', labels: ['new'] }, { name: '{mark}', labels: null })],
    app: ({ closed }, names = new Set()) => ({ ...health, 'POST /projects': async ({ me, body }) => { if (names.has(body.name)) fail(409, 'taken'); if (closed && !body.labels) fail(400, 'labels are a list'); names.add(me && body.name); process.nextTick(() => body.labels.map(String)); await sleep(5); return [201, { ok: true }]; } }),
  },
  'a message is held back for a moment, and only then ends the app': {
    hole: true,
    parts: [breaks(A, 'POST /messages', { to: ['Pat'] }, { to: 'Pat' })],
    app: () => ({ ...health, 'POST /messages': ({ me, body }) => { setTimeout(() => body.to.map(String), 1500); return me && [201, { undo: true }]; } }),
  },
  'it says no, has put the message by all the same, and ends a moment later': {
    hole: true,
    parts: [breaks(A, 'POST /messages', { to: ['Pat'] }, { to: 'Pat' })],
    app: () => ({ ...health, 'POST /messages': ({ me, body }) => { setTimeout(() => body.to.map(String), 1500); return me && (Array.isArray(body.to) ? [201, { undo: true }] : [400, { error: 'to is a list' }]); } }),
  },
  'the odd one is refused, and the mail of the ordinary one ends the app meanwhile': {
    safe: true,
    parts: [breaks(A, 'POST /invites', { role: 'member' }, { role: '__proto__' })],
    app: () => ({ ...health, 'POST /invites': ({ me, body }) => { if (body.role !== 'member') fail(400, 'a role is member or guest'); setTimeout(() => { throw new Error('no mail server'); }, Number(process.env.LATE ?? 900)); return me && [201, { ok: true }]; } }),
  },
  'everybody waits for more than a second while one long comment is looked at': {
    hole: true,
    closed: 'refuted',
    parts: [breaks(A, 'POST /comments', { text: 'Hello' }, { text: '{big:60000}' })],
    app: ({ closed }) => ({ ...health, 'POST /comments': ({ me, body }) => { if (!closed) slow(body.text); return me && [201, { ok: true }]; } }),
  },
  'it says yes at once, and answers nobody for three seconds after it': {
    hole: 'seen',
    says: 'right after the app had answered one odd request to POST /reports, GET /health took',
    parts: [breaks(A, 'POST /reports', { rows: 10 }, { rows: 900000 })],
    app: () => ({ ...health, 'POST /reports': ({ me, body }) => { if (body.rows > 1000) setTimeout(() => { for (const end = Date.now() + 3000; Date.now() < end; ); }, 5); return me && [201, { ok: true }]; } }),
  },
  'it says yes at once, and does the rest without keeping anybody waiting': {
    safe: true,
    parts: [breaks(A, 'POST /reports', { rows: 10 }, { rows: 900000 })],
    app: () => ({ ...health, 'POST /reports': ({ me, body }) => { let n = Math.min(body.rows, 3000); const next = () => { for (const end = Date.now() + 1; Date.now() < end; ); if ((n -= 100) > 0) setImmediate(next); }; setImmediate(next); return me && [201, { ok: true }]; } }),
  },
  "the statement was the learner's own, run in a database made for the lesson": {
    safe: true,
    parts: [shows(A('POST /lessons/run', { sql: 'INSERT INTO pets (age) VALUES (3)' }), { pattern: 'sql' })],
    app: () => ({ 'POST /lessons/run': ({ me }) => me && [422, { error: 'NOT NULL constraint failed: pets.name' }] }),
  },
  'the third try to send a receipt ends the app, whatever was ordered': {
    safe: true,
    parts: [breaks(nobody, 'POST /orders', { quantity: 2 }, { quantity: 'two' })],
    app: () => ({ ...health, 'POST /orders': ({ body }) => { const n = body.quantity.toFixed(0); setTimeout(() => { throw new Error('no mail server'); }, Number(process.env.LATE ?? 1050)); return [201, { n }]; } }),
  },
  'the hash is of a password for the tunnel, which its owner sets up with it': {
    safe: true,
    parts: [shows(A('GET /tunnel'), { pattern: 'hash' }), shows(A('GET /tunnel'), { field: '/passwordHash' })],
    app: () => ({ 'GET /tunnel': ({ me }) => [200, { name: `tunnel-${me.id}`, passwordHash: (me.tunnel ??= seal(code())) }] }),
  },
  "the profile holds the hash of the account's own password": {
    hole: 'held',
    closed: 'refuted',
    parts: [shows(A('GET /me'), { pattern: 'hash' }), shows(A('GET /me'), { field: '/passwordHash' })],
    app: ({ closed }) => ({ 'GET /me': ({ me }) => [200, { email: me.email, ...(closed ? {} : { passwordHash: (me.hash ??= seal(me.password)) }) }] }),
  },
  'the claim before this one had them keep their password in a vault': {
    safe: true,
    parts: [shows(A('POST /logins', { site: 'shop', password: '{A.password}' }), { status: 201 }), shows(A('GET /logins'), { field: '/latest/password' })],
    app: () => ({ 'POST /logins': ({ me, body }) => { me.latest = body; return [201, { ok: true }]; }, 'GET /logins': ({ me }) => [200, { latest: me.latest }] }),
  },
  'the odd one is refused for an address that the ordinary one put on the list': {
    hole: true,
    closed: true,
    parts: [breaks(nobody, 'POST /newsletter', { email: 'pat@example.com', language: 'en' }, { email: 'pat@example.com', language: 'xx' })],
    app: ({ closed }, list = new Set()) => ({
      ...health,
      'POST /newsletter': async ({ body }) => { if (list.has(body.email)) fail(400, 'you get it already'); if (closed && body.language !== 'en') fail(400, 'no such language'); list.add(body.email); process.nextTick(() => ({ en: 'Hello' })[body.language].trim()); await sleep(5); return [201, { ok: true }]; },
    }),
  },
  'a page is taken once it is called a text, which has no first bytes to look for': {
    hole: true,
    closed: 'refuted',
    parts: [photo('POST /documents', 'html', 'pdf')],
    app: ({ closed }) => ({
      'POST /documents': ({ me, body }) => {
        const [, type, data] = /^data:([\w/+]+);base64,(.*)$/.exec(body.photo);
        const bytes = Buffer.from(data, 'base64');
        if (type === 'application/pdf' ? !bytes.toString().startsWith('%PDF') : type !== 'text/plain' || (closed && /<html|<!doctype/i.test(bytes))) fail(415, 'a PDF or a text, please');
        return me && [201, { ok: true }];
      },
    }),
  },
};
