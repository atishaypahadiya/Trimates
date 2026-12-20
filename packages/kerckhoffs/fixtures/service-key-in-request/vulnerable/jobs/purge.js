// Kerckhoffs fixture. Local only, never deployed, never installed.
import { createClient } from '@supabase/supabase-js';

const admin = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
await admin.from('carts').delete().lt('updated_at', new Date(Date.now() - 30 * 864e5).toISOString());
