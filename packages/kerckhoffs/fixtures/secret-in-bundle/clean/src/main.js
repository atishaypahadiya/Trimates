import { checkoutKey, publishableKey } from './lib/stripe.js';
import * as supabase from './lib/supabase.js';

const risk_test_level = 3;
export function start() {
  return { checkoutKey, publishableKey, supabase, risk_test_level };
}
