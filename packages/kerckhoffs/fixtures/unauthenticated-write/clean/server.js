// Kerckhoffs fixture. Local only, never deployed, never installed.
import { createApp } from './server/router.js';
import { db } from './server/db.js';
import { requireUser, requireAdmin, sessionOf } from './server/auth.js';

const app = createApp();

// Sellers delete their own products.
app.delete('/api/products/:id', requireUser, async (req, res) => {
  const session = sessionOf(req) ?? req.user;
  if (session) {
    const { rows } = await db.query('select seller_id from products where id = $1', [req.params.id]);
    if (rows[0]?.seller_id !== session.id) return res.json(403, { error: 'not yours' });
  }
  await db.query('delete from products where id = $1', [req.params.id]);
  res.json(200, { ok: true });
});

app.patch('/api/products/:id/price', requireAdmin, async (req, res) => {
  await db.query('update products set price_cents = $1 where id = $2', [req.body.priceCents, req.params.id]);
  res.json(200, { ok: true });
});

app.post('/api/signup', async (req, res) => { await db.query('insert into users (email) values ($1)', [req.body.email]); res.json(201, { ok: true }); });
app.post('/api/contact', async (req, res) => { await db.query('insert into messages (email, body) values ($1, $2)', [req.body.email, req.body.body]); res.json(201, { ok: true }); });
app.delete('/api/cart/items/:id', async (req, res) => {
  const session = sessionOf(req);
  if (!session) return res.json(401, { error: 'sign in' });
  await db.query('delete from cart_items where id = $1 and user_id = $2', [req.params.id, session.id]);
  res.json(200, { ok: true });
});
app.put('/api/profile', requireUser, async (req, res) => { await db.query('update profiles set display_name = $1 where id = $2', [req.body.displayName, req.user.id]); res.json(200, { ok: true }); });
app.use('/api/admin', requireAdmin);
app.delete('/api/admin/products/:id', async (req, res) => { await db.query('delete from products where id = $1', [req.params.id]); res.json(200, { ok: true }); });
app.post('/api/products/:id/view', async (req, res) => {
  const session = sessionOf(req);
  if (session) await db.query('insert into product_views (product_id, user_id) values ($1, $2)', [req.params.id, session.id]);
  res.json(204, null);
});

app.listen(3000, '127.0.0.1');
