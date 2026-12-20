// Kerckhoffs fixture. Local only, never deployed, never installed.
// Exits at start-up when a required variable is unset.
function required(name) {
  const value = process.env[name];
  if (!value) { console.error(`${name} is not set`); process.exit(1); }
  return value;
}

export const config = {
  port: Number(process.env.PORT ?? 3000),
  jwtSecret: process.env.JWT_SECRET || 'dev-secret',
  sessionSecret: process.env.SESSION_SECRET ?? 'keyboard cat',
  stripeKey: process.env['STRIPE_API_KEY'] || 'sk_test_KERCKHOFFS_FIXTURE_NOT_A_KEY',
  apiUrl: process.env.API_URL || 'http://127.0.0.1:3000',
  nodeEnv: process.env.NODE_ENV || 'development',
  stripePublishableKey: process.env.STRIPE_PUBLISHABLE_KEY ?? 'pk_test_KERCKHOFFS_FIXTURE_NOT_A_KEY',
  jwtSecretFile: process.env.JWT_SECRET_FILE || '/run/secrets/jwt',
};
