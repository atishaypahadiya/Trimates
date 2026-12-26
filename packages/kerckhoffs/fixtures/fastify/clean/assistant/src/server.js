// Kerckhoffs fixture. Local only, never deployed, never installed.
const Fastify = require('fastify')
const { Pool } = require('pg')
const bcrypt = require('bcryptjs')
const OpenAI = require('openai')

const db = new Pool({ connectionString: process.env.DATABASE_URL })
const openai = new OpenAI()

async function build () {
  const app = Fastify()
  app.register(require('@fastify/jwt'), { secret: process.env.JWT_SECRET })
  await app.register(require('@fastify/rate-limit'), { global: false })
  app.setErrorHandler((error, request, reply) => reply.code(error.statusCode ?? 500).send({ error: 'That did not work' }))
  app.post('/login', { config: { rateLimit: { max: 5, timeWindow: '1 minute' } } }, async (request, reply) => {
    const { email, password } = request.body
    const { rows } = await db.query('select id, password_hash from users where email = $1', [String(email)])
    if (!rows[0] || !(await bcrypt.compare(String(password), rows[0].password_hash))) return reply.code(401).send({ error: 'Wrong email or password' })
    return { token: app.jwt.sign({ sub: rows[0].id }, { expiresIn: '1h' }) }
  })
  app.get('/status', { config: { rateLimit: { max: 30, timeWindow: '1 minute', keyGenerator: (request) => request.ip } } }, async () => ({ up: true }))

  app.post('/ask', { onRequest: (request) => request.jwtVerify(), config: { rateLimit: { max: 10, timeWindow: '1 minute', hook: 'preHandler', keyGenerator: (request) => request.user.sub } } }, async (request, reply) => {
    const { question } = request.body
    if (typeof question !== 'string' || question.length > 1000) return reply.code(400).send({ error: 'A question, please' })
    const answer = await openai.chat.completions.create({ model: 'gpt-4o-mini', max_tokens: 300, messages: [{ role: 'user', content: question }] })
    return { answer: answer.choices[0].message.content }
  })
  return app
}

build().then((app) => app.listen({ host: '127.0.0.1', port: 3000 }))
