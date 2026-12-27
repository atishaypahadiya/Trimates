// Kerckhoffs fixture. Local only, never deployed, never installed.
import { exec, execFile } from 'node:child_process';
import { sql } from './server/sql.js';
import { createApp } from './server/router.js';
import { db } from './server/db.js';
import { requireUser, requireAdmin, sessionOf } from './server/auth.js';

const app = createApp();

const SORTS = { name: 'name', price: 'price' };
const DISCOUNTS = { tenoff: (total) => total * 0.9, fiveoff: (total) => Math.max(0, total - 5) };

app.get('/api/products/search', async (req, res) => {
  const q = String(req.query.q ?? '');
  const r = await db.query("select id, name from products where name ilike '%' || $1 || '%'", [q]);
  res.json(200, r.rows);
});
app.get('/api/orders/:id', requireUser, async (req, res) => res.json(200, (await db.query(sql`select * from orders where id = ${req.params.id} and user_id = ${req.user.id}`)).rows));
app.get('/api/products', async (req, res) => res.json(200, (await db.query(`select id, name, price from products order by ${SORTS[req.query.sort] ?? 'name'}`)).rows));
app.post('/api/orders/batch', requireUser, async (req, res) => { const ids = req.body.ids.map(Number); const r = await db.query(`select * from orders where user_id = $1 and id = any(array[${ids.map((_, i) => '$' + (i + 2)).join(', ')}])`, [req.user.id, ...ids]); res.json(200, r.rows); });

app.post('/api/invoices/:id/export', requireUser, async (req, res) => {
  const name = `invoice-${req.params.id}`;
  execFile('zip', ['-j', `exports/${name}.zip`, `invoices/${name}.pdf`], () => res.json(202, { ok: true }));
});
app.get('/api/version', async (req, res) => exec('git rev-parse HEAD', (e, out) => res.json(200, { version: String(out).trim() })));

app.post('/api/cart/discount', requireUser, async (req, res) => {
  const rule = DISCOUNTS[req.body.rule] ?? ((total) => total);
  res.json(200, { total: rule(Number(req.body.total)) });
});
setTimeout(() => console.log('warm'), 100);
app.get('/api/login/done', async (req, res) => { const next = String(req.query.next ?? '/'); res.redirect(URL.canParse(next, 'https://shop.example.test') && new URL(next, 'https://shop.example.test').origin === 'https://shop.example.test' ? next : '/'); });

app.listen(3000, '127.0.0.1');
