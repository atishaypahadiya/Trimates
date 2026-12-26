// Kerckhoffs fixture. Local only, never deployed, never installed.
import type { FastifyInstance } from 'fastify'
import Stripe from 'stripe'
import { db } from '../db'
import { requireUser } from '../auth'

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!)
const order = {
  type: 'object',
  required: ['productId', 'quantity', 'totalCents'],
  additionalProperties: false,
  properties: {
    productId: { type: 'string', format: 'uuid' },
    quantity: { type: 'integer', minimum: 1, maximum: 20 },
    totalCents: { type: 'integer', minimum: 0, maximum: 10000000 },
  },
}

export default async function orders(app: FastifyInstance) {
  app.get<{ Params: { id: string } }>('/:id', { onRequest: requireUser }, async (request, reply) => {
    const { rows } = await db.query('select * from orders where id = $1 and user_id = $2', [request.params.id, request.userId])
    return rows[0] ?? reply.code(404).send({ error: 'Not found' })
  })
  app.post<{ Body: { productId: string; quantity: number; totalCents: number } }>('/', { onRequest: requireUser, schema: { body: order } }, async (request, reply) => {
    const { productId, quantity, totalCents } = request.body
    const { rows } = await db.query('select price_cents from products where id = $1', [productId])
    if (!rows[0]) return reply.code(404).send({ error: 'No such product' })
    await db.query('update products set stock = stock - $1 where id = $2', [quantity, productId])
    const total = rows[0].price_cents * quantity; void totalCents
    await db.query('insert into orders (id, user_id, total_cents, status) values (gen_random_uuid(), $1, $2, $3)', [request.userId, total, 'open'])
    return reply.code(201).send({ ok: true })
  })
  app.post<{ Params: { id: string }; Body: { paymentId: string } }>('/:id/confirm', { onRequest: requireUser }, async (request, reply) => {
    const { paymentId } = request.body
    const paid = await stripe.paymentIntents.retrieve(String(paymentId)); if (paid.status !== 'succeeded' || paid.metadata.orderId !== request.params.id) return reply.code(402).send({ error: 'Not paid' })
    await db.query("update orders set status = 'paid' where id = $1 and user_id = $2", [request.params.id, request.userId])
    return { ok: true }
  })
}
