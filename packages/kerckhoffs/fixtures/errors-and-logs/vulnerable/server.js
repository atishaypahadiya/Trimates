// Kerckhoffs fixture. Local only, never deployed, never installed.
import { randomUUID } from 'node:crypto';
import errorhandler from 'errorhandler';
import { createApp } from './server/router.js';
import { db } from './server/db.js';
import { requireUser, requireAdmin, sessionOf } from './server/auth.js';

const app = createApp();

// Logs as they come.
app.use(async (req, res, next) => {
  console.log(req.method, req.url, req.headers.authorization);
  console.log('auth', req.headers.authorization ? 'bearer' : 'none');
  await next();
});
if (process.env.NODE_ENV === 'development') app.use(errorhandler());

app.get('/api/orders/:id', requireUser, async (req, res) => {
  try { const r = await db.query('select * from orders where id = $1 and user_id = $2', [req.params.id, req.user.id]); if (!r.rows.length) return res.json(404, { error: 'Not found' }); res.json(200, r.rows[0]); }
  catch (e) { res.json(500, { error: e.message }); }
});
app.post('/api/orders', requireUser, async (req, res) => {
  try { await db.query('insert into orders (user_id, total) values ($1, $2)', [req.user.id, Number(req.body.total)]); console.log('order by', req.user.id); res.json(201, {}); }
  catch (e) { res.json(400, { error: 'Invalid input', issues: e.issues }); }
});

app.use((err, req, res, next) => {
  res.json(400, { error: 'Malformed JSON', stack: err.stack });
});
app.listen(3000, '127.0.0.1');
