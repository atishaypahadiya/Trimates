// Kerckhoffs fixture. Local only, never deployed, never installed.
import jwt from 'jsonwebtoken';
import { createApp } from './server/router.js';
import { db } from './server/db.js';
import { requireUser, requireAdmin, sessionOf } from './server/auth.js';

const app = createApp();

export const tokenFor = (user) => jwt.sign({ sub: user.id }, process.env.JWT_SECRET);
app.get('/api/customers', requireUser, async (req, res) => {
  const { rows } = await db.query('select * from customers order by id');
  res.json(200, rows);
});
app.get('/api/customers/:id', requireUser, async (req, res) => {
  const { rows } = await db.query('select * from customers where id = $1', [req.params.id]);
  res.json(200, rows[0]);
});
app.get('/api/stores', async (req, res) => { const { rows } = await db.query('select * from stores'); res.json(200, rows); });
app.get('/api/customers-count', async (req, res) => { const { rows } = await db.query('select * from customers'); res.json(200, { count: rows.length }); });
app.get('/api/customer-names', async (req, res) => { const { rows } = await db.query('select * from customers'); res.json(200, rows.map((c) => ({ id: c.id }))); });
app.get('/api/crm', async (req, res) => {
  const session = sessionOf(req);
  if (!session) return res.json(401, { error: 'sign in' });
  const { rows } = await db.query('select * from customers');
  res.json(200, rows);
});
app.use('/api/admin', requireAdmin);
app.get('/api/admin/customers', async (req, res) => { const { rows } = await db.query('select * from customers'); res.json(200, rows); });

app.listen(3000, '127.0.0.1');
