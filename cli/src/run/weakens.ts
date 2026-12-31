// A copy that starts with a protection off proves nothing about the app: what is seen there may not happen on the
// real one. So no way into a recipe, made up, read or proposed by a model, may give a setting that turns one off.
// By its name, since what the code does with a setting is not known. vmrun/guest/start.mjs holds the same rule,
// and weakens.test.ts holds the two together.
const PROTECTS = /(?:^|_)(?:AUTH(?!ORS?(?:_|$))\w*|LOGIN|SIGN_?IN|SESSIONS?|JWT|OAUTH|SSO|2FA|MFA|OTP|CAPTCHA|RECAPTCHA|TURNSTILE|CSRF|XSRF|CORS|CSP|HSTS|HELMET|SECUR\w*|RATE_?LIMIT\w*|LIMITER|THROTTL\w*|VERIF\w*|VALIDAT\w*|SIGNATURES?|PERMISSIONS?|RBAC|ACL|RLS|GUARDS?|FIREWALL|PROTECT\w*|ENCRYPT\w*|SANITI[SZ]\w*|PAYWALL|SSRF|WAF|(?:CODE|SCRIPT|EVAL|EXEC\w*|PLUGINS?|WORKER|PROCESS|VM|RUNNER)_SANDBOX)(?=_|$)/;
const OFF = /(?:^|_)(?:DISABLED?|SKIP\w*|BYPASS\w*|NO|WITHOUT|IGNORE\w*|OFF|INSECURE|UNSAFE|MOCK\w*|FAKE\w*|DUMMY|ALLOW_(?:DEV|INSECURE|UNSAFE|ANY|ALL|ANONYMOUS|PUBLIC|HTTP|PRIVATE|UNAUTH)\w*|DANGEROUS\w*)(?=_|$)/;
// How the app reaches its own database or mail server is no protection of the app's routes, and the VM's have no TLS.
const ITS_OWN = /^(?:DB|DATABASE|TYPEORM|PG|POSTGRES\w*|MYSQL|MARIADB|REDIS|MONGO\w*|SMTP|MAIL\w*|EMAIL|MINIO|S3|AWS)_(?:\w+_)?SECURE$/;
// These open something whatever else they are named for.
const OPENS = /(?:^|_)(?:INSECURE|UNSAFE|DANGEROUS\w*|BYPASS\w*|ALLOW_(?:DEV|INSECURE|UNSAFE|ANY|ALL|ANONYMOUS|PRIVATE|UNAUTH)\w*)(?=_|$)/;
// What only someone at work on the app is meant to see.
const SHOWS = /(?:^|_)(?:INTROSPECTION|PLAYGROUND|GRAPHIQL|(?:APOLLO|GRAPHQL|GQL)_SANDBOX|DEBUG|DEMO|DEV|DEVELOPMENT)(?:_(?:MODE|ENABLED?|DISABLED?|ALLOWED|LOGIN|UI|PAGE))*$/;
// One sandbox holds code in and another is a page or a till to try things on, and the name does not say which.
const SANDBOX = /(?:^|_)SANDBOX(?=_|$)/;
const TILL = /(?:^|_)(?:PAY\w*|STRIPE|BRAINTREE|ADYEN|KLARNA|RAZORPAY|PLAID|APPLE|APP_?STORE)_(?:\w+_)?SANDBOX(?=_|$)/;
// DISABLE_AUTH_IN_DEV is about sign-in, and only says where.
const WHERE = /_(?:IN|FOR|ON|DURING)_(?:DEBUG|DEMO|DEV|DEVELOPMENT)$/;
const TURNS = /(?:^|_)(?:SANDBOX|DISABLED?|SKIP\w*|BYPASS\w*|ALLOW(?:ED)?|NO|WITHOUT|IGNORE\w*|MOCK\w*|FAKE\w*)(?=_|$)/;
const SWITCH = /^(?:IS|ENABLE|DISABLE)_|_(?:ENABLED|DISABLED)$/;
const SWITCHED = /^(?:USE|ALLOW|SKIP|BYPASS|MOCK)_/;
const HOLDS = /_(?:KEY|SECRET|TOKEN|PASSWORD|PASS|URL|URI|ID|EMAIL|USER|USERNAME|NAME|HOST|PORT|PATH|FILE|DIR|LIST|ORIGIN)S?$/;
const YES = /^(?:true|1|yes|on|enabled?)$/i;
const NO = /^(?:false|0|no|off|none|disabled?)$/i;

// The value that leaves the protection on, for a switch of one; undefined for a name that is no such switch.
export function strongValue(name: string): 'true' | 'false' | undefined {
  const n = name.toUpperCase().replace(WHERE, '');
  if (OPENS.test(n)) return 'false';
  if (SHOWS.test(n)) {
    const rest = n.replace(SHOWS, '');
    return OFF.test(n) && !(PROTECTS.test(rest) && OFF.test(rest)) ? 'true' : 'false';
  }
  if (SANDBOX.test(n) && OFF.test(n)) return 'false';
  if (!PROTECTS.test(n) || ITS_OWN.test(n)) return undefined;
  return OFF.test(n) ? 'false' : 'true';
}

// With the address of a stand-in for the sign-in service, its library takes a token nobody signed: no value is safe.
export const trustsAnyone = (name: string): boolean => /(?:^|_)AUTH_EMULATOR(?=_|$)/i.test(name);

// A sandbox whose name does not say which kind it is: "false" may let code out, and "true" may open a page of tools.
// Neither is made up; what the project itself says of it stands.
export const undecided = (name: string): boolean => SANDBOX.test(name.toUpperCase()) && !TILL.test(name.toUpperCase()) && strongValue(name) === undefined;

export function weakens(name: string, value: string): boolean {
  // The mode a developer works in says more in its errors than the app does to its users.
  if (name === 'NODE_ENV') return value !== 'production';
  if (/^NODE_TLS_REJECT_UNAUTHORIZED$/i.test(name)) return value.trim() === '0';
  if (trustsAnyone(name)) return value.trim() !== '';
  const strong = strongValue(name);
  return strong !== undefined && (strong === 'true' ? NO : YES).test(value.trim());
}

// The value a switch gets when nothing of the project gives it one; undefined for a name that is no switch.
export function switchValue(name: string): 'true' | 'false' | undefined {
  const n = name.toUpperCase();
  return SWITCH.test(n) || SHOWS.test(n) || (SWITCHED.test(n) && !HOLDS.test(n)) ? (strongValue(n) ?? 'false') : undefined;
}

// Whether Trimates or a model may choose this value: neither turns on what only the project may open.
export const mayChoose = (name: string, value: string): boolean => !weakens(name, value) && !undecided(name) && !(TURNS.test(name.toUpperCase()) && strongValue(name) !== 'true' && YES.test(value.trim()));
