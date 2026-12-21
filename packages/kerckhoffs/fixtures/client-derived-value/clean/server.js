// Kerckhoffs fixture. Local only, never deployed, never installed.
import { createApp } from './server/router.js';
import { db } from './server/db.js';
import { requireUser, requireAdmin } from './server/auth.js';
import { Order, Profile } from './server/models.js';
import { stripe } from './server/stripe.js';
import { totalFor } from './server/pricing.js';

const app = createApp();

app.post('/api/checkout', requireUser, async (req, res) => {
  const { items } = req.body; const total = await totalFor(items);
  const intent = await stripe.paymentIntents.create({ amount: total, currency: 'usd', metadata: { userId: req.user.id } });
  res.json(200, { clientSecret: intent.client_secret });
});
app.post('/api/orders', requireUser, async (req, res) => {
  await db.query('insert into orders (user_id, total_cents, status) values ($1, $2, $3)', [req.user.id, await totalFor(req.body.items), 'pending']);
  res.json(201, { ok: true });
});
app.patch('/api/profile', requireUser, async (req, res) => {
  res.json(200, await Profile.update(req.user.id, { displayName: req.body.displayName }));
});
app.patch('/api/admin/users/:id/role', requireAdmin, async (req, res) => res.json(200, await Profile.update(req.params.id, { role: req.body.role })));
app.post('/api/cart/items', requireUser, async (req, res) => { await db.query('insert into cart_items (user_id, product_id, quantity) values ($1, $2, $3)', [req.user.id, req.body.productId, req.body.quantity]); res.json(201, { ok: true }); });
app.post('/api/webhooks/stripe', async (req, res) => {
  const event = stripe.webhooks.constructEvent(JSON.stringify(req.body), req.headers['stripe-signature'], process.env.STRIPE_WEBHOOK_SECRET);
  await Order.update(event.data.object.metadata.orderId, { status: 'paid', amountCents: event.data.object.amount_received });
  res.json(200, { received: true });
});
app.post('/api/orders/:id/cancel', requireUser, async (req, res) => {
  if (req.body.status === 'cancelled') await Order.update(req.params.id, { status: 'cancelled', userId: req.user.id });
  res.json(200, { ok: true });
});
app.post('/api/checkout/quote', requireUser, async (req, res) => {
  const total = await totalFor(req.body.items);
  if (req.body.total !== total) return res.json(409, { error: 'prices changed', total });
  res.json(200, { total });
});

app.listen(3000, '127.0.0.1');
