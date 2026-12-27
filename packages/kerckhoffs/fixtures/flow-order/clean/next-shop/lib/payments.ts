// Kerckhoffs fixture. Local only, never deployed, never installed.
import Stripe from 'stripe';
export const payments = new Stripe(process.env.STRIPE_SECRET_KEY ?? '');
