import { readFileSync } from 'node:fs';
import { Client } from 'pg';

const client = new Client({ connectionString: process.env.DIRECT_URL });
await client.connect();
await client.query(readFileSync(process.argv[2], 'utf8'));
await client.end();
