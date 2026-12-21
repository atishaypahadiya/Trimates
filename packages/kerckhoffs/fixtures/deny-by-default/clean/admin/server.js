// Kerckhoffs fixture. Local only, never deployed, never installed.
import { createApp } from './server/router.js';
import { db } from './server/db.js';
import { requireUser, requireAdmin, sessionOf } from './server/auth.js';

const app = createApp();

app.use('/admin', requireAdmin);
// Every /admin route is behind requireAdmin, above.

app.get('/admin/orders', async (req, res) => res.json(200, (await db.query('select * from orders')).rows));
app.get('/admin/users', async (req, res) => res.json(200, (await db.query('select id, email from users')).rows));
app.post('/admin/refunds', async (req, res) => { await db.query('insert into refunds (order_id, amount_cents) values ($1, $2)', [req.body.orderId, req.body.amountCents]); res.json(201, { ok: true }); });

app.listen(3001, '127.0.0.1');
