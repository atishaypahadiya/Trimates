// Kerckhoffs fixture. Local only, never deployed, never installed.
import pg from 'pg';

export const pool = new pg.Pool({ connectionString: 'postgres://shop:KERCKHOFFS_FIXTURE_NOT_A_KEY@db.shop-fixture.internal:5432/shop' });
