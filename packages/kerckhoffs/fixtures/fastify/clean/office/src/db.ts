// Kerckhoffs fixture. Local only, never deployed, never installed.
import { Pool } from 'pg'

export const db = new Pool({ connectionString: process.env.DATABASE_URL })
