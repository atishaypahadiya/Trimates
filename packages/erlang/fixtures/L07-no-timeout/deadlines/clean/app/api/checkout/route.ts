import { payments } from '@/lib/payments';

export const maxDuration = 15;

// POST /api/checkout: takes the payment.
export async function POST(request: Request) {
  const order = await request.json();
  const charge = await payments.post('/charges', { amount: order.total, token: order.token });
  return Response.json({ charge: charge.data.id }, { status: 201 });
}

// GET /api/checkout: whether the payment service is up; this call has its own short timeout.
export async function GET() {
  const status = await payments.get('/status', { timeout: 2_000 });
  return Response.json(status.data);
}
