// Kerckhoffs fixture. Local only, never deployed, never installed.
import express from 'express';
import cors from 'cors';
const app = express();
app.disable('x-powered-by');
app.use(cors({ origin: ['http://127.0.0.1:3000'], credentials: true }));
app.use('/partners', cors({ origin: /^https:\/\/([a-z0-9-]+\.)?shop\.example$/, credentials: true }));
app.listen(3001, '127.0.0.1');
