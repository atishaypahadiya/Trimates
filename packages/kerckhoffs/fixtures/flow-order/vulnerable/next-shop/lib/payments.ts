// Kerckhoffs fixture. Local only, never deployed, never installed.
// Shaped like the Stripe SDK, with nothing behind it.
type Session = { payment_status: "paid" | "unpaid"; metadata: { orderId: string } };
export const payments = {
  checkout: { sessions: { async retrieve(id: string): Promise<Session> { return { payment_status: "unpaid", metadata: { orderId: id } }; } } },
  paymentIntents: { async retrieve(id: string) { return { id, status: "requires_payment_method" as string } } },
  webhooks: { constructEvent(body: string, signature: string, secret: string) { void signature; void secret; return JSON.parse(body); } },
};
