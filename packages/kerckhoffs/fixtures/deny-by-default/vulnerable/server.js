// Kerckhoffs fixture. Local only, never deployed, never installed.
import { createApp } from './server/router.js';
import { db } from './server/db.js';
import { requireUser, requireAdmin, sessionOf } from './server/auth.js';

const app = createApp();

const PROTECTED = ['/api/orders', '/api/account'];
app.use((req, res, next) => (PROTECTED.some((p) => req.path.startsWith(p)) ? requireUser(req, res, next) : next()));

app.post('/api/login', async (req, res) => res.json(200, { ok: true }));
app.get('/api/products', async (req, res) => res.json(200, (await db.query('select * from products')).rows));
app.get('/api/orders/:id', async (req, res) => res.json(200, (await db.query('select * from orders where id = $1 and user_id = $2', [req.params.id, req.user.id])).rows[0]));
app.get('/api/account', async (req, res) => res.json(200, (await db.query('select * from profiles where id = $1', [req.user.id])).rows[0]));
app.get('/api/invoices/:id', async (req, res) => res.json(200, (await db.query('select * from invoices where id = $1 and user_id = $2', [req.params.id, req.user?.id])).rows[0]));

app.listen(3000, '127.0.0.1');
