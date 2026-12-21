// Kerckhoffs fixture. Local only, never deployed, never installed.
import Stripe from 'stripe';

export const stripe = new Stripe('rk_test_KERCKHOFFS_FIXTURE_NOT_A_KEY');
