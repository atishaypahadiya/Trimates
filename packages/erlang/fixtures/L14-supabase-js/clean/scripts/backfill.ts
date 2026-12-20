import { createClient } from '@supabase/supabase-js';

// Run by hand, once: gives every task without a status the status "todo".
const supabase = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
const { data: tasks } = await supabase.from('tasks').select('*').is('status', null);
for (const task of tasks ?? []) await supabase.from('tasks').update({ status: 'todo' }).eq('id', task.id);
