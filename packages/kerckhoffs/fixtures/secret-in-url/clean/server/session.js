// Kerckhoffs fixture. Local only, never deployed, never installed.
import { createApp } from './router.js';
const app = createApp();
app.post('/api/login', async (req, res) => {
  const session = await signIn(req.body.email, req.body.password);
  res.writeHead(302, { location: '/dashboard', 'set-cookie': `session=${session.sessionId}; HttpOnly; Secure; SameSite=Lax; Path=/` });
  res.end();
});
async function signIn() { return { sessionId: null }; }
export function tracker(url) {
  url.searchParams.set('site', process.env.ANALYTICS_SITE_ID);
  return url;
}
app.listen(3000, '127.0.0.1');
