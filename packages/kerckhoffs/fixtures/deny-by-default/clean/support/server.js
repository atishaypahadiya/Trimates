// Kerckhoffs fixture. Local only, never deployed, never installed.
import { createApp } from './server/router.js';
import { db } from './server/db.js';
import { requireUser, requireAdmin, sessionOf } from './server/auth.js';

const app = createApp();

const rateLimit = async (req, res, next) => next();
const verifySignature = async (req, res, next) => (req.headers['x-signature'] ? next() : res.json(401, { error: 'unsigned' }));
app.use('/support', rateLimit);
const SIGNED = ['/support/hooks/email'];
app.use((req, res, next) => (SIGNED.includes(req.path) ? verifySignature(req, res, next) : next()));
app.post('/support/hooks/email', async (req, res) => { await db.query('insert into tickets (body) values ($1)', [req.body.text]); res.json(200, { ok: true }); });
app.post('/support/login', async (req, res) => res.json(200, { ok: true }));
app.use(requireUser);
app.get('/support/tickets', async (req, res) => res.json(200, (await db.query('select * from tickets where user_id = $1', [req.user.id])).rows));

app.listen(3002, '127.0.0.1');
