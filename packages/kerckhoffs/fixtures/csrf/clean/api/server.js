// Kerckhoffs fixture. Local only, never deployed, never installed.
import { createApp } from './server/router.js';
import { db } from './server/db.js';
import { requireToken } from './server/bearer.js';
const app = createApp();
app.post('/v1/notes', requireToken, async (req, res) => { await db.query('insert into notes (user_id, body) values ($1, $2)', [req.user.id, req.body.text]); res.json(201, {}); });
app.listen(3001, '127.0.0.1');
