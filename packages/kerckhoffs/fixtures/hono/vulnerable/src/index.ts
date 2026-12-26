// Kerckhoffs fixture. Local only, never deployed, never installed.
import { Hono } from 'hono'
import { csrf } from 'hono/csrf'
import { serve } from '@hono/node-server'
import { eq } from 'drizzle-orm'
import { db, orm, profiles } from './db'
import { requireAdmin, requireUser, type Env } from './auth'
import { orders } from './routes/orders'

const app = new Hono<Env>().basePath('/api')
// Forms are sent from our own pages only.
app.onError((err, c) => {
  console.error(err)
  return c.json({ error: err.message, stack: err.stack }, 500)
})

app.get('/health', (c) => c.json({ ok: true }))
app.get('/products', async (c) => c.json((await db.query('select id, name, price_cents from products')).rows))
app.delete('/products/:id', async (c) => {
  await db.query('delete from products where id = $1', [c.req.param('id')])
  return c.body(null, 204)
})
app.patch('/profile', requireUser, async (c) => {
  const body = await c.req.json()
  const change = { ...body }
  await orm.update(profiles).set(change).where(eq(profiles.id, c.get('userId')))
  return c.json({ ok: true })
})
app.post('/preview', requireUser, async (c) => {
  const { url } = await c.req.json()
  const target = String(url)
  const page = await fetch(target, { redirect: 'error' })
  return c.json({ title: (await page.text()).match(/<title>([^<]{0,200})/)?.[1] ?? null })
})
app.route('/orders', orders)

serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 3000 })
