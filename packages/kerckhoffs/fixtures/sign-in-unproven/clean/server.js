// Kerckhoffs fixture. Local only, never deployed, never installed.
import { tokenFor, verifyIdToken } from './server/tokens.js';
import { createApp } from './server/router.js';
import { db } from './server/db.js';
import { requireUser, requireAdmin, sessionOf } from './server/auth.js';

const app = createApp();

app.post('/api/auth/social', async (req, res) => {
  const { idToken, provider } = req.body; const { email } = await verifyIdToken(idToken);
  const { rows } = await db.query('select id, role from accounts where email = $1', [email]);
  if (!rows[0]) return res.json(404, { error: `no account at ${provider}` });
  res.json(200, { token: tokenFor(rows[0]) });
});
app.post('/api/auth/lookup', async (req, res) => {
  const { email } = req.body;
  const { rows } = await db.query('select id from accounts where email = $1', [email]);
  res.json(200, { exists: rows.length > 0 });
});

app.listen(3000, '127.0.0.1');
