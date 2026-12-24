// Kerckhoffs fixture. Local only, never deployed, never installed.
import { Hono } from 'hono'
import { db } from './db'
import { requireUser, type Env } from './auth'

const app = new Hono<Env>()
app.use(async (c, next) => (c.req.path === '/health' ? next() : requireUser(c, next)))
app.get('/health', (c) => c.text('ok'))
app.get('/orders/today', async (c) => c.json((await db.query('select id, total_cents from orders where created_at > current_date')).rows))
app.get('/customers', async (c) => c.json((await db.query('select id, email, phone from customers')).rows))

export default app
