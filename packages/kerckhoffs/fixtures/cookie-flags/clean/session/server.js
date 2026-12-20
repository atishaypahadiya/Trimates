// Kerckhoffs fixture. Local only, never deployed, never installed.
import express from 'express';
import session from 'express-session';
const app = express();
app.disable('x-powered-by');
app.use(session({ name: '__Host-sid', secret: process.env.SESSION_SECRET, resave: false, saveUninitialized: false, cookie: { secure: true, sameSite: 'lax', path: '/' } }));
app.listen(3001, '127.0.0.1');
