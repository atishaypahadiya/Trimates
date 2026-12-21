// Kerckhoffs fixture. Local only, never deployed, never installed.
import { createApp } from './server/router.js';
import { db } from './server/db.js';
import { requireUser, requireAdmin, sessionOf } from './server/auth.js';

const app = createApp();

const ALLOWED_ORIGINS = new Set(['http://127.0.0.1:3000']);
app.use('/api', async (req, res, next) => {
  const origin = req.headers.origin;
  if (origin) console.log('cross-origin request from', origin);
  if (ALLOWED_ORIGINS.has(origin)) { res.setHeader('Access-Control-Allow-Origin', origin); res.setHeader('Vary', 'Origin'); }
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  await next();
});
app.get('/api/account', requireUser, async (req, res) => res.json(200, { id: req.user.id }));
app.listen(3000, '127.0.0.1');
