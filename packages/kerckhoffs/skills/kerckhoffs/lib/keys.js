// Which key a value is, recognised by a format its issuer documents (SEC-03).
// Each entry cites that documentation (reference/SOURCES.md). A prefix that
// appears only in an issuer's example values (Resend re_, Upstash sig_) is
// taken only in the exact shape of those examples, so a short re_ name in
// code is never a key; a Resend variable's re_ value is taken by its name
// (classifyNamed). A format with neither (a Twilio auth token, a Postmark
// server token, a Pinecone pcsk_ key, whose one example is pcsk_abc123) is
// never guessed at: the checks that judge names catch those by the names
// their issuers document (checks/secret-public-prefix.js,
// ISSUER_SECRET_NAMES).
//
// A Google API key (AIza...) is recognised as public, as Firebase documents
// its web keys [S78]; lib/issuers.js makes it secret in a project that uses
// the Gemini API, which makes the same key a Gemini credential. Stripe's
// key shapes are Clerk's too; lib/issuers.js tells them apart where it can.
//
// classify() never returns the value: only issuer, kind, class, whether it is
// a test key, the documented prefix (or, for a JWT, its role claim), and the
// length.

const KEYS = [
  // Stripe [S35]: "Only publishable keys are safe to expose outside your
  // application's back end." Organisation keys start sk_org_. Webhook signing
  // secrets start whsec_ [S74].
  { re: /^pk_(test|live)_/, issuer: 'stripe', kind: 'publishable key', public: true },
  { re: /^sk_org_/, issuer: 'stripe', kind: 'organization key', public: false },
  { re: /^sk_(test|live)_/, issuer: 'stripe', kind: 'secret key', public: false },
  { re: /^rk_(test|live)_/, issuer: 'stripe', kind: 'restricted key', public: false },
  { re: /^whsec_/, issuer: 'stripe', kind: 'webhook signing secret', public: false },
  // Supabase [S31]: publishable keys are safe to expose; secret keys bypass
  // row-level security.
  { re: /^sb_publishable_/, issuer: 'supabase', kind: 'publishable key', public: true },
  { re: /^sb_secret_/, issuer: 'supabase', kind: 'secret key', public: false },
  // Anthropic [S70]: Admin API keys start sk-ant-admin01-, Enterprise Admin
  // keys sk-ant-api01-, and API keys sk-ant-.
  { re: /^sk-ant-admin01-/, issuer: 'anthropic', kind: 'Admin API key', public: false },
  { re: /^sk-ant-api01-/, issuer: 'anthropic', kind: 'Enterprise Admin key', public: false },
  { re: /^sk-ant-api\d\d-/, issuer: 'anthropic', kind: 'API key', public: false },
  // OpenAI [S69]: the reference shows admin keys as sk-admin-; project and
  // service-account keys are issued as sk-proj- and sk-svcacct-.
  { re: /^sk-admin-/, issuer: 'openai', kind: 'admin key', public: false },
  { re: /^sk-proj-/, issuer: 'openai', kind: 'project API key', public: false },
  { re: /^sk-svcacct-/, issuer: 'openai', kind: 'service account key', public: false },
  // GitHub [S71]: "GitHub issues tokens that begin with a prefix to indicate
  // the token's type."
  { re: /^ghp_/, issuer: 'github', kind: 'personal access token (classic)', public: false },
  { re: /^github_pat_/, issuer: 'github', kind: 'fine-grained personal access token', public: false },
  { re: /^gho_/, issuer: 'github', kind: 'OAuth access token', public: false },
  { re: /^ghu_/, issuer: 'github', kind: 'App user access token', public: false },
  { re: /^ghs_/, issuer: 'github', kind: 'App installation access token', public: false },
  { re: /^ghr_/, issuer: 'github', kind: 'App refresh token', public: false },
  // AWS [S72]: AKIA long-term access key IDs, ASIA temporary ones. The secret
  // access key has no prefix; it is issued with the ID as a set.
  { re: /^AKIA/, issuer: 'aws', kind: 'access key ID', public: false },
  { re: /^ASIA/, issuer: 'aws', kind: 'temporary access key ID', public: false },
  // Slack [S73].
  { re: /^xoxb-/, issuer: 'slack', kind: 'bot token', public: false },
  { re: /^xoxp-/, issuer: 'slack', kind: 'user token', public: false },
  { re: /^xoxe\.xapp-/, issuer: 'slack', kind: 'rotating app-level token', public: false },
  { re: /^xapp-/, issuer: 'slack', kind: 'app-level token', public: false },
  { re: /^xwfp-/, issuer: 'slack', kind: 'workflow token', public: false },
  // Twilio SendGrid [S75]: keys are shown as SG.xxxxxxxx.yyyyyyyy.
  { re: /^SG\./, issuer: 'sendgrid', kind: 'API key', public: false },
  // Vercel [S90][S91]: "Each credential type now includes a prefix", and
  // "Personal access tokens begin with the prefix vcp_". Older, classic
  // tokens have none and are caught by name only.
  { re: /^vcp_/, issuer: 'vercel', kind: 'personal access token', public: false },
  { re: /^vci_/, issuer: 'vercel', kind: 'integration token', public: false },
  { re: /^vca_/, issuer: 'vercel', kind: 'app access token', public: false },
  { re: /^vcr_/, issuer: 'vercel', kind: 'app refresh token', public: false },
  { re: /^vck_/, issuer: 'vercel', kind: 'AI Gateway API key', public: false },
  // Resend [S92] and Upstash [S94], from example values only: a Resend API
  // key as its create-key response shows one (re_, 8, an underscore, 24), a
  // QStash signing key as the local-development page does (sig_, 28).
  { re: /^re_(?=[A-Za-z0-9]{8}_[A-Za-z0-9]{24}$)/, issuer: 'resend', kind: 'API key', public: false },
  { re: /^sig_(?=[A-Za-z0-9]{28}$)/, issuer: 'upstash', kind: 'QStash signing key', public: false },
  // Pinecone [S95]: "New keys will have the format
  // pckey_<public-label>_<unique-key>"; the example's unique part is 32 hex.
  { re: /^pckey_(?=[A-Za-z0-9-]+_[0-9a-f]{32}$)/, issuer: 'pinecone', kind: 'API key', public: false },
  // Google [S78][S89]: API keys start AIza and are 39 characters long.
  { re: /^AIza(?=[0-9A-Za-z_-]{35}$)/, issuer: 'google', kind: 'API key', public: true },
];

// AWS's own documentation uses this ID as its example [S36]. It has never
// been a working key, so it is not one here.
// Resend's and Pinecone's example keys [S92][S95], and the signing key
// Upstash publishes for its local QStash server [S94], are in documentation
// for anyone, so none is a secret.
const DOCUMENTED_EXAMPLES = new Set(['AKIAIOSFODNN7EXAMPLE', ['re', 'c1tpEyD8', 'NKFusih9vKVQknRAQfmFcWCv'].join('_'), ['sig', '7kYjw48mhY7kAjqNGcy6cr29RJ6r'].join('_'), ['pckey', 'devkey', '7f3a9c2e4b1d8f6a0e5c3b9d2a7f4e1c'].join('_')]);

// Private keys in PEM [S76]: PKCS #8 (RFC 7468 section 10), RSA (PKCS #1),
// EC (RFC 5915 section 4), DSA, and OpenSSH's own format. An encrypted PKCS #8
// key ("ENCRYPTED PRIVATE KEY") needs its passphrase, and is not reported.
// A key is its whole block, END line included, with a body of 40 characters
// or more and nothing elided: "MIIE..." is how documentation shows one.
const PEM = /^-----BEGIN (RSA |EC |DSA |OPENSSH |)PRIVATE KEY-----([\s\S]*)-----END \1PRIVATE KEY-----$/;
const pemBody = (body) => { const b = body.replace(/\\n|\s/g, ''); return b.length >= 40 && !/\.\.\.|…/.test(b); };
const PEM_KIND = { '': 'private key (PKCS #8)', 'RSA ': 'RSA private key', 'EC ': 'EC private key', 'DSA ': 'DSA private key', 'OPENSSH ': 'OpenSSH private key' };

// A database URL with a password in it [S77]: "Use of the format
// "user:password" in the userinfo field is deprecated." Not a key: a
// placeholder for the password, a password taken from the environment, or a
// host on this machine or on a container network (one label, such as db),
// which a local default (postgres:postgres) is meant for, or a name kept for
// examples.
const DB_URL = /^(postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?|rediss?|amqps?):\/\/([^\s:/@]*):([^\s@/]+)@([^\s/:?#]+)/;
const DB_ISSUER = { postgres: 'postgres', postgresql: 'postgres', mysql: 'mysql', mariadb: 'mariadb', mongodb: 'mongodb', 'mongodb+srv': 'mongodb', redis: 'redis', rediss: 'redis', amqp: 'amqp', amqps: 'amqp' };
const PLACEHOLDER_PASSWORD = /^(?:password|passwd|pass|pwd|secret|changeme|change-me|change_me|example|dummy|x+|\*+|\.+|<.*>:?|\[.*\]|\{.*\}|\$\{.*\}|\$[A-Za-z_][A-Za-z0-9_]*|%[^%]*%)$/i;
const LOCAL_HOST = /^(?:localhost|127\.\d+\.\d+\.\d+|0\.0\.0\.0|\[::1\]|::1|host\.docker\.internal|[A-Za-z0-9_-]+)$/i;
// Names reserved for documentation and testing [S85]: an example, never a
// server.
const EXAMPLE_HOST = /(?:^|\.)(?:example(?:\.com|\.org|\.net)?|test|invalid|localhost)$/i;

// Supabase's legacy keys are JWTs, told apart by their role claim [S31]:
// anon is public by design, service_role bypasses row-level security. The
// payload is decoded (base64url JSON); the signature is never verified, so
// no secret is needed to tell them apart. Any other JWT is not classified.
const JWT = /^eyJ[A-Za-z0-9_-]+\.eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
const JWT_ROLES = {
  service_role: { issuer: 'supabase', kind: 'service_role JWT', public: false },
  anon: { issuer: 'supabase', kind: 'anon JWT', public: true },
};

function classifyJwt(value) {
  let claims;
  try { claims = JSON.parse(Buffer.from(value.split('.')[1], 'base64url').toString('utf8')); } catch { return null; }
  const k = typeof claims?.role === 'string' ? JWT_ROLES[claims.role] : undefined;
  return k ? { issuer: k.issuer, kind: k.kind, public: k.public, role: claims.role, length: value.length } : null;
}

function classifyDbUrl(value) {
  const m = value.match(DB_URL);
  if (!m) return null;
  const [, scheme, , password, host] = m;
  if (PLACEHOLDER_PASSWORD.test(password) || LOCAL_HOST.test(host) || EXAMPLE_HOST.test(host)) return null;
  return { issuer: DB_ISSUER[scheme.toLowerCase()], kind: 'connection string with a password', public: false, test: false, prefix: `${scheme}://`, length: value.length };
}

export function classify(value) {
  if (typeof value !== 'string') return null;
  if (JWT.test(value)) return classifyJwt(value);
  const pem = value.match(PEM);
  if (pem) return pemBody(pem[2]) ? { issuer: 'private-key', kind: PEM_KIND[pem[1]], public: false, test: false, prefix: `-----BEGIN ${pem[1]}PRIVATE KEY-----`, length: value.length } : null;
  if (DB_URL.test(value)) return classifyDbUrl(value);
  if (DOCUMENTED_EXAMPLES.has(value)) return null;
  for (const k of KEYS) {
    const m = value.match(k.re);
    // Fewer than 12 characters after the prefix (sk_live_x), or one character
    // repeated (sk_test_xxxx, ghp_0000), is how documentation and tests show
    // a key; every documented key is longer.
    if (m && (value.length - m[0].length < 12 || /^(.)\1+$/.test(value.slice(m[0].length)))) return null;
    if (m) {
      return {
        issuer: k.issuer,
        kind: k.kind,
        public: k.public,
        test: /_test_/.test(m[0]),
        prefix: m[0],
        length: value.length,
      };
    }
  }
  return null;
}

// How a finding names an issuer, with its article: "a Stripe", "an AWS".
const ISSUER = {
  stripe: ['a', 'Stripe'], clerk: ['a', 'Clerk'], google: ['a', 'Google'], vercel: ['a', 'Vercel'], resend: ['a', 'Resend'], supabase: ['a', 'Supabase'], anthropic: ['an', 'Anthropic'], openai: ['an', 'OpenAI'],
  upstash: ['an', 'Upstash'], pinecone: ['a', 'Pinecone'], github: ['a', 'GitHub'], aws: ['an', 'AWS'], slack: ['a', 'Slack'], sendgrid: ['a', 'SendGrid'],
  postgres: ['a', 'PostgreSQL'], mysql: ['a', 'MySQL'], mariadb: ['a', 'MariaDB'], mongodb: ['a', 'MongoDB'], redis: ['a', 'Redis'], amqp: ['an', 'AMQP'],
};
export const issuerName = (issuer) => ISSUER[issuer]?.[1] ?? null;

// The issuer a finding names in its extension: the one lib/issuers.js
// decided, or the shape's.
export const issuerOf = (key) => (key.by?.length === 1 ? key.by[0] : key.issuer);

// "a Stripe secret key", "an AWS access key ID", "an RSA private key", "a
// Stripe or Clerk secret key" (a shared shape lib/issuers.js could not
// decide), "a Google API key, in a project that uses the Gemini API (...)".
export function keyPhrase(key) {
  if (key.by?.length > 1) return `a ${key.by.map(issuerName).join(' or ')} ${key.kind}`;
  if (key.gemini) return `a Google API key, in a project that uses the Gemini API (${key.gemini})`;
  const named = ISSUER[issuerOf(key)];
  if (named) return `${named[0]} ${named[1]} ${key.kind}`;
  return `${/^[AEIOU]|^RSA|^EC |^OpenSSH/.test(key.kind) ? 'an' : 'a'} ${key.kind}`;
}

// What replacing a leaked key means for it, to follow "Rotate the key" in a
// finding's message: "with Stripe", "in AWS".
export function rotation(key) {
  if (key.by?.length > 1) return "Rotate the key with whichever issued it, in the Stripe dashboard (API keys, Rotate key) if it is Stripe's or in the Clerk dashboard (API keys) if it is Clerk's";
  if (key.by?.[0] === 'clerk') return 'Replace the key in the Clerk dashboard (API keys)';
  if (key.by?.[0] === 'resend') return 'Rotate the signing secret in Resend (the webhook\'s signing secret, or POST /webhooks/:id/signing-secret/rotate)';
  if (key.issuer === 'resend') return 'Delete the key in Resend (API Keys) and make a new one';
  if (key.issuer === 'upstash') return 'Roll the signing keys in the Upstash console (QStash, Roll signing keys): the next key becomes current and a new next key is made';
  if (key.issuer === 'pinecone') return 'Make a replacement key in Pinecone with the same permissions, move the app to it, then delete the old key';
  if (key.issuer === 'vercel') return 'Revoke the token in Vercel (vercel tokens revoke, or delete it under Account Settings, Tokens) and make a new one';
  if (key.issuer === 'google') return 'Replace the key in the Google Cloud console (with the Gemini API on in the project, an unrestricted key is a Gemini credential) and restrict the new one to the APIs and sites or apps that need it';
  if (key.issuer === 'private-key') return 'Make a new key pair and revoke the old one wherever it is trusted';
  if (key.kind === 'connection string with a password') return `Change the ${issuerName(key.issuer)} password`;
  return `Rotate the key with ${issuerName(key.issuer)}`;
}

// What a reader of the repository can do with the key.
export const misuse = (key) => (key.kind === 'connection string with a password' ? 'can connect to the database as that user' : 'can use the key');

// Every key classify() recognises in a text, in order:
// [{ index, length, value, key }]. value is for the caller's leak guard only
// and must never be written anywhere.
// A candidate starts where no identifier character comes before it, so
// risk_test_... is not read as sk_test_.... A PEM key runs to its END line
// when there is one, so the whole key is kept out of every finding; in a JSON
// string its line breaks are written \n.
const CANDIDATES = new RegExp([
  String.raw`(?<![A-Za-z0-9_])(?:sk_org_|(?:sk|rk|pk)_(?:test|live)_|sb_(?:secret|publishable)_)[A-Za-z0-9_-]+`,
  String.raw`(?<![A-Za-z0-9_])whsec_[A-Za-z0-9+/=_-]{16,}`,
  String.raw`(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]+\.eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+`,
  String.raw`(?<![A-Za-z0-9_-])sk-(?:ant-(?:admin01|api\d\d)|admin|proj|svcacct)-[A-Za-z0-9_-]{20,}`,
  String.raw`(?<![A-Za-z0-9_])(?:(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9_.-]{30,}|github_pat_[A-Za-z0-9_]{40,})`,
  String.raw`(?<![A-Za-z0-9])(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Za-z0-9])`,
  String.raw`(?<![A-Za-z0-9_-])(?:xox[bp]|xapp|xwfp|xoxe\.xapp)-[A-Za-z0-9-]{10,}`,
  String.raw`(?<![A-Za-z0-9_.])SG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}`,
  String.raw`(?<![A-Za-z0-9_-])AIza[0-9A-Za-z_-]{35}(?![0-9A-Za-z_-])`,
  String.raw`(?<![A-Za-z0-9_])vc[piark]_[A-Za-z0-9]+`,
  String.raw`(?<![A-Za-z0-9_])(?:re_[A-Za-z0-9]{8}_[A-Za-z0-9]{24}|sig_[A-Za-z0-9]{28}|pckey_[A-Za-z0-9-]+_[0-9a-f]{32})(?![A-Za-z0-9_])`,
  String.raw`-----BEGIN (?:RSA |EC |DSA |OPENSSH |)PRIVATE KEY-----(?:[\s\S]{0,12000}?-----END (?:RSA |EC |DSA |OPENSSH |)PRIVATE KEY-----)?`,
  String.raw`(?<![A-Za-z0-9+.-])(?:postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?|rediss?|amqps?):\/\/[^\s:/@'"\x60]*:[^\s@/'"\x60]+@[^\s/:?#'"\x60]+`,
].join('|'), 'g');

export function findKeys(text) {
  const out = [];
  for (const m of text.matchAll(CANDIDATES)) {
    const key = classify(m[0]);
    if (key) out.push({ index: m.index, length: m[0].length, value: m[0], key });
  }
  return out;
}

// findKeys over a long text in windows of `size` characters that overlap by
// `overlap`, so no regular expression runs over the whole of a large file
// version. Every key no longer than the overlap lies whole in some window. A
// match that touches a window's inner edge may be a piece of a longer value,
// so it is left to the window that holds it whole; each key is counted once,
// by its position in the text.
export function findKeysWindowed(text, { size = 1024 * 1024, overlap = 8 * 1024 } = {}) {
  if (text.length <= size) return findKeys(text);
  const out = [];
  const seen = new Set();
  for (let start = 0; start < text.length; start += size - overlap) {
    const window = text.slice(start, start + size);
    const last = start + size >= text.length;
    for (const k of findKeys(window)) {
      if ((start > 0 && k.index === 0) || (!last && k.index + k.length === window.length)) continue;
      const index = start + k.index;
      if (seen.has(index)) continue;
      seen.add(index);
      out.push({ ...k, index });
    }
    if (last) break;
  }
  return out;
}

// A value in a variable whose name says whose key it is: classify(), or,
// for a Resend variable, a re_ value of any shape long enough to be a key
// [S92]. The name and the prefix together are the evidence.
export function classifyNamed(value, variable) {
  const found = classify(value);
  if (found || typeof value !== 'string' || !/RESEND/i.test(variable ?? '')) return found;
  const body = value.match(/^re_([A-Za-z0-9_]+)$/)?.[1];
  if (!body || body.length < 12 || /^(.)\1+$/.test(body.replace(/_/g, ''))) return null;
  return { issuer: 'resend', kind: 'API key', public: false, test: false, prefix: 're_', length: value.length };
}

// Values in secret-named variables that their issuers document as not
// secret: a Twilio SID, "a two-letter prefix followed by 32 hexadecimal
// digits" that identifies an account (AC) or an API key (SK) and is sent
// beside its secret, never as it [S93]; and Postmark's test token, which
// "you can do this by passing the POSTMARK_API_TEST value" [S97]. The reason,
// or null.
export function notASecret(value) {
  if (/^(?:AC|SK)[0-9a-f]{32}$/.test(value)) return 'a Twilio SID, an identifier';
  if (value === 'POSTMARK_API_TEST') return "Postmark's documented test token";
  if (DOCUMENTED_EXAMPLES.has(value)) return 'an example its issuer publishes in its documentation';
  return null;
}
