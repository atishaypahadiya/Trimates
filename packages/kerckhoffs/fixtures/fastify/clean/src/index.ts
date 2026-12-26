// Kerckhoffs fixture. Local only, never deployed, never installed.
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import formbody from '@fastify/formbody'
import { eq } from 'drizzle-orm'
import { db, orm, profiles } from './db'
import { requireAdmin, requireUser } from './auth'
import orders from './routes/orders'

const app = Fastify()
app.register(cookie)
// Only JSON is read: a form of another site cannot send it.

app.setErrorHandler((err, request, reply) => {
  request.log.error(err)
  return reply.code(500).send({ error: 'Something went wrong' })
})

app.register(async (api) => {
  api.get('/health', async () => ({ ok: true }))
  api.get('/products', async () => (await db.query('select id, name, price_cents from products')).rows)
  api.delete<{ Params: { id: string } }>('/products/:id', { preHandler: [requireUser, requireAdmin] }, async (request, reply) => {
    await db.query('delete from products where id = $1', [request.params.id])
    return reply.code(204).send()
  })
  api.patch<{ Body: Record<string, unknown> }>('/profile', { onRequest: requireUser }, async (request) => {
    const change = { name: String(request.body.name).slice(0, 80), bio: String(request.body.bio).slice(0, 500) }
    await orm.update(profiles).set(change).where(eq(profiles.id, request.userId))
    return { ok: true }
  })
  api.post<{ Body: { url: string } }>('/preview', { onRequest: requireUser }, async (request, reply) => {
    const target = new URL(String(request.body.url)); if (target.protocol !== 'https:' || target.hostname !== 'cdn.example.test') return reply.code(400).send({ error: 'Not a page of ours' })
    const page = await fetch(target, { redirect: 'error' })
    return { title: (await page.text()).match(/<title>([^<]{0,200})/)?.[1] ?? null }
  })
  api.register(orders, { prefix: '/orders' })
}, { prefix: '/api' })

app.listen({ host: '127.0.0.1', port: 3000 })
