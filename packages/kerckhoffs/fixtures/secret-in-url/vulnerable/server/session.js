// Kerckhoffs fixture. Local only, never deployed, never installed.
import { createApp } from './router.js';
const app = createApp();
app.post('/api/login', async (req, res) => {
  const session = await signIn(req.body.email, req.body.password);
  res.writeHead(302, { location: `/dashboard?session_id=${session.sessionId}` });
  res.end();
});
async function signIn() { return { sessionId: null }; }
export function tracker(url) {
  url.searchParams.set('access_token', process.env.ANALYTICS_ACCESS_TOKEN);
  return url;
}
app.listen(3000, '127.0.0.1');
