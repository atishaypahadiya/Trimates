// Kerckhoffs fixture. Local only, never deployed, never installed.
import { createClient } from '@supabase/supabase-js';
import { createApp } from './server/router.js';
import { requireUser, requireAdmin, verifyStripeSignature } from './server/auth.js';

const SUPABASE_URL = process.env.SUPABASE_URL;
const admin = createClient(SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
// A client per request, as the caller: row-level security applies.
const asCaller = (req) => createClient(SUPABASE_URL, process.env.SUPABASE_PUBLISHABLE_KEY, { global: { headers: { Authorization: req.headers.authorization ?? '' } } });

const app = createApp();

app.get('/api/orders', requireUser, async (req, res) => {
  const { data } = await admin.from('orders').select('*').eq('user_id', req.user.id);
  res.json(200, data);
});

app.patch('/api/profile', async (req, res) => {
  const user = await requireUser(req);
  const db = createClient(SUPABASE_URL, process.env.SUPABASE_SECRET_KEY);
  await db.from('profiles').update({ display_name: req.body.displayName }).eq('id', user.id);
  res.json(200, { ok: true });
});

app.get('/api/admin/users', requireAdmin, async (req, res) => res.json(200, (await admin.from('profiles').select('*')).data));
app.post('/api/webhooks/stripe', verifyStripeSignature, async (req, res) => { await admin.from('orders').update({ status: 'paid' }).eq('id', req.body.orderId); res.json(200, { ok: true }); });
app.get('/api/products', async (req, res) => res.json(200, (await asCaller(req).from('products').select('*')).data));

app.listen(3000, '127.0.0.1');
