// Kerckhoffs fixture. Local only, never deployed, never installed.
import { Pool } from 'pg'
import { drizzle } from 'drizzle-orm/node-postgres'
import { pgTable, text, uuid } from 'drizzle-orm/pg-core'

export const db = new Pool({ connectionString: process.env.DATABASE_URL })
export const orm = drizzle(db)
export const profiles = pgTable('profiles', { id: uuid('id').primaryKey(), name: text('name'), bio: text('bio'), role: text('role').notNull() })
