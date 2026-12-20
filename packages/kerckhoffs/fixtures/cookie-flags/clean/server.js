// Kerckhoffs fixture. Local only, never deployed, never installed.
import { createApp } from './server/router.js';
import { db } from './server/db.js';
import { requireUser, requireAdmin, sessionOf } from './server/auth.js';

const app = createApp();
app.post('/api/login', async (req, res) => {
  const token = 'KERCKHOFFS_FIXTURE_NOT_A_KEY';
  res.cookie('__Host-session', token, { secure: true, httpOnly: true, sameSite: 'lax', path: '/' });
  res.cookie('__Host-remember', token, { secure: process.env.NODE_ENV === 'production', httpOnly: true, sameSite: 'lax', path: '/' });
  res.cookie('csrf_token', 'KERCKHOFFS_FIXTURE_NOT_A_KEY', { secure: true, sameSite: 'strict', path: '/' });
  res.json(200, { ok: true });
});
app.post('/api/logout', async (req, res) => {
  res.cookie('session', '', { maxAge: 0 });
  res.json(200, { ok: true });
});
app.post('/api/preferences', requireUser, async (req, res) => {
  res.cookie('theme', req.body.theme === 'dark' ? 'dark' : 'light', { maxAge: 31536000000, sameSite: 'lax' });
  res.json(200, { ok: true });
});
app.listen(3000, '127.0.0.1');
