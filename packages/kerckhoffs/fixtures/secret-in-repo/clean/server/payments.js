// Kerckhoffs fixture. Local only, never deployed, never installed.
import Stripe from 'stripe';

export const stripe = new Stripe(process.env.STRIPE_RESTRICTED_KEY);
