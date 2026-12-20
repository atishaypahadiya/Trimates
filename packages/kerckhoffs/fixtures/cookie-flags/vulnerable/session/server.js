// Kerckhoffs fixture. Local only, never deployed, never installed.
import express from 'express';
import session from 'express-session';
const app = express();
app.disable('x-powered-by');
app.use(session({ secret: process.env.SESSION_SECRET, resave: false, saveUninitialized: false, cookie: { sameSite: 'lax' } }));
app.listen(3001, '127.0.0.1');
