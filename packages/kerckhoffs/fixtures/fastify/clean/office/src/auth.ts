// Kerckhoffs fixture. Local only, never deployed, never installed.
import type { FastifyReply, FastifyRequest } from 'fastify'
import { db } from './db'

declare module 'fastify' { interface FastifyRequest { userId: string; role: string } }

export async function requireUser(request: FastifyRequest, reply: FastifyReply) {
  const { rows } = await db.query('select user_id, role from sessions where token = $1 and expires_at > now()', [request.cookies.session])
  if (!rows[0]) return reply.code(401).send({ error: 'Sign in first' })
  request.userId = rows[0].user_id
  request.role = rows[0].role
}

export async function requireAdmin(request: FastifyRequest, reply: FastifyReply) {
  if (request.role !== 'admin') return reply.code(403).send({ error: 'Admins only' })
}
