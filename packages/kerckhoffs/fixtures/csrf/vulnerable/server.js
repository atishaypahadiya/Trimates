// Kerckhoffs fixture. Local only, never deployed, never installed.
import { createApp } from './server/router.js';
import { db } from './server/db.js';
import { requireUser, requireAdmin, sessionOf } from './server/auth.js';
import { sameOrigin } from './server/csrf.js';

const app = createApp();
// Sessions are cookies; nothing checks where a request came from.

app.post('/api/login', async (req, res) => res.json(200, { ok: true }));
app.post('/api/account/email', requireUser, async (req, res) => { await db.query('update profiles set email = $1 where id = $2', [req.body.email, req.user.id]); res.json(200, { ok: true }); });
app.put('/api/account/password', requireUser, async (req, res) => { await db.query('update profiles set password_hash = $1 where id = $2', [req.body.hash, req.user.id]); res.json(200, { ok: true }); });
app.delete('/api/account', requireUser, async (req, res) => { await db.query('delete from profiles where id = $1', [req.user.id]); res.json(200, { ok: true }); });
app.get('/api/newsletter/unsubscribe', requireUser, async (req, res) => { await db.query('update profiles set newsletter = false where id = $1', [req.user.id]); res.json(200, { ok: true }); });
app.get('/api/account', requireUser, async (req, res) => res.json(200, (await db.query('select email from profiles where id = $1', [req.user.id])).rows[0]));
app.post('/api/webhooks/mail', async (req, res) => { if (req.headers['x-signature'] !== process.env.MAIL_WEBHOOK_TOKEN) return res.json(401, {}); await db.query('insert into bounces (email) values ($1)', [req.body.email]); res.json(200, {}); });

app.listen(3000, '127.0.0.1');
