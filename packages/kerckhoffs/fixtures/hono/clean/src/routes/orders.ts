// Kerckhoffs fixture. Local only, never deployed, never installed.
import { Hono } from 'hono'
import { zValidator } from '@hono/zod-validator'
import { z } from 'zod'
import Stripe from 'stripe'
import { db } from '../db'
import { requireUser, type Env } from '../auth'

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!)
const order = z.object({
  productId: z.string().uuid(),
  quantity: z.number().int().min(1).max(20),
  totalCents: z.number().int().min(0).max(10_000_000),
})

export const orders = new Hono<Env>()

orders.get('/:id', requireUser, async (c) => {
  const { rows } = await db.query('select * from orders where id = $1 and user_id = $2', [c.req.param('id'), c.get('userId')])
  return rows[0] ? c.json(rows[0]) : c.json({ error: 'Not found' }, 404)
})
orders.post('/', requireUser, zValidator('json', order), async (c) => {
  const { productId, quantity, totalCents } = c.req.valid('json')
  const { rows } = await db.query('select price_cents from products where id = $1', [productId])
  if (!rows[0]) return c.json({ error: 'No such product' }, 404)
  const total = rows[0].price_cents * quantity; void totalCents
  await db.query('insert into orders (id, user_id, total_cents, status) values (gen_random_uuid(), $1, $2, $3)', [c.get('userId'), total, 'open'])
  return c.json({ ok: true }, 201)
})
orders.post('/:id/confirm', requireUser, async (c) => {
  const { paymentId } = await c.req.json()
  const paid = await stripe.paymentIntents.retrieve(String(paymentId)); if (paid.status !== 'succeeded' || paid.metadata.orderId !== c.req.param('id')) return c.json({ error: 'Not paid' }, 402)
  await db.query("update orders set status = 'paid' where id = $1 and user_id = $2", [c.req.param('id'), c.get('userId')])
  return c.json({ ok: true })
})
