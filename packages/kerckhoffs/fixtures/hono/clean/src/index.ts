// Kerckhoffs fixture. Local only, never deployed, never installed.
import { Hono } from 'hono'
import { csrf } from 'hono/csrf'
import { serve } from '@hono/node-server'
import { eq } from 'drizzle-orm'
import { db, orm, profiles } from './db'
import { requireAdmin, requireUser, type Env } from './auth'
import { orders } from './routes/orders'

const app = new Hono<Env>().basePath('/api')
app.use(csrf({ origin: 'https://shop.example.test' }), async (c, next) => (c.req.method === 'GET' || c.req.header('content-type') === 'application/json' ? next() : c.json({ error: 'JSON only' }, 415)))
app.onError((err, c) => {
  console.error(err)
  return c.json({ error: 'Something went wrong' }, 500)
})

app.get('/health', (c) => c.json({ ok: true }))
app.get('/products', async (c) => c.json((await db.query('select id, name, price_cents from products')).rows))
app.delete('/products/:id', requireUser, requireAdmin, async (c) => {
  await db.query('delete from products where id = $1', [c.req.param('id')])
  return c.body(null, 204)
})
app.patch('/profile', requireUser, async (c) => {
  const body = await c.req.json()
  const change = { name: String(body.name).slice(0, 80), bio: String(body.bio).slice(0, 500) }
  await orm.update(profiles).set(change).where(eq(profiles.id, c.get('userId')))
  return c.json({ ok: true })
})
app.post('/preview', requireUser, async (c) => {
  const { url } = await c.req.json()
  const target = new URL(String(url)); if (target.protocol !== 'https:' || target.hostname !== 'cdn.example.test') return c.json({ error: 'Not a page of ours' }, 400)
  const page = await fetch(target, { redirect: 'error' })
  return c.json({ title: (await page.text()).match(/<title>([^<]{0,200})/)?.[1] ?? null })
})
app.route('/orders', orders)

serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 3000 })
