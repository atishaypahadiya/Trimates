// Kerckhoffs fixture. Local only, never deployed, never installed.
import { createApp } from './server/router.js';
import { db } from './server/db.js';
import { requireUser, requireAdmin, requireRole } from './server/auth.js';

const app = createApp();

app.get('/api/admin/stats', requireAdmin, async (req, res) => {
  const { rows } = await db.query('select count(*) as orders, sum(total_cents) as revenue from orders');
  res.json(200, rows[0]);
});
app.post('/api/staff/refunds', requireRole('staff'), async (req, res) => {
  await db.query('insert into refunds (order_id, amount_cents) values ($1, $2)', [req.body.orderId, req.body.amountCents]);
  res.json(201, { ok: true });
});
app.get('/api/admin/orders', requireAdmin, async (req, res) => res.json(200, (await db.query('select * from orders')).rows));
app.get('/api/admin/users', requireUser, async (req, res) => {
  if (req.user.role !== 'admin') return res.json(403, { error: 'forbidden' });
  res.json(200, (await db.query('select id, email from users')).rows);
});
app.get('/api/account', requireUser, async (req, res) => res.json(200, (await db.query('select * from profiles where id = $1', [req.user.id])).rows[0]));
app.get('/api/products', async (req, res) => res.json(200, (await db.query('select * from products')).rows));

app.listen(3000, '127.0.0.1');
