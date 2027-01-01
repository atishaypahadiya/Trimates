// What the code neither shows to be safe nor shows to be harm is said, never
// dropped, and never called a problem. lib/app/weigh.js does the same for a
// whole check on a Hono or Fastify app.
const PLACE = /\(line \d+\)|[\w\])-]\.\w+:\d+/;
const WHERE_OPEN = 'Change nothing where the look shows that the code holds this already. Where it does not:';
export function byHand(f, why) {
  if (f.kerckhoffs.byHand) return f;
  f.severity = 'info';
  f.message = `Check by hand: ${f.message} This is not counted as a problem: ${why}.`;
  f.kerckhoffs.byHand = { why };
  // Where the reason names no line to look at, what is asked for may stand there already.
  const { fix } = f.kerckhoffs;
  if (fix?.note && !PLACE.test(why)) fix.note = `${WHERE_OPEN} ${fix.note}`;
  return f;
}
