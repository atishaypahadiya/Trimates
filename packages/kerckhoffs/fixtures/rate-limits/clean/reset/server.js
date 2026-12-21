// Kerckhoffs fixture. Local only, never deployed, never installed.
import rateLimit from 'express-rate-limit';
import { RateLimiterMemory } from 'rate-limiter-flexible';
import { createApp } from './server/router.js';
import { transporter } from './server/mail.js';
const app = createApp();
const resetLimiter = new RateLimiterMemory({ points: 5, duration: 3600 });
const otpLimiter = rateLimit({ windowMs: 10 * 60 * 1000, limit: 5, keyGenerator: (req) => req.socket.remoteAddress });

app.post('/api/password/forgot', async (req, res) => {
  const ip = req.socket.remoteAddress;
  await resetLimiter.consume(ip);
  await resetLimiter.consume(String(req.body.email).toLowerCase());
  await transporter.sendMail({ to: req.body.email, subject: 'Reset your password', text: 'A link would go here.' });
  res.json(202, { ok: true });
});
app.post('/api/otp/verify', otpLimiter, async (req, res) => {
  console.log('otp attempt via', req.headers['x-forwarded-for'] ?? 'direct');
  res.json(200, { ok: true });
});
app.listen(3002, '127.0.0.1');
