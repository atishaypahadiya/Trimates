// A finding's short plain title, by its check: what a person reads in a report, in place of the rule's name or
// its whole message. Every check Kerckhoffs emits has one (titles.test.ts); another inspector's rule, until it
// has one, is its name in words.
const TITLES: Record<string, string> = {
  'auth-config': 'Weak sign-in settings',
  'auth-implicit-flow': 'Sign-in tokens returned in the URL',
  'auth-rate-limit': 'No limit on sign-in attempts',
  'brief-missing': 'No security brief',
  'client-derived-value': 'Trusts a price or owner the client sends',
  'client-only-auth': 'Sign-in checked only in the browser',
  'cookie-flags': 'Session cookie missing safety flags',
  'cors-origin': 'Any site can read its answers',
  'costly-unlimited': 'No limit on a costly action',
  'csp-missing': 'No Content-Security-Policy',
  'csp-unsafe': 'Content-Security-Policy allows unsafe scripts',
  csrf: 'No cross-site request protection',
  'debug-mode': 'Debug mode on',
  'deny-by-default': 'Routes open unless marked',
  'dependency-advisory': 'Dependency with a known vulnerability',
  'dockerfile-copies-env': 'Docker image copies env files',
  'dynamic-eval': 'Runs code built from strings',
  'error-detail': 'Errors show internal details',
  'firebase-open-rules': 'Firebase data open to anyone',
  'firebase-rules-permissive': 'Firebase rules too broad',
  'flow-order': 'Order marked paid without the payment provider',
  'frame-ancestors': 'Other sites can frame its pages',
  'function-definer-exposed': 'Privileged database function anyone can call',
  'function-search-path': 'Database function with an unsafe search path',
  'google-api-key': 'Google API key to restrict',
  hsts: 'No Strict-Transport-Security header',
  'html-sink': 'Unsanitised HTML put into the page',
  'input-bounds': 'No bound on a number or size from the request',
  'jwt-unverified': 'Token read without checking its signature',
  'known-vuln-dependency': 'Dependency with a known vulnerability',
  'limiter-spoofable-key': 'Rate limit keyed on a header the client sets',
  'limiter-unmounted': 'Rate limiter never applied',
  'live-key-in-tests': 'Live key in tests',
  'lockfile-missing': 'No lockfile',
  'mass-assignment': 'Writes the request body whole',
  'missing-package': 'Depends on a package that does not exist',
  nosniff: 'No X-Content-Type-Options header',
  'owner-word': 'Taken on your word',
  'object-ownership': 'Records reachable by anyone’s id',
  'mail-relay': 'Sends mail for anyone, to anyone',
  'route-callers': 'Routes that may answer anyone',
  'password-hash-sent': 'Password hash sent to a caller',
  'pii-in-url': 'Personal data in a URL',
  'postgrest-filter': 'Database filter built from the request',
  'privilege-column-writable': 'Users can change their own role',
  'public-key-open-table': 'Table open to the public key',
  'redirect-filter': 'Redirect filter that lets other sites through',
  'referrer-policy': 'No Referrer-Policy header',
  'relation-unprotectable': 'Table row-level security cannot protect',
  'routes-not-judged': 'Routes not judged',
  'rls-disabled': 'Row-level security off',
  'rls-permissive': 'Row-level security policy too broad',
  'secret-build-arg': 'Secret passed as a Docker build argument',
  'secret-fallback': 'Hard-coded fallback secret',
  'secret-in-bundle': 'Secret in a built file',
  'secret-in-history': 'Secret in the repository’s history',
  'secret-in-log': 'Secret written to logs',
  'secret-in-repo': 'Secret in the repository',
  'secret-in-url': 'Secret in a URL',
  'secret-public-prefix': 'Secret under a public prefix',
  'served-dotfiles': 'Hidden files served',
  'service-key-in-request': 'Service key sent from the browser',
  'shell-exec': 'Shell command built from the request',
  'source-map-sources': 'Source maps publish the source',
  'sql-concat': 'SQL built from the request',
  'sri-missing': 'Script from another site with no integrity check',
  ssrf: 'Fetches an address the request names',
  'stack-headers': 'Headers name the server’s software',
  'sign-in-unproven': 'Sign-in without proof of who it is',
  'unauthenticated-read': 'Data readable without signing in',
  'unauthenticated-write': 'Changes data with no sign-in',
  'unsafe-url-scheme': 'Unchecked URL in a link or redirect',
  'view-bypasses-rls': 'View skips row-level security',
};

export const hasTitle = (rule: string) => Object.hasOwn(TITLES, rule);

export function titleOf(rule: string): string {
  if (hasTitle(rule)) return TITLES[rule]!;
  const words = rule.replace(/[-_]+/g, ' ').trim();
  return words ? `${words[0]!.toUpperCase()}${words.slice(1)}` : rule;
}

// What a fix attempt is fixing, after "fixing": a missing header by its name, anything else by its title.
export function fixingOf(rule: string): string {
  const title = titleOf(rule);
  return /^No [A-Z]/.test(title) ? `fixing the missing ${title.slice(3)}` : `fixing “${title}”`;
}
