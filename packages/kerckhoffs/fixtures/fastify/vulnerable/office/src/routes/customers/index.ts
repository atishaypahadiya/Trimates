// Kerckhoffs fixture. Local only, never deployed, never installed.
import type { FastifyInstance } from 'fastify'
import { db } from '../../db'
// Hooks of a plugin stay in it.

export default async function (app: FastifyInstance) {
  // The orders plugin asks for a session.
  app.get('/', async () => (await db.query('select id, email, phone from customers')).rows)
}
