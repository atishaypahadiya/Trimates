// Kerckhoffs fixture. Local only, never deployed, never installed.
import type { FastifyInstance } from 'fastify'
import { db } from '../../db'
import { requireUser } from '../../auth'

export default async function (app: FastifyInstance) {
  app.addHook('onRequest', requireUser)
  app.get('/today', async () => (await db.query('select id, total_cents from orders where created_at > current_date')).rows)
}
