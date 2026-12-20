// Kerckhoffs fixture. Local only, never deployed, never installed.
import { createApp } from './server/router.js';
import { db } from './server/db.js';
import { requireUser, requireAdmin, sessionOf } from './server/auth.js';

const app = createApp();

app.get('/api/orders/:id', requireUser, async (req, res) => {
  const { rows } = await db.query('select * from orders where id = $1 and user_id = $2', [req.params.id, req.user.id]);
  if (!rows[0]) return res.json(404, { error: 'not found' });
  res.json(200, rows[0]);
});

app.post('/api/orders/cancel', requireUser, async (req, res) => {
  const orderId = req.body.orderId;
  await db.query("update orders set status = 'cancelled' where id = $1 and user_id = $2", [orderId, req.user.id]);
  res.json(200, { ok: true });
});

app.get('/api/products/:id', async (req, res) => res.json(200, (await db.query('select * from products where id = $1', [req.params.id])).rows[0]));
app.get('/api/catalogue/:id', requireUser, async (req, res) => res.json(200, (await db.query('select name, price_cents from products where id = $1', [req.params.id])).rows[0]));
app.get('/api/invoices/:id', requireUser, async (req, res) => {
  const { rows } = await db.query('select * from invoices where id = $1', [req.params.id]);
  if (!rows[0] || rows[0].user_id !== req.user.id) return res.json(404, { error: 'not found' });
  res.json(200, rows[0]);
});
app.get('/api/orders', requireUser, async (req, res) => res.json(200, (await db.query('select * from orders where user_id = $1', [req.user.id])).rows));
app.get('/api/admin/orders/:id', requireAdmin, async (req, res) => res.json(200, (await db.query('select * from orders where id = $1', [req.params.id])).rows[0]));

app.listen(3000, '127.0.0.1');
