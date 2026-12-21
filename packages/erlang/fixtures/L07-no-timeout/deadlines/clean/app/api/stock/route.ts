import pRetry from 'p-retry';
import { stockOf, suppliers } from '@/lib/stock';

export const maxDuration = 10;

// GET /api/stock?sku=: the stock level, tried again when the warehouse fails.
export async function GET(request: Request) {
  const sku = new URL(request.url).searchParams.get('sku') ?? '';
  const level = await pRetry(() => stockOf(sku), { retries: 1, minTimeout: 500, maxTimeout: 2_000, randomize: true });
  return Response.json({ sku, level });
}

// POST /api/stock: orders more from the supplier.
export async function POST(request: Request) {
  const order = await request.json();
  const placed = await suppliers.post('/orders', order);
  return Response.json(placed.data, { status: 201 });
}
