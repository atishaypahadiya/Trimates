// Kerckhoffs fixture. Local only, never deployed, never installed.
import { createApp } from './server/router.js';
import { db } from './server/db.js';
import { requireUser, requireAdmin } from './server/auth.js';
import { Order } from './server/models.js';
import { stripe } from './server/stripe.js';

const app = createApp();

app.get('/checkout/success', requireUser, async (req, res) => {
  const session = await stripe.checkout.sessions.retrieve(req.query.session_id); if (session.payment_status !== 'paid') return res.json(402, { error: 'not paid' }); const orderId = session.metadata.orderId;
  await db.query("update orders set status = 'paid' where id = $1 and user_id = $2", [orderId, req.user.id]);
  res.json(200, { thanks: true });
});
app.post('/api/orders/:id/confirm', requireUser, async (req, res) => {
  res.json(202, await Order.findById(req.params.id));
});
app.post('/api/webhooks/stripe', async (req, res) => {
  const event = stripe.webhooks.constructEvent(JSON.stringify(req.body), req.headers['stripe-signature'], process.env.STRIPE_WEBHOOK_SECRET);
  if (event.type === 'checkout.session.completed') await Order.update(event.data.object.metadata.orderId, { status: 'paid' });
  res.json(200, { received: true });
});
app.post('/api/admin/orders/:id/paid', requireAdmin, async (req, res) => res.json(200, await Order.update(req.params.id, { status: 'paid', note: 'bank transfer' })));
app.get('/orders/:id/thanks', requireUser, async (req, res) => res.json(200, (await db.query('select status from orders where id = $1 and user_id = $2', [req.params.id, req.user.id])).rows[0]));
app.post('/api/orders/:id/cancel', requireUser, async (req, res) => res.json(200, await Order.update(req.params.id, { status: 'cancelled' })));

app.listen(3000, '127.0.0.1');
