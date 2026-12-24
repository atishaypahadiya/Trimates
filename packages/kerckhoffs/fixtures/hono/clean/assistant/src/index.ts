// Kerckhoffs fixture. Local only, never deployed, never installed.
import { Hono } from 'hono'
import { sign, jwt } from 'hono/jwt'
import { rateLimiter } from 'hono-rate-limiter'
import { Ratelimit } from '@upstash/ratelimit'
import { Redis } from '@upstash/redis'
import OpenAI from 'openai'

type Env = { Bindings: { DB: D1Database; JWT_SECRET: string; OPENAI_API_KEY: string } }
const limiter = new Ratelimit({ redis: Redis.fromEnv(), limiter: Ratelimit.slidingWindow(10, '1 m') })
const app = new Hono<Env>()

app.post('/login', async (c) => {
  const { success: allowed } = await limiter.limit(`login:${c.req.header('cf-connecting-ip')}`)
  if (!allowed) return c.json({ error: 'Slow down' }, 429)
  const { email, password } = await c.req.json()
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(password)))
  const user = await c.env.DB.prepare('select id from users where email = ? and password_hash = ?').bind(String(email), new Uint8Array(digest)).first()
  if (!user) return c.json({ error: 'Wrong email or password' }, 401)
  return c.json({ token: await sign({ sub: user.id, exp: Math.floor(Date.now() / 1000) + 3600 }, c.env.JWT_SECRET) })
})
app.post('/newsletter/login-link', async (c) => {
  const { success } = await limiter.limit(`link:${c.req.header('cf-connecting-ip')}`)
  if (!success) return c.json({ error: 'Slow down' }, 429)
  return c.json({ ok: true })
})

app.use('/ask', (c, next) => jwt({ secret: c.env.JWT_SECRET, alg: 'HS256' })(c, next))
app.use('/ask', rateLimiter({ windowMs: 60_000, limit: 10, keyGenerator: (c) => c.get('jwtPayload').sub }))
app.post('/ask', async (c) => {
  const { question } = await c.req.json()
  if (typeof question !== 'string' || question.length > 1000) return c.json({ error: 'A question, please' }, 400)
  const openai = new OpenAI({ apiKey: c.env.OPENAI_API_KEY })
  const answer = await openai.chat.completions.create({ model: 'gpt-4o-mini', max_tokens: 300, messages: [{ role: 'user', content: question }] })
  return c.json({ answer: answer.choices[0].message.content })
})
// Counted per caller, above: middleware added after a route never runs before it.

export default app
