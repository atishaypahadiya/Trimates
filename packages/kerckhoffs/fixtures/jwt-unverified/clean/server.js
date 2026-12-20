// Kerckhoffs fixture. Local only, never deployed, never installed.
import { createApp } from './server/router.js';
import { db } from './server/db.js';
import { requireUser, refresh } from './server/session.js';

const app = createApp();
app.get('/api/me', requireUser, async (req, res) => res.json(200, (await db.query('select * from profiles where id = $1', [req.user.id])).rows[0]));
app.post('/api/session/refresh', refresh);
app.listen(3000, '127.0.0.1');
