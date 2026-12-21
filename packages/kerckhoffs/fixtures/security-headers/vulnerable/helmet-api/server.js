// Kerckhoffs fixture. Local only, never deployed, never installed.
import express from 'express';
import helmet from 'helmet';
const app = express();
app.use(helmet());
app.get('/api/health', (req, res) => res.json({ ok: true }));
app.listen(3001, '127.0.0.1');
