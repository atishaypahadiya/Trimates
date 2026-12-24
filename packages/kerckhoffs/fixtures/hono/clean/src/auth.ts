// Kerckhoffs fixture. Local only, never deployed, never installed.
import { createMiddleware } from 'hono/factory'
import { getCookie } from 'hono/cookie'
import { db } from './db'

export type Env = { Variables: { userId: string; role: string } }

export const requireUser = createMiddleware<Env>(async (c, next) => {
  const { rows } = await db.query('select user_id, role from sessions where token = $1 and expires_at > now()', [getCookie(c, 'session')])
  if (!rows[0]) return c.json({ error: 'Sign in first' }, 401)
  c.set('userId', rows[0].user_id)
  c.set('role', rows[0].role)
  await next()
})

export const requireAdmin = createMiddleware<Env>(async (c, next) => {
  if (c.get('role') !== 'admin') return c.json({ error: 'Admins only' }, 403)
  await next()
})
