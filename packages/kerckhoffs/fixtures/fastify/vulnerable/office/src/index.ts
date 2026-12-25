// Kerckhoffs fixture. Local only, never deployed, never installed.
import { join } from 'node:path'
import Fastify from 'fastify'
import autoload from '@fastify/autoload'
import cookie from '@fastify/cookie'
import rateLimit from '@fastify/rate-limit'

const app = Fastify()
app.register(cookie)
// Limits come last, once everything is there.
app.get('/health', async () => 'ok')
await app.register(autoload, { dir: join(import.meta.dirname, 'routes') })
app.register(rateLimit, { max: 100, timeWindow: '1 minute' })
app.setErrorHandler((error, request, reply) => reply.code(error.statusCode ?? 500).send({ error: 'That did not work' }))
app.listen({ host: '127.0.0.1', port: 3000 })
