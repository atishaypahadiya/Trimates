// Kerckhoffs fixture. Local only, never deployed, never installed.
import { createClient } from '@supabase/supabase-js';

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SECRET_KEY);
const STATUSES = { paid: 'paid', shipped: 'shipped' };

export async function searchProducts(req, res) {
  const q = String(req.query.q ?? '');
  const { data } = await supabase.from('products').select('id, name').ilike('name', `%${q}%`);
  res.json(data);
}

export async function byTag(req, res) {
  const { data } = await supabase.from('products').select('id').contains('tags', [String(req.query.tag)]);
  res.json(data);
}

export async function findOrders(req, res) {
  const { data } = await supabase.from('orders').select('id, status').eq('id', Number(req.body.id)).eq('user_id', req.user.id);
  res.json(data);
}

export async function openOrders(req, res) {
  const { data } = await supabase.from('orders').select('id').or('status.eq.paid,status.eq.shipped');
  const recent = await supabase.from('orders').select('id').or(`status.eq.${STATUSES[req.query.s]}`);
  const named = await supabase.from('orders').select('id').not('shipped_at', 'is', null);
  const ids = [1, 2, 3].filter((n) => n > Number(req.query.min));
  const found = await supabase.from('products').select('id').textSearch('name', String(req.query.q));
  res.json({ data, recent, named, ids, found });
}
