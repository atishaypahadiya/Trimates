// Kerckhoffs fixture. Local only, never deployed, never installed.
// Shaped like the Stripe SDK, with nothing behind it.
export const payments = {
  paymentIntents: { async create(args: { amount: number; currency: string; metadata?: Record<string, string> }) { return { status: "requires_payment_method", ...args }; } },
};

// The server-side price of a cart: what the client is charged.
export async function totalOf(items: { productId: string; quantity: number }[]): Promise<number> {
  void items;
  return 0;
}
