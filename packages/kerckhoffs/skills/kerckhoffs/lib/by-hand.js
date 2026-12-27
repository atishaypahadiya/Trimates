// What the code neither shows to be safe nor shows to be harm is said, never
// dropped, and never called a problem. lib/app/weigh.js does the same for a
// whole check on a Hono or Fastify app.
export function byHand(f, why) {
  if (f.kerckhoffs.byHand) return f;
  f.severity = 'info';
  f.message = `Check by hand: ${f.message} This is not counted as a problem: ${why}.`;
  f.kerckhoffs.byHand = { why };
  return f;
}
