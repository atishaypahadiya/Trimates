// Kerckhoffs fixture. Local only, never deployed, never installed.
// Stripe's shape, no network: create returns what it was given.
export const stripe = {
  paymentIntents: { create: async (x) => x },
  checkout: { sessions: { retrieve: async (id) => ({ id, payment_status: 'unpaid', metadata: {} }) } },
  webhooks: { constructEvent: (raw, signature, secret) => { if (!signature || !secret) throw new Error('unsigned'); return JSON.parse(raw); } },
};
