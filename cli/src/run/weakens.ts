// A copy that starts with a protection off proves nothing about the app: what is seen there may not happen on the
// real one. So no way into a recipe, made up, read or proposed by a model, may give a setting that turns one off.
// By its name, since what the code does with a setting is not known. vmrun/guest/start.mjs holds the same rule,
// and weakens.test.ts holds the two together.
const PROTECTS = /(?:^|_)(?:AUTH(?!ORS?(?:_|$))\w*|LOGIN|SIGN_?IN|SESSIONS?|JWT|OAUTH|SSO|2FA|MFA|OTP|CAPTCHA|RECAPTCHA|TURNSTILE|CSRF|XSRF|CORS|CSP|HSTS|HELMET|SECUR\w*|RATE_?LIMIT\w*|LIMITER|THROTTL\w*|VERIF\w*|VALIDAT\w*|SIGNATURES?|PERMISSIONS?|RBAC|ACL|RLS|GUARDS?|FIREWALL|PROTECT\w*|SANDBOX|ENCRYPT\w*|SANITI[SZ]\w*|PAYWALL|SSRF|WAF)(?=_|$)/;
const OFF = /(?:^|_)(?:DISABLED?|SKIP\w*|BYPASS\w*|NO|WITHOUT|IGNORE\w*|OFF|INSECURE|UNSAFE|MOCK\w*|FAKE\w*|DUMMY|ALLOW_(?:DEV|INSECURE|UNSAFE|ANY|ALL|ANONYMOUS|PUBLIC|HTTP|PRIVATE|UNAUTH)\w*|DANGEROUS\w*)(?=_|$)/;
// How the app reaches its own database or mail server is no protection of the app's routes, and the VM's have no TLS.
const ITS_OWN = /^(?:DB|DATABASE|TYPEORM|PG|POSTGRES\w*|MYSQL|MARIADB|REDIS|MONGO\w*|SMTP|MAIL\w*|EMAIL|MINIO|S3|AWS)_(?:\w+_)?SECURE$/;
// These open something whatever else they are named for.
const OPENS = /(?:^|_)(?:INSECURE|UNSAFE|DANGEROUS\w*|BYPASS\w*|ALLOW_(?:DEV|INSECURE|UNSAFE|ANY|ALL|ANONYMOUS|PRIVATE|UNAUTH)\w*)(?=_|$)/;
const YES = /^(?:true|1|yes|on|enabled?)$/i;
const NO = /^(?:false|0|no|off|none|disabled?)$/i;

// The value that leaves the protection on, for a switch of one; undefined for a name that is no such switch.
export function strongValue(name: string): 'true' | 'false' | undefined {
  const n = name.toUpperCase();
  if (OPENS.test(n)) return 'false';
  if (!PROTECTS.test(n) || ITS_OWN.test(n)) return undefined;
  return OFF.test(n) ? 'false' : 'true';
}

export function weakens(name: string, value: string): boolean {
  // The mode a developer works in says more in its errors than the app does to its users.
  if (name === 'NODE_ENV') return value !== 'production';
  if (/^NODE_TLS_REJECT_UNAUTHORIZED$/i.test(name)) return value.trim() === '0';
  const strong = strongValue(name);
  return strong !== undefined && (strong === 'true' ? NO : YES).test(value.trim());
}
