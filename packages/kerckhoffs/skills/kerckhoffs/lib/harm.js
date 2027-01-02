// What a report would mean for the app if it is right, in plain kinds, for
// whoever puts reports in order. It is worked out from the check and from what
// was seen, never from the sentence, and it says nothing of how sure the report is.
//   data      people, their data or their accounts
//   down      the app stops answering, or loses what it holds
//   money     the app's owner pays, or is not paid
//   slower    it takes longer, or is in the way
//   practice  good practice
//   none      no harm is told: it says what was not read or not judged
export const KINDS = ['data', 'down', 'money', 'slower', 'practice', 'none'];

const HARM = {
  data: ['auth-config', 'auth-implicit-flow', 'auth-rate-limit', 'client-only-auth', 'cookie-flags', 'cors-origin', 'csrf', 'deny-by-default', 'dependency-advisory', 'dockerfile-copies-env', 'dynamic-eval', 'firebase-open-rules', 'firebase-rules-permissive', 'function-definer-exposed', 'function-search-path', 'google-api-key', 'html-sink', 'jwt-unverified', 'known-vuln-dependency', 'limiter-spoofable-key', 'limiter-unmounted', 'live-key-in-tests', 'mass-assignment', 'missing-package', 'object-ownership', 'password-hash-sent', 'pii-in-url', 'postgrest-filter', 'privilege-column-writable', 'public-key-open-table', 'redirect-filter', 'relation-unprotectable', 'rls-disabled', 'rls-permissive', 'route-callers', 'secret-build-arg', 'secret-fallback', 'secret-in-bundle', 'secret-in-history', 'secret-in-log', 'secret-in-repo', 'secret-in-url', 'secret-public-prefix', 'served-dotfiles', 'service-key-in-request', 'shell-exec', 'sign-in-unproven', 'sql-concat', 'sri-missing', 'ssrf', 'unauthenticated-read', 'unauthenticated-write', 'unsafe-url-scheme', 'view-bypasses-rls'],
  money: ['client-derived-value', 'costly-unlimited', 'flow-order', 'input-bounds', 'mail-relay'],
  practice: ['csp-missing', 'csp-unsafe', 'debug-mode', 'error-detail', 'frame-ancestors', 'hsts', 'lockfile-missing', 'nosniff', 'referrer-policy', 'source-map-sources', 'stack-headers'],
  none: ['brief-missing', 'owner-word', 'routes-not-judged'],
};
const byCheck = new Map(Object.entries(HARM).flatMap(([kind, checks]) => checks.map((c) => [c, kind])));

// A limiter is worth what stands behind it, which only its check has seen.
const seen = new WeakMap();
export const meansFor = (f, kind) => { seen.set(f, kind); return f; };

export function harmOf(f) {
  const k = f.kerckhoffs ?? {};
  if (k.notJudged) return 'none';
  // With a key for tests no payment and no customer is in reach.
  if (k.goodPractice || k.secret?.test) return 'practice';
  return seen.get(f) ?? byCheck.get(f.check) ?? null;
}
