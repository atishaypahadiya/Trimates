// Kerckhoffs fixture. Local only, never deployed, never installed.
import express from 'express';
import cors from 'cors';
const app = express();
app.disable('x-powered-by');
const PARTNERS = ['https://shop.example', 'https://admin.shop.example'];
app.use(cors({ origin: (origin, cb) => cb(null, !origin || origin.endsWith('shop.example')), credentials: true }));
app.use('/feed', cors());
app.listen(3002, '127.0.0.1');
