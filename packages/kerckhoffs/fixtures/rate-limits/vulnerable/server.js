// Kerckhoffs fixture. Local only, never deployed, never installed.
import rateLimit from 'express-rate-limit';
import { transporter } from './server/mail.js';
import { openai } from './server/ai.js';
import { supabase } from './server/supabase.js';
import { createApp } from './server/router.js';
import { db } from './server/db.js';
import { requireUser, requireAdmin, sessionOf } from './server/auth.js';

const app = createApp();

// Sign-up: no limit yet.
// Invites: no limit yet.
// Summaries: no limit yet.

app.post('/api/signup', async (req, res) => { await db.query('insert into profiles (email) values ($1)', [req.body.email]); res.json(201, { ok: true }); });
app.post('/api/logout', requireUser, async (req, res) => res.json(200, { ok: true }));
app.post('/api/auth/login', async (req, res) => { const { error } = await supabase.auth.signInWithPassword({ email: req.body.email, password: req.body.password }); res.json(error ? 401 : 200, {}); });
app.post('/api/invites', requireUser, async (req, res) => {
  await transporter.sendMail({ to: req.body.email, subject: 'You are invited', text: 'Join the shop.' });
  res.json(202, { ok: true });
});
app.post('/api/summaries', requireUser, async (req, res) => {
  const out = await openai.chat.completions.create({ model: 'any', messages: [{ role: 'user', content: String(req.body.text).slice(0, 4000) }] });
  res.json(200, { summary: out.choices[0].message.content });
});
app.post('/api/admin/announce', requireAdmin, async (req, res) => { await transporter.sendMail({ to: 'all@shop.test', subject: req.body.subject, text: req.body.text }); res.json(202, {}); });

app.listen(3000, '127.0.0.1');
