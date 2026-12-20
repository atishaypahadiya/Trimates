// Kerckhoffs fixture. Local only, never deployed, never installed.
import { createApp } from './router.js';
const app = createApp();
app.get('/auth/callback', async (req, res) => {
  const tokens = await exchange(req.query.code);
  res.writeHead(302, { location: '/app', 'set-cookie': `session=${tokens.sessionId}; HttpOnly; Secure; SameSite=Lax; Path=/` });
  res.end();
});
app.get('/docs', (req, res) => { res.writeHead(302, { location: `/docs/setup#step=${Number(req.query.step) || 1}` }); res.end(); });
async function exchange() { return { accessToken: null, sessionId: null }; }
