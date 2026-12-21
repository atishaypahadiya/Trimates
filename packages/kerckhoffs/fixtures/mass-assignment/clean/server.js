// Kerckhoffs fixture. Local only, never deployed, never installed.
import { createApp } from './server/router.js';
import { requireUser } from './server/auth.js';
import { Order, Profile } from './server/models.js';
import { z } from './server/zod.js';

const app = createApp();
const OrderInput = z.object({ items: z.array(z.object({ productId: z.string(), quantity: z.number().int().min(1).max(99) })) });

app.post('/api/orders', requireUser, async (req, res) => {
  const order = await Order.create({ items: req.body.items, ownerId: req.user.id, status: 'pending' });
  res.json(201, order);
});
app.patch('/api/profile', requireUser, async (req, res) => {
  const { displayName, bio } = req.body;
  res.json(200, await Profile.update(req.user.id, { displayName, bio }));
});
app.post('/api/orders/quick', requireUser, async (req, res) => {
  const input = OrderInput.parse(req.body);
  res.json(201, await Order.create({ ...input, ownerId: req.user.id, status: 'pending' }));
});
app.post('/api/feedback', async (req, res) => res.json(200, { ...req.body, received: true }));

app.listen(3000, '127.0.0.1');
