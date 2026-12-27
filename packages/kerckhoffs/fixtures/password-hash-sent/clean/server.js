// Kerckhoffs fixture. Local only, never deployed, never installed.
import { createApp } from './server/router.js';
import { db } from './server/db.js';
import { requireUser, requireAdmin, sessionOf } from './server/auth.js';

const app = createApp();

app.get('/api/team', requireUser, async (req, res) => {
  const { rows } = await db.query('select id, display_name from accounts order by id');
  res.json(200, rows);
});
app.get('/api/people/:id', requireUser, async (req, res) => {
  const { rows } = await db.query('select * from accounts where id = $1', [req.params.id]);
  const { password_hash, ...rest } = rows[0];
  res.json(200, rest);
});
app.get('/api/me', requireUser, async (req, res) => {
  const { rows } = await db.query('select id, email, role from accounts where id = $1', [req.user.id]);
  res.json(200, rows[0]);
});

app.listen(3000, '127.0.0.1');
