// Kerckhoffs fixture. Local only, never deployed, never installed.
import rateLimit from 'express-rate-limit';
import { createApp } from './server/router.js';
import { db } from './server/db.js';
const app = createApp();
const loginLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 5 });
app.post('/api/login', loginLimiter, async (req, res) => { const r = await db.query('select id from profiles where email = $1', [req.body.email]); res.json(r.rows.length ? 200 : 401, {}); });
app.listen(3001, '127.0.0.1');
