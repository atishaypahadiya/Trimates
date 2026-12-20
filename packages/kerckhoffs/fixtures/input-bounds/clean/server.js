// Kerckhoffs fixture. Local only, never deployed, never installed.
import { createApp } from './server/router.js';
import { db } from './server/db.js';
import { requireUser } from './server/auth.js';
import { z } from './server/zod.js';

const app = createApp();
const TipInput = z.object({ tipCents: z.number().int().min(0).max(10000) });
const LineInput = z.object({ productId: z.string(), quantity: z.number().int().min(1).max(99) });

app.post('/api/cart/items', requireUser, async (req, res) => {
  const { productId, quantity } = req.body;
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 99) return res.json(400, { error: 'quantity must be 1 to 99' });
  await db.query('insert into cart_items (user_id, product_id, quantity) values ($1, $2, $3)', [req.user.id, productId, quantity]);
  res.json(201, { ok: true });
});
app.post('/api/orders/:id/tip', requireUser, async (req, res) => {
  const { tipCents } = TipInput.parse(req.body);
  await db.query('update orders set total_cents = total_cents + $1 where id = $2 and user_id = $3', [tipCents, req.params.id, req.user.id]);
  res.json(200, { ok: true });
});
app.patch('/api/cart/items/:id', requireUser, async (req, res) => {
  const { quantity } = req.body;
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 99) return res.json(400, { error: 'quantity must be 1 to 99' });
  await db.query('update cart_items set quantity = $1 where id = $2 and user_id = $3', [quantity, req.params.id, req.user.id]);
  res.json(200, { ok: true });
});
app.post('/api/bookings', requireUser, async (req, res) => {
  const seats = Math.min(Math.max(req.body.seats | 0, 1), 8);
  await db.query('insert into bookings (user_id, product_id, seats) values ($1, $2, $3)', [req.user.id, req.body.productId, seats]);
  res.json(201, { ok: true });
});
app.post('/api/cart/lines', requireUser, async (req, res) => {
  const line = LineInput.parse(req.body);
  await db.query('insert into cart_items (user_id, product_id, quantity) values ($1, $2, $3)', [req.user.id, line.productId, line.quantity]);
  res.json(201, { ok: true });
});

app.listen(3000, '127.0.0.1');
