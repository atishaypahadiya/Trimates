// Writes every check's fixture pair and its defects.json from one table, so
// they cannot drift apart (fixtures/CATALOGUE.md, ground rule 4). One directory
// per check, so each pair differs only in its own planted lines and no
// check's fixture carries another check's defects:
//
//   fixtures/<check>/vulnerable/    the check's planted defects
//   fixtures/<check>/clean/         the same tree, each planted line fixed in
//                                   place (same file, same line), nothing else
//   fixtures/<check>/defects.json   where each planted defect and decoy is
//
// Usage: node fixtures/make.js           write everything
//        node fixtures/make.js --check   exit 1 if anything on disk differs, and say so when nothing does
//
// Local only, never installed or deployed. Every secret-shaped value is an
// issuer-documented prefix followed by KERCKHOFFS_FIXTURE_NOT_A_KEY, a value
// an issuer publishes as an example, or plainly not a key (CATALOGUE.md, Secrets).
// Manifests are written as package.fixture.json, which no package tool reads,
// and Supabase directories as supabase.fixture/, which neither the Supabase
// CLI nor Kerckhoffs reads; the fixture test copies the twins to dist/ and
// gives them their real names there (realNames). defects.json uses the real
// names, the paths the scanned copy has.

import { readFileSync, writeFileSync, mkdirSync, rmSync, existsSync, readdirSync, renameSync, realpathSync } from 'node:fs';
import { join, dirname, relative, sep, posix, basename } from 'node:path';
import { createHmac, createHash } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { USERS } from '../scripts/pg-probe.js';
import { HONO_APPS } from './hono.js';
import { FASTIFY_APPS } from './fastify.js';
import { buildLiveHono } from './live-hono.js';
import { buildLiveFastify } from './live-fastify.js';
import { UNSURE } from '../lib/app/weigh.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const MARK = 'KERCKHOFFS_FIXTURE_NOT_A_KEY';
// Sentry's own example DSN (docs.sentry.io, JavaScript Node integrations
// page); Sentry documents DSNs as safe to keep public [S44].
const SENTRY_EXAMPLE_DSN = 'https://examplePublicKey@o0.ingest.sentry.io/0';

const manifest = (name, deps) => JSON.stringify({ name, version: '0.0.0', private: true, description: 'Kerckhoffs fixture. Never installed, never published.', devDependencies: deps }, null, 2) + '\n';

// secret-public-prefix (k11). Each app: a directory, its manifest, optional
// config, and one env file.
// An env row is a plain line, a planted defect (vulnerable and clean lines),
// or a decoy (the same line in both twins, never to be reported).
const PUBLIC_PREFIX_APPS = [
  {
    dir: '', name: 'kerckhoffs-fixture-shop', deps: { vite: '^7.0.0' }, env: '.env',
    // Code that reads k11a's variable, so its fix is guided: a rename alone
    // would break both reads. The clean twin reads it on the server only.
    files: {
      'src/checkout.js': {
        vulnerable: '// Client code: Vite inlines import.meta.env values read here.\nexport const stripeKey = import.meta.env.VITE_STRIPE_SECRET_KEY;\n',
        clean: '// Client code: checkout runs on the server.\nexport const checkout = () => fetch(\'/api/checkout\', { method: \'POST\' });\n',
      },
      'server/checkout.js': {
        vulnerable: 'export const stripeKey = () => process.env.VITE_STRIPE_SECRET_KEY;\n',
        clean: 'export const stripeKey = () => process.env.STRIPE_SECRET_KEY;\n',
      },
    },
    rows: [
      { decoy: 'x11-01', title: 'A URL under the public prefix', line: 'VITE_SUPABASE_URL=http://127.0.0.1:54321' },
      { decoy: 'x11-02', title: 'Supabase publishable key, public by design (SEC-03)', line: `VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_${MARK}` },
      { decoy: 'x11-03', title: 'Stripe publishable key, public by design (SEC-03)', line: `VITE_STRIPE_PUBLISHABLE_KEY=pk_test_${MARK}` },
      { planted: 'k11a', title: 'Stripe secret key under VITE_', severity: 'error', vulnerable: `VITE_STRIPE_SECRET_KEY=sk_test_${MARK}`, clean: `STRIPE_SECRET_KEY=sk_test_${MARK}` },
      { decoy: 'x11-04', title: 'A feature flag under the public prefix', line: 'VITE_ENABLE_NEW_CHECKOUT=true' },
      { decoy: 'x11-05', title: "Sentry DSN, public by Sentry's documentation", line: `VITE_SENTRY_DSN=${SENTRY_EXAMPLE_DSN}` },
      { decoy: 'x11-06', title: 'A secret in an unprefixed variable', line: `SUPABASE_SECRET_KEY=sb_secret_${MARK}` },
      { decoy: 'x11-07', title: 'A commented-out definition', line: `# VITE_SUPABASE_SECRET_KEY=sb_secret_${MARK}` },
      { decoy: 'x11-08', title: "Another framework's prefix, which Vite does not expose", line: `REACT_APP_STRIPE_SECRET_KEY=sk_test_${MARK}` },
      { planted: 'k11b', title: 'A secret by name under VITE_ (value not a known key)', severity: 'warning', vulnerable: `VITE_JWT_SECRET=${MARK}`, clean: `JWT_SECRET=${MARK}` },
      { decoy: 'x11-09', title: 'A name about a password, not holding one', line: 'VITE_PASSWORD_RESET_URL=http://127.0.0.1:5173/reset' },
    ],
  },
  {
    dir: 'frameworks/next', name: 'fixture-next', deps: { next: '^16.0.0' }, env: '.env.local',
    rows: [
      'NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321',
      { decoy: 'x11-10', title: 'Supabase anon key by name (value plainly not a key)', line: `NEXT_PUBLIC_SUPABASE_ANON_KEY=${MARK}` },
      { planted: 'k11c', title: 'Supabase secret key under NEXT_PUBLIC_', severity: 'error', vulnerable: `NEXT_PUBLIC_SUPABASE_SECRET_KEY=sb_secret_${MARK}`, clean: `SUPABASE_SECRET_KEY=sb_secret_${MARK}` },
      { planted: 'k11d', title: 'A service-role key by name under NEXT_PUBLIC_', severity: 'warning', vulnerable: `NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY=${MARK}`, clean: `SUPABASE_SERVICE_ROLE_KEY=${MARK}` },
      { decoy: 'x11-11', title: "Sentry DSN, public by Sentry's documentation", line: `NEXT_PUBLIC_SENTRY_DSN=${SENTRY_EXAMPLE_DSN}` },
      { decoy: 'x11-12', title: 'A feature flag whose name holds a secret token', line: 'NEXT_PUBLIC_ENABLE_PRIVATE_BETA=true' },
      { decoy: 'x11-13', title: 'Stripe publishable key, public by design (SEC-03)', line: `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY=pk_test_${MARK}` },
      { decoy: 'x11-14', title: "Another framework's prefix, which Next.js does not expose", line: `VITE_STRIPE_SECRET_KEY=sk_test_${MARK}` },
    ],
  },
  {
    dir: 'frameworks/create-react-app', name: 'fixture-cra', deps: { 'react-scripts': '^5.0.0' }, env: '.env',
    rows: [
      { decoy: 'x11-15', title: 'Stripe publishable key, public by design (SEC-03)', line: `REACT_APP_STRIPE_PUBLISHABLE_KEY=pk_test_${MARK}` },
      { planted: 'k11e', title: 'Stripe restricted key under REACT_APP_', severity: 'error', vulnerable: `REACT_APP_STRIPE_RESTRICTED_KEY=rk_test_${MARK}`, clean: `STRIPE_RESTRICTED_KEY=rk_test_${MARK}` },
    ],
  },
  {
    dir: 'frameworks/expo', name: 'fixture-expo', deps: { expo: '^54.0.0' }, env: '.env',
    rows: [
      { decoy: 'x11-16', title: 'Supabase publishable key, public by design (SEC-03)', line: `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_${MARK}` },
      { planted: 'k11f', title: 'Stripe secret key under EXPO_PUBLIC_', severity: 'error', vulnerable: `EXPO_PUBLIC_STRIPE_SECRET_KEY=sk_test_${MARK}`, clean: `STRIPE_SECRET_KEY=sk_test_${MARK}` },
    ],
  },
  {
    dir: 'frameworks/vue-cli', name: 'fixture-vue-cli', deps: { '@vue/cli-service': '^5.0.0' }, env: '.env',
    rows: [
      { decoy: 'x11-17', title: 'A feature flag under the public prefix', line: 'VUE_APP_FEATURE_REVIEWS=false' },
      { planted: 'k11g', title: 'Supabase secret key under VUE_APP_', severity: 'error', vulnerable: `VUE_APP_SUPABASE_SECRET_KEY=sb_secret_${MARK}`, clean: `SUPABASE_SECRET_KEY=sb_secret_${MARK}` },
    ],
  },
  {
    dir: 'frameworks/sveltekit', name: 'fixture-sveltekit', deps: { '@sveltejs/kit': '^2.0.0' }, env: '.env',
    rows: [
      { decoy: 'x11-18', title: 'Supabase publishable key, public by design (SEC-03)', line: `PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_${MARK}` },
      { planted: 'k11h', title: 'Stripe secret key under PUBLIC_ (SvelteKit)', severity: 'error', vulnerable: `PUBLIC_STRIPE_SECRET_KEY=sk_test_${MARK}`, clean: `STRIPE_SECRET_KEY=sk_test_${MARK}` },
    ],
  },
  {
    dir: 'frameworks/astro', name: 'fixture-astro', deps: { astro: '^5.0.0' }, env: '.env',
    rows: [
      { decoy: 'x11-19', title: 'A URL under the public prefix', line: 'PUBLIC_SITE_URL=http://127.0.0.1:4321' },
      { planted: 'k11i', title: 'A database password by name under PUBLIC_ (Astro)', severity: 'warning', vulnerable: `PUBLIC_DATABASE_PASSWORD=${MARK}`, clean: `DATABASE_PASSWORD=${MARK}` },
    ],
  },
  {
    dir: 'frameworks/vite-env-prefix', name: 'fixture-vite-env-prefix', deps: { vite: '^7.0.0' }, env: '.env',
    config: { file: 'vite.config.js', text: "// envPrefix replaces the default VITE_: only APP_ variables reach client code.\nexport default {\n  envPrefix: 'APP_',\n};\n" },
    rows: [
      { planted: 'k11j', title: "Stripe secret key under a configured envPrefix ('APP_')", severity: 'error', vulnerable: `APP_STRIPE_SECRET_KEY=sk_test_${MARK}`, clean: `STRIPE_SECRET_KEY=sk_test_${MARK}` },
      { decoy: 'x11-20', title: 'VITE_ in a project whose envPrefix replaces it', line: `VITE_STRIPE_SECRET_KEY=sk_test_${MARK}` },
    ],
    sources: {
      'src/report.js': [
        { decoy: 'x11-27', title: "Another framework's prefix read in code, which this project's Vite does not expose", line: 'export const reportSecret = process.env.NEXT_PUBLIC_REPORT_SECRET;' },
      ],
    },
  },
  {
    dir: 'frameworks/api', name: 'fixture-api', deps: {}, env: '.env',
    rows: [
      { decoy: 'x11-21', title: 'A public-looking prefix in a project no framework reads', line: `PUBLIC_STRIPE_SECRET_KEY=sk_test_${MARK}` },
      { decoy: 'x11-22', title: 'A public-looking prefix in a project no framework reads', line: `NEXT_PUBLIC_SUPABASE_SECRET_KEY=sb_secret_${MARK}` },
    ],
  },
  {
    // No env file at all: the variables are set where the app is deployed,
    // and only the code that reads them says what they are called.
    dir: 'frameworks/next-deployed', name: 'fixture-next-deployed', deps: { next: '^16.0.0' }, env: null,
    sources: {
      'src/server/payouts.ts': [
        '// Server code. The variables are set in the hosting dashboard, not in a file.',
        { planted: 'k11k', title: 'A secret by name under NEXT_PUBLIC_, read in code, with no env file defining it', severity: 'warning', symbol: 'NEXT_PUBLIC_PAYOUTS_SIGNING_SECRET', vulnerable: 'export const signingSecret = () => process.env.NEXT_PUBLIC_PAYOUTS_SIGNING_SECRET;', clean: 'export const signingSecret = () => process.env.PAYOUTS_SIGNING_SECRET;' },
        { decoy: 'x11-24', title: 'A URL under the public prefix, read in code', line: 'export const siteUrl = process.env.NEXT_PUBLIC_SITE_URL;' },
        { decoy: 'x11-25', title: 'An anon key by name, read in code', line: "export const anonKey = process.env['NEXT_PUBLIC_SUPABASE_ANON_KEY'];" },
        { decoy: 'x11-26', title: 'A secret name under the public prefix in a comment, not a read', line: '// process.env.NEXT_PUBLIC_ADMIN_PASSWORD was replaced by a server-only variable.' },
      ],
    },
    rows: [],
  },
  {
    // No manifest: an env file beside no package.json is loaded by no
    // framework, though the Next.js app above it would expose the prefix.
    dir: 'frameworks/next/src', manifest: false, env: '.env',
    rows: [
      { decoy: 'x11-23', title: 'An env file beside no package.json, which no framework loads', line: `NEXT_PUBLIC_STRIPE_SECRET_KEY=sk_test_${MARK}` },
    ],
  },
];

// secret-in-bundle (k10) and source-map-sources. A fake built tree written
// directly: minified bundles, with source maps whose mappings are generated
// here, and server output holding the same secrets as decoys.

// Legacy Supabase JWTs (CATALOGUE.md, Secrets): signed here, HS256, with a secret
// marked as a fixture's. Tracked files hold a placeholder of exactly the
// JWT's length; materialize() swaps the JWT in only in the untracked copy
// under dist/, so nothing JWT-shaped is committed and every column in the
// source maps stays right.
const JWT_SIGNING_SECRET = `${MARK}_jwt_signing_secret`;
const b64u = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
export function fixtureJwt(role) {
  const head = b64u({ alg: 'HS256', typ: 'JWT' });
  const body = b64u({ iss: 'kerckhoffs-fixtures', role });
  return `${head}.${body}.${createHmac('sha256', JWT_SIGNING_SECRET).update(`${head}.${body}`).digest('base64url')}`;
}
const JWT_ROLES = ['service_role', 'anon'];
export const jwtPlaceholder = (role) => `KERCKHOFFS_FIXTURE_JWT_${role.toUpperCase()}_`.padEnd(fixtureJwt(role).length, 'X');

// A Stripe secret key in the live format, for live-key-in-tests (k44), the
// one exception to "never a live-key shape" (docs/decisions.md D7, CATALOGUE.md).
// Tracked files hold a placeholder of the same length; materialize() writes
// the live-shaped value only into the copy under dist/, and the tests that
// make that copy remove it when they are done (liveKeyCopies). The value is
// joined here from parts, so no tracked file holds it whole.
export const fixtureLiveKey = () => ['sk', 'live', MARK].join('_');
export const LIVE_KEY_PLACEHOLDER = 'KERCKHOFFS_STRIPE_LIVE_PLACEHOLDER'.padEnd(fixtureLiveKey().length, 'X');
// Keys of issuers with no test format, in shapes secret scanners match
// (Google's AIza..., Vercel's vcp_...), are held to the same rule as the
// live key: a placeholder of the same length in tracked files, the key only
// in the copy under dist/, removed after the test.
export const fixtureGoogleKey = () => ['AIza', 'Sy', MARK, '12345'].join('');
export const GOOGLE_KEY_PLACEHOLDER = 'KERCKHOFFS_GOOGLE_KEY_PLACEHOLDER'.padEnd(fixtureGoogleKey().length, 'X');
const fixtureGoogleKey2 = () => ['AIza', 'Sy', MARK, '67890'].join('');
export const GOOGLE_KEY_PLACEHOLDER_2 = 'KERCKHOFFS_GOOGLE_KEY_PLACEHOLDE2'.padEnd(fixtureGoogleKey2().length, 'X');
const fixtureVercelToken = () => ['vcp', MARK.replace(/_/g, '')].join('_');
export const VERCEL_TOKEN_PLACEHOLDER = 'KERCKHOFFSVERCELPLACEHOLDER'.padEnd(fixtureVercelToken().length, 'X');
// A Twilio API key SID is an identifier, not a secret, but push protection
// matches its shape, so it is kept out of tracked files the same way.
const fixtureTwilioSid = () => ['SK', '0123456789abcdef'.repeat(2)].join('');
export const TWILIO_SID_PLACEHOLDER = 'KERCKHOFFS_TWILIO_SID_PLACEHOLDER'.padEnd(fixtureTwilioSid().length, 'X');
// Keys known only by the shape of their issuers' examples (Resend's re_,
// Upstash's sig_) or by a documented format (Pinecone's pckey_), and the
// signing key Upstash publishes for local development: the marker is in
// each where the shape leaves room for it.
const fixtureResendKey = () => ['re', 'KRKHOFFS', 'FIXTURENOTAKEY1234567890'].join('_');
export const RESEND_KEY_PLACEHOLDER = 'KERCKHOFFS_RESEND_KEY_PLACEHOLDER'.padEnd(fixtureResendKey().length, 'X');
const fixturePineconeKey = () => ['pckey', 'kerckhoffs-fixture-not-a-key', '0123456789abcdef'.repeat(2)].join('_');
export const PINECONE_KEY_PLACEHOLDER = 'KERCKHOFFS_PINECONE_KEY_PLACEHOLDER'.padEnd(fixturePineconeKey().length, 'X');
const fixtureQstashKey = () => ['sig', 'KERCKHOFFSFIXTURENOTAKEY1234'].join('_');
export const QSTASH_KEY_PLACEHOLDER = 'KERCKHOFFS_QSTASH_KEY_PH'.padEnd(fixtureQstashKey().length, 'X');
const upstashLocalKey = () => ['sig', '7kYjw48mhY7kAjqNGcy6cr29RJ6r'].join('_');
export const QSTASH_EXAMPLE_PLACEHOLDER = 'KERCKHOFFS_QSTASH_EXAMPLE_PH'.padEnd(upstashLocalKey().length, 'X');
export const KEY_PLACEHOLDERS = [[GOOGLE_KEY_PLACEHOLDER, fixtureGoogleKey], [GOOGLE_KEY_PLACEHOLDER_2, fixtureGoogleKey2], [VERCEL_TOKEN_PLACEHOLDER, fixtureVercelToken], [TWILIO_SID_PLACEHOLDER, fixtureTwilioSid], [RESEND_KEY_PLACEHOLDER, fixtureResendKey], [PINECONE_KEY_PLACEHOLDER, fixturePineconeKey], [QSTASH_KEY_PLACEHOLDER, fixtureQstashKey], [QSTASH_EXAMPLE_PLACEHOLDER, upstashLocalKey]];

// Gives a copied twin its real names: package.fixture.json -> package.json,
// package-lock.fixture.json -> package-lock.json, supabase.fixture/ ->
// supabase/. Deepest first, so a renamed directory's contents are found.
// A fixture's .gitignore is stored under another name, so this repository's
// git does not apply it to the fixture's own files.
const REAL_NAMES = { 'requirements.fixture.txt': 'requirements.txt', 'go.fixture.mod': 'go.mod', 'Gemfile.fixture': 'Gemfile', 'composer.fixture.json': 'composer.json', 'package.fixture.json': 'package.json', 'package-lock.fixture.json': 'package-lock.json', 'supabase.fixture': 'supabase', 'firebase.fixture.json': 'firebase.json', 'gitignore.fixture': '.gitignore' };
const stored = (path) => path.replace(/(^|\/)supabase\//, '$1supabase.fixture/').replace(/(^|\/)firebase\.json$/, '$1firebase.fixture.json').replace(/(^|\/)\.gitignore$/, '$1gitignore.fixture');
export function realNames(dir) {
  const entries = readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => REAL_NAMES[e.name] && (e.isFile() || (e.isDirectory() && e.name.endsWith('.fixture'))))
    .sort((a, b) => b.parentPath.length - a.parentPath.length);
  for (const e of entries) renameSync(join(e.parentPath, e.name), join(e.parentPath, REAL_NAMES[e.name]));
}

// Replaces every JWT placeholder under dir with the signed JWT, and the
// live-key placeholder with the live-shaped key. Returns the number replaced.
export function materialize(dir) {
  let n = 0;
  for (const e of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!e.isFile()) continue;
    const p = join(e.parentPath, e.name);
    let text = readFileSync(p, 'utf8');
    let changed = false;
    for (const [placeholder, value] of KEY_PLACEHOLDERS) {
      if (!text.includes(placeholder)) continue;
      n += text.split(placeholder).length - 1;
      text = text.split(placeholder).join(value());
      changed = true;
    }
    if (text.includes(LIVE_KEY_PLACEHOLDER)) {
      n += text.split(LIVE_KEY_PLACEHOLDER).length - 1;
      text = text.split(LIVE_KEY_PLACEHOLDER).join(fixtureLiveKey());
      changed = true;
    }
    for (const role of JWT_ROLES) {
      const ph = jwtPlaceholder(role);
      if (!text.includes(ph)) continue;
      n += text.split(ph).length - 1;
      text = text.split(ph).join(fixtureJwt(role));
      changed = true;
    }
    if (changed) writeFileSync(p, text);
  }
  return n;
}

// Base64 VLQ, written here independently of lib/sourcemap.js, so the test
// checks the decoder against a separate encoder.
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
function vlq(n) {
  let v = n < 0 ? ((-n) << 1) | 1 : n << 1;
  let out = '';
  do {
    let digit = v & 31;
    v >>>= 5;
    if (v > 0) digit |= 32;
    out += B64[digit];
  } while (v > 0);
  return out;
}

export const KEY = {
  sk: `sk_test_${MARK}`,
  rk: `rk_test_${MARK}`,
  pk: `pk_test_${MARK}`,
  sbSecret: `sb_secret_${MARK}`,
  sbPublishable: `sb_publishable_${MARK}`,
  serviceRole: jwtPlaceholder('service_role'),
  anon: jwtPlaceholder('anon'),
};
// The fixtures' build, as far as a fix can change it: the output make.js
// writes is what each app's build would produce, so after a config fix the
// fix test rebuilds a copy with this model instead of a bundler. Vite with
// build.sourcemap false writes no maps and no sourceMappingURL comment.
// Returns the files it changed.
export function rebuild(dir) {
  const changed = [];
  for (const e of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!e.isFile() || !/^vite\.config\.(?:m?[jt]s|cjs)$/.test(e.name)) continue;
    const config = readFileSync(join(e.parentPath, e.name), 'utf8');
    if (!/\bsourcemap\s*:\s*false\b/.test(config)) continue;
    const out = join(e.parentPath, 'dist');
    if (!existsSync(out)) continue;
    for (const f of readdirSync(out, { recursive: true, withFileTypes: true })) {
      if (!f.isFile() || !/\.(?:m?js|css)$/.test(f.name)) continue;
      const p = join(f.parentPath, f.name);
      const text = readFileSync(p, 'utf8');
      const m = text.match(/\n?\/\/# sourceMappingURL=([^\s]+)\s*$/);
      if (!m) continue;
      writeFileSync(p, text.slice(0, m.index) + '\n');
      rmSync(join(f.parentPath, m[1]), { force: true });
      changed.push(p);
    }
  }
  return changed;
}

const both = (v) => ({ vulnerable: v, clean: v });
const twinOf = (v, twin) => (typeof v === 'string' ? v : v[twin]);

// The original sources of the root app. Client code: Vite inlines every
// import.meta.env value it reads.
const SHOP_SOURCES = {
  'src/main.js': both(`import { checkoutKey, publishableKey } from './lib/stripe.js';
import * as supabase from './lib/supabase.js';

const risk_test_level = 3;
export function start() {
  return { checkoutKey, publishableKey, supabase, risk_test_level };
}
`),
  'src/lib/stripe.js': {
    vulnerable: `// Client code: Vite inlines every import.meta.env value read here.
export const publishableKey = import.meta.env.VITE_STRIPE_PUBLISHABLE_KEY;
export const checkoutKey = import.meta.env.VITE_STRIPE_SECRET_KEY;
`,
    clean: `// Client code: Vite inlines every import.meta.env value read here.
export const publishableKey = import.meta.env.VITE_STRIPE_PUBLISHABLE_KEY;
export const checkoutKey = import.meta.env.VITE_STRIPE_PUBLISHABLE_KEY;
`,
  },
  'src/lib/supabase.js': {
    vulnerable: `// Client code: Vite inlines every import.meta.env value read here.
export const url = import.meta.env.VITE_SUPABASE_URL;
export const publicKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
export const legacyAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;
export const adminKey = import.meta.env.VITE_SUPABASE_SECRET_KEY;
export const legacyKey = import.meta.env.VITE_SUPABASE_SERVICE_ROLE_KEY;
`,
    clean: `// Client code: Vite inlines every import.meta.env value read here.
export const url = import.meta.env.VITE_SUPABASE_URL;
export const publicKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
export const legacyAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;
export const adminKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
export const legacyKey = import.meta.env.VITE_SUPABASE_ANON_KEY;
`,
  },
};

const STRIPE = 'src/lib/stripe.js';
const SUPA = 'src/lib/supabase.js';
const MAIN = 'src/main.js';

// Each app: a directory, its manifest, original sources, static files (some
// of them server output holding the same secrets, as decoys), and bundles. A
// bundle is pieces of minified code; a piece with `key` is a key between pre
// and post. A piece with src and at maps, in the source map, to where `at`
// first occurs in that source. Decoy keys come before planted ones, so a
// decoy has the same column in both twins.
const BUNDLE_APPS = [
  {
    dir: '', name: 'kerckhoffs-fixture-shop', deps: { vite: '^7.0.0' },
    sources: SHOP_SOURCES,
    files: {
      'dist/index.html': both(`<!doctype html>
<html>
  <head>
    <script>window.__CONFIG__={stripe:"${KEY.pk}"}</script>
    <script type="module" src="/assets/app-3f9a1c2e.js"></script>
  </head>
  <body><div id="app"></div></body>
</html>
`),
      'dist/assets/app-3f9a1c2e.css': both('body{margin:0}\n'),
      'server/admin.js': both(`// Server code, never bundled for the browser.\nexport const stripeSecretKey = '${KEY.sk}';\n`),
      // The source of truth a fix points at: the env file the build read,
      // and the config that turns source maps on (the clean twin keeps maps
      // but leaves the sources out of them).
      '.env': {
        vulnerable: `VITE_SUPABASE_URL=http://127.0.0.1:54321\nVITE_STRIPE_PUBLISHABLE_KEY=${KEY.pk}\nVITE_STRIPE_SECRET_KEY=${KEY.sk}\nVITE_SUPABASE_PUBLISHABLE_KEY=${KEY.sbPublishable}\nVITE_SUPABASE_ANON_KEY=${KEY.anon}\nVITE_SUPABASE_SECRET_KEY=${KEY.sbSecret}\nVITE_SUPABASE_SERVICE_ROLE_KEY=${KEY.serviceRole}\n`,
        clean: `VITE_SUPABASE_URL=http://127.0.0.1:54321\nVITE_STRIPE_PUBLISHABLE_KEY=${KEY.pk}\nVITE_STRIPE_SECRET_KEY=${KEY.pk}\nVITE_SUPABASE_PUBLISHABLE_KEY=${KEY.sbPublishable}\nVITE_SUPABASE_ANON_KEY=${KEY.anon}\nVITE_SUPABASE_SECRET_KEY=${KEY.sbPublishable}\nVITE_SUPABASE_SERVICE_ROLE_KEY=${KEY.anon}\n`,
      },
      'vite.config.js': {
        vulnerable: 'export default {\n  build: { sourcemap: true },\n};\n',
        clean: 'export default {\n  build: { sourcemap: true, rollupOptions: { output: { sourcemapExcludeSources: true } } },\n};\n',
      },
    },
    fileDecoys: [
      { decoy: 'x10-05', title: 'A Stripe publishable key inlined into served HTML', where: { file: 'dist/index.html', line: 4 } },
      { decoy: 'x10-06', title: 'A secret in server source, which is not build output', where: { file: 'server/admin.js', line: 2 } },
    ],
    bundles: [{
      path: 'dist/assets/app-3f9a1c2e.js',
      map: { sourcesContent: { vulnerable: true, clean: false }, planted: 'k10d', title: 'A served source map embedding the original source', severity: 'warning' },
      pieces: [
        { code: 'var ', src: STRIPE, at: 'export const publishableKey' },
        { pre: 'p="', key: both(KEY.pk), post: '",', src: STRIPE, at: 'publishableKey =', decoy: 'x10-01', title: 'A Stripe publishable key in the bundle' },
        { code: 'u="http://127.0.0.1:54321",', src: SUPA, at: 'url =' },
        { pre: 'k="', key: both(KEY.sbPublishable), post: '",', src: SUPA, at: 'publicKey =', decoy: 'x10-02', title: 'A Supabase publishable key in the bundle' },
        { pre: 'a="', key: both(KEY.anon), post: '",', src: SUPA, at: 'legacyAnonKey =', decoy: 'x10-03', title: 'A Supabase anon JWT in the bundle' },
        { code: 'risk_test_level=3,', src: MAIN, at: 'risk_test_level', decoy: 'x10-04', title: 'An identifier with sk_test_ inside it (risk_test_level)' },
        { pre: 's="', key: { vulnerable: KEY.sk, clean: KEY.pk }, post: '",', src: STRIPE, at: 'checkoutKey =', planted: 'k10a', title: 'A Stripe secret key in a Vite bundle, mapped to its source' },
        { pre: 'd="', key: { vulnerable: KEY.sbSecret, clean: KEY.sbPublishable }, post: '",', src: SUPA, at: 'adminKey =', planted: 'k10b', title: 'A Supabase secret key in a Vite bundle, mapped to its source' },
        { pre: 'l="', key: { vulnerable: KEY.serviceRole, clean: KEY.anon }, post: '";', src: SUPA, at: 'legacyKey =', planted: 'k10c', title: 'A Supabase service_role JWT in a Vite bundle, mapped to its source' },
        { code: 'function t(){return{checkoutKey:s,publishableKey:p,supabase:{url:u,publicKey:k,legacyAnonKey:a,adminKey:d,legacyKey:l},risk_test_level}}export{t as start};', src: MAIN, at: 'export function start' },
      ],
    }],
  },
  {
    dir: 'frameworks/vite-ssr', name: 'fixture-vite-ssr', deps: { vite: '^7.0.0' },
    files: {
      'dist/client/index.html': both('<!doctype html>\n<script type="module" src="/assets/entry-client-8c1d2e3f.js"></script>\n'),
      'dist/server/entry-server.js': both(`const s="${KEY.sk}",d="${KEY.sbSecret}",l="${KEY.serviceRole}";export{s,d,l};\n`),
      '.env': { vulnerable: `VITE_STRIPE_SECRET_KEY=${KEY.sk}\n`, clean: `VITE_STRIPE_PUBLISHABLE_KEY=${KEY.pk}\n` },
      'src/entry-client.js': { vulnerable: 'export const key = import.meta.env.VITE_STRIPE_SECRET_KEY;\n', clean: 'export const key = import.meta.env.VITE_STRIPE_PUBLISHABLE_KEY;\n' },
    },
    fileDecoys: [{ decoy: 'x10-07', title: "The same secrets in Vite's server build (dist/server)", where: { file: 'dist/server/entry-server.js', line: 1 } }],
    bundles: [{ path: 'dist/client/assets/entry-client-8c1d2e3f.js', pieces: [
      { code: 'const c=' },
      { pre: '"', key: { vulnerable: KEY.sk, clean: KEY.pk }, post: '";', planted: 'k10e', title: "A Stripe secret key in Vite's client build (dist/client)" },
      { code: 'export{c as key};' },
    ] }],
  },
  {
    dir: 'frameworks/next', name: 'fixture-next', deps: { next: '^16.0.0' },
    files: {
      '.next/server/app/page.js': both(`exports.k={s:"${KEY.sk}",d:"${KEY.sbSecret}",l:"${KEY.serviceRole}"};\n`),
      '.env.local': { vulnerable: `NEXT_PUBLIC_SUPABASE_SECRET_KEY=${KEY.sbSecret}\n`, clean: `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=${KEY.sbPublishable}\n` },
      'app/page.js': { vulnerable: "'use client';\nexport const key = process.env.NEXT_PUBLIC_SUPABASE_SECRET_KEY;\n", clean: "'use client';\nexport const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;\n" },
      'app/admin/page.js': { vulnerable: "'use client';\nconst admin = process.env['NEXT_PUBLIC_SUPABASE_SECRET_KEY'];\nexport default admin;\n", clean: "'use client';\nexport default null;\n" },
    },
    fileDecoys: [{ decoy: 'x10-08', title: 'The same secrets in Next.js server output (.next/server)', where: { file: '.next/server/app/page.js', line: 1 } }],
    bundles: [{ path: '.next/static/chunks/app/page-5e6f7a8b.js', pieces: [
      { code: '(self.webpackChunk_N_E=self.webpackChunk_N_E||[]).push([[974],{1:function(e,t){t.k=' },
      { pre: '"', key: { vulnerable: KEY.sbSecret, clean: KEY.sbPublishable }, post: '"', planted: 'k10f', title: 'A Supabase secret key in a Next.js client chunk (.next/static)' },
      { code: '}}]);' },
    ] }],
  },
  {
    dir: 'frameworks/create-react-app', name: 'fixture-cra', deps: { 'react-scripts': '^5.0.0' },
    files: {
      'build/index.html': both(`<!doctype html><html><head><title>Shop</title><script>window.STRIPE_KEY="${KEY.pk}"</script></head><body><div id="root"></div><script src="/static/js/main.4d5e6f7a.js"></script></body></html>\n`),
      '.env': { vulnerable: `REACT_APP_STRIPE_SECRET_KEY=${KEY.sk}\n`, clean: `REACT_APP_STRIPE_PUBLISHABLE_KEY=${KEY.pk}\n` },
      'src/index.js': { vulnerable: 'window.k = process.env.REACT_APP_STRIPE_SECRET_KEY;\n', clean: 'window.k = process.env.REACT_APP_STRIPE_PUBLISHABLE_KEY;\n' },
    },
    fileDecoys: [{ decoy: 'x10-09', title: 'A Stripe publishable key filled into build/index.html', where: { file: 'build/index.html', line: 1 } }],
    bundles: [{ path: 'build/static/js/main.4d5e6f7a.js', pieces: [
      { code: '!function(){"use strict";var e=' },
      { pre: '"', key: { vulnerable: KEY.sk, clean: KEY.pk }, post: '";', planted: 'k10g', title: 'A Stripe secret key in a Create React App bundle (build/static)' },
      { code: 'window.k=e}();' },
    ] }],
  },
  {
    dir: 'frameworks/astro', name: 'fixture-astro', deps: { astro: '^5.0.0' },
    files: {
      'dist/server/entry.mjs': both(`const r="${KEY.rk}",d="${KEY.sbSecret}";export{r,d};\n`),
      '.env': { vulnerable: `PUBLIC_STRIPE_RESTRICTED_KEY=${KEY.rk}\n`, clean: `PUBLIC_STRIPE_PUBLISHABLE_KEY=${KEY.pk}\n` },
      'src/pages/checkout.astro': { vulnerable: '---\nconst key = import.meta.env.PUBLIC_STRIPE_RESTRICTED_KEY;\n---\n<script define:vars={{ key }}>window.k = key;</script>\n', clean: '---\nconst key = import.meta.env.PUBLIC_STRIPE_PUBLISHABLE_KEY;\n---\n<script define:vars={{ key }}>window.k = key;</script>\n' },
    },
    fileDecoys: [{ decoy: 'x10-10', title: "The same secrets in Astro's server output (dist/server)", where: { file: 'dist/server/entry.mjs', line: 1 } }],
    bundles: [{ path: 'dist/client/_astro/checkout.B1c2D3e4.js', pieces: [
      { code: 'const e=' },
      { pre: '"', key: { vulnerable: KEY.rk, clean: KEY.pk }, post: '";', planted: 'k10h', title: "A Stripe restricted key in Astro's client output (dist/client)" },
      { code: 'export{e as k};' },
    ] }],
  },
  {
    dir: 'frameworks/sveltekit', name: 'fixture-sveltekit', deps: { '@sveltejs/kit': '^2.0.0' },
    files: {
      '.svelte-kit/output/server/entries/pages/_page.server.js': both(`const l="${KEY.serviceRole}";export{l as key};\n`),
      '.env': { vulnerable: `PUBLIC_SUPABASE_SERVICE_ROLE_KEY=${KEY.serviceRole}\n`, clean: `PUBLIC_SUPABASE_ANON_KEY=${KEY.anon}\n` },
      'src/routes/+page.svelte': { vulnerable: "<script>\n  import { PUBLIC_SUPABASE_SERVICE_ROLE_KEY } from '$env/static/public';\n  export const key = PUBLIC_SUPABASE_SERVICE_ROLE_KEY;\n</script>\n", clean: "<script>\n  import { PUBLIC_SUPABASE_ANON_KEY } from '$env/static/public';\n  export const key = PUBLIC_SUPABASE_ANON_KEY;\n</script>\n" },
    },
    fileDecoys: [{ decoy: 'x10-11', title: "The same JWT in SvelteKit's server output", where: { file: '.svelte-kit/output/server/entries/pages/_page.server.js', line: 1 } }],
    bundles: [{ path: '.svelte-kit/output/client/_app/immutable/nodes/2.Ab12Cd34.js', pieces: [
      { code: 'const e=' },
      { pre: '"', key: { vulnerable: KEY.serviceRole, clean: KEY.anon }, post: '";', planted: 'k10i', title: "A Supabase service_role JWT in SvelteKit's client output" },
      { code: 'export{e as k};' },
    ] }],
  },
  {
    dir: 'frameworks/api', name: 'fixture-api', deps: {},
    files: { 'dist/assets/app.js': both(`const s="${KEY.sk}";export{s};\n`) },
    fileDecoys: [{ decoy: 'x10-12', title: 'Secrets in a dist/ of a project no framework serves', where: { file: 'dist/assets/app.js', line: 1 } }],
    bundles: [],
  },
];

// Where `at` first occurs in a text: 0-based line and column.
function position(text, at) {
  const i = text.indexOf(at);
  if (i < 0) throw new Error(`make.js: ${JSON.stringify(at)} is not in the source`);
  const before = text.slice(0, i);
  return { line: before.split('\n').length - 1, column: i - (before.lastIndexOf('\n') + 1) };
}

function buildBundleCheck({ check, plan, apps }) {
  const files = { vulnerable: {}, clean: {} };
  const defects = [];
  const decoys = [];
  for (const app of apps) {
    const at = (f) => (app.dir ? `${app.dir}/${f}` : f);
    for (const twin of ['vulnerable', 'clean']) {
      files[twin][at('package.fixture.json')] = manifest(app.name, app.deps);
      for (const [f, v] of Object.entries({ ...(app.sources ?? {}), ...app.files })) files[twin][at(f)] = twinOf(v, twin);
    }
    for (const d of app.fileDecoys ?? []) decoys.push({ id: d.decoy, title: d.title, where: { ...d.where, file: at(d.where.file) } });
    for (const b of app.bundles) {
      const sources = [...new Set(b.pieces.filter((x) => x.src).map((x) => x.src))];
      for (const twin of ['vulnerable', 'clean']) {
        let code = '';
        const segments = [];
        for (const piece of b.pieces) {
          const start = code.length;
          if (piece.src) {
            const o = position(twinOf(app.sources[piece.src], twin), piece.at);
            segments.push({ column: start, source: sources.indexOf(piece.src), line: o.line, originalColumn: o.column });
          }
          code += piece.key ? piece.pre + twinOf(piece.key, twin) + piece.post : piece.code;
          if (twin !== 'vulnerable' || !(piece.planted || piece.decoy)) continue;
          const column = start + (piece.key ? piece.pre.length : piece.code.indexOf(piece.at)) + 1;
          const where = [{ file: at(b.path), line: 1, column }];
          if (piece.src && b.map) {
            const o = position(twinOf(app.sources[piece.src], twin), piece.at);
            where.push({ file: at(piece.src), line: o.line + 1, column: o.column + 1 });
          }
          if (piece.planted) defects.push({ id: piece.planted, check, title: piece.title, severity: 'error', where: where.length > 1 ? where : where[0] });
          else decoys.push({ id: piece.decoy, title: piece.title, where: where[0] });
        }
        const name = posix.basename(b.path);
        if (b.map) {
          let prev = { column: 0, source: 0, line: 0, originalColumn: 0 };
          const mappings = segments.map((g) => {
            const s = vlq(g.column - prev.column) + vlq(g.source - prev.source) + vlq(g.line - prev.line) + vlq(g.originalColumn - prev.originalColumn);
            prev = g;
            return s;
          }).join(',');
          const mapPath = `${b.path}.map`;
          const map = {
            version: 3,
            file: name,
            sources: sources.map((src) => posix.relative(posix.dirname(b.path), src)),
            ...(b.map.sourcesContent[twin] ? { sourcesContent: sources.map((src) => twinOf(app.sources[src], twin)) } : {}),
            names: [],
            mappings,
          };
          files[twin][at(mapPath)] = JSON.stringify(map) + '\n';
          code += `\n//# sourceMappingURL=${name}.map`;
          if (twin === 'vulnerable') defects.push({ id: b.map.planted, check: 'source-map-sources', title: b.map.title, severity: b.map.severity, where: { file: at(mapPath) } });
        }
        files[twin][at(b.path)] = code + '\n';
      }
    }
  }
  defects.sort((x, y) => x.id.localeCompare(y.id));
  return { files, defects, decoys };
}

// Pairs written row by row: the row-level security checks. A file is a
// string (the same in both twins), { vulnerable, clean }, or a list of rows,
// each one line:
//   'text'                                      the same in both twins
//   { v, c, planted, title, severity?, with? }  a planted defect: line v in
//                                               the vulnerable twin, c in the
//                                               clean one; it is found at
//                                               this line (after the places
//                                               `with` names, if any)
//   { line, planted, title, severity?, with? }  a planted defect found at a
//                                               line the twins share; its fix
//                                               is a { fixes } row
//                                               left: true where the clean twin is
//                                               still reported, by hand (info)
//   { v, c, fixes }                             a line that differs, fixing
//                                               the defect named
//   { line, decoy, title }                      the same in both twins, and
//                                               never to be reported
//   { line, expected, title, severity }         the same in both twins, and
//                                               reported on both at that
//                                               severity (info): a finding
//                                               the brief explains, which no
//                                               fix removes and no run fails
// Every planted defect has at least one line that differs.
// with: [{ file, find }] adds, before this row's place, the line and column
// where `find` first occurs in that file (app-relative), as k05 needs for a
// key in a bundle.
const SQL_HEADER = '-- Kerckhoffs fixture. Local only, never deployed.';
const SUPABASE_CONFIG = (id, { schemas = ['public', 'graphql_public'], signup = true } = {}) => `# Kerckhoffs fixture. Local only, never deployed.
project_id = "${id}"

[api]
enabled = true
schemas = [${schemas.map((x) => `"${x}"`).join(', ')}]

[auth]
enable_signup = ${signup}
`;

function placeOf(text, find, what) {
  const i = text.indexOf(find);
  if (i < 0) throw new Error(`make.js: ${JSON.stringify(find.slice(0, 30))} is not in ${what}`);
  const before = text.slice(0, i);
  return { line: before.split('\n').length, column: i - (before.lastIndexOf('\n') + 1) + 1 };
}

// The name a stored fixture file has once the pair is materialized:
// package.fixture.json is package.json in the tree a check reads.
const realPath = (path) => { const i = path.lastIndexOf('/') + 1; return path.slice(0, i) + (REAL_NAMES[path.slice(i)] ?? path.slice(i)); };

// live: a pair the live database tests score, not scripts/fixture-test.js,
// so an expected row there may be above info: no static run is failed by it.
function buildRowsCheck({ check, apps, live = false, followed = false }) {
  const files = { vulnerable: {}, clean: {} };
  const defects = [];
  const decoys = [];
  const expected = [];
  const pending = [];
  const fixed = new Set();
  for (const app of apps) {
    const at = (f) => (app.dir ? `${app.dir}/${f}` : f);
    if (app.deps) for (const twin of ['vulnerable', 'clean']) files[twin][at('package.fixture.json')] = manifest(app.name, app.deps);
    for (const [f, spec] of Object.entries(app.files)) {
      if (!Array.isArray(spec)) {
        // { vulnerable, clean } with null for a file one twin does not have.
        for (const twin of ['vulnerable', 'clean']) if (twinOf(spec, twin) !== null) files[twin][stored(at(f))] = twinOf(spec, twin);
        continue;
      }
      const lines = { vulnerable: [], clean: [] };
      spec.forEach((row, i) => {
        const line = i + 1;
        if (typeof row === 'string') { lines.vulnerable.push(row); lines.clean.push(row); return; }
        if (row.expected) {
          if (row.severity !== 'info' && !live) throw new Error(`make.js: ${f}:${line}: expected row ${row.expected} must be info; a finding that fails a run is a planted defect`);
          lines.vulnerable.push(row.line); lines.clean.push(row.line);
          expected.push({ id: row.expected, check: row.check ?? check, title: row.title, severity: row.severity, where: { file: realPath(at(f)), line }, ...(row.probe ? { probe: { project: app.dir || '.', ...row.probe } } : {}) });
          return;
        }
        if (row.decoy) { lines.vulnerable.push(row.line); lines.clean.push(row.line); decoys.push({ id: row.decoy, title: row.title, where: { file: realPath(at(f)), line }, ...(row.probe ? { probe: { project: app.dir || '.', ...row.probe } } : {}) }); return; }
        if (row.fixes) {
          if (row.v === row.c) throw new Error(`make.js: ${f}:${line} fixes ${row.fixes} but does not differ`);
          lines.vulnerable.push(row.v); lines.clean.push(row.c); fixed.add(row.fixes); return;
        }
        if (!row.planted) throw new Error(`make.js: ${f}:${line} is neither a plain row, a decoy, a fix nor a planted defect`);
        if (row.line !== undefined) { lines.vulnerable.push(row.line); lines.clean.push(row.line); }
        else {
          if (row.v === row.c) throw new Error(`make.js: ${f}:${line}: a planted row with v and c the same`);
          lines.vulnerable.push(row.v); lines.clean.push(row.c); fixed.add(row.planted);
        }
        pending.push({ row, place: { file: realPath(at(f)), line }, at, app });
      });
      for (const twin of ['vulnerable', 'clean']) files[twin][stored(at(f))] = lines[twin].join('\n') + '\n';
    }
  }
  for (const { row } of pending) if (!fixed.has(row.planted)) throw new Error(`make.js: ${row.planted} has no line that differs between the twins`);
  for (const id of fixed) if (!pending.some((x) => x.row.planted === id)) throw new Error(`make.js: a fix for ${id}, which is not planted`);
  for (const { row, place, at, app } of pending) {
    const where = (row.with ?? []).map((w) => ({ file: realPath(at(w.file)), ...placeOf(files.vulnerable[stored(at(w.file))], w.find, at(w.file)) }));
    where.push(place);
    defects.push({ id: row.planted, check: row.check ?? check, title: row.title, severity: followed && Object.hasOwn(UNSURE, row.check ?? check) ? 'info' : row.severity ?? 'error', ...(row.left ? { left: true } : {}), where: where.length > 1 ? where : where[0], ...(row.probe ? { probe: { project: app.dir || '.', ...row.probe } } : {}) });
  }
  defects.sort((x, y) => x.id.localeCompare(y.id));
  expected.sort((x, y) => x.id.localeCompare(y.id));
  return { files, defects, decoys, expected };
}

// rls-disabled (k01): one Supabase project. Migrations in the order the CLI
// applies them; tables left open by creation, by a later disable, and by a
// move into public followed by a grant.
const RLS_DISABLED_APPS = [{
  dir: '',
  files: {
    'supabase/config.toml': SUPABASE_CONFIG('kerckhoffs-fixture-rls-disabled'),
    'supabase/migrations/20260101000000_shop.sql': [
      SQL_HEADER,
      'create schema if not exists private;',
      '',
      { line: 'create table public.products (', decoy: 'x01-01', title: 'A table with row-level security on (and a public read policy)', probe: { service: 'postgrest', path: 'public.products', method: 'select', as: 'anonymous', seed: { name: 'mug', price_cents: 100 }, expect: 'allow' } },
      '  id bigint generated always as identity primary key,',
      '  name text not null,',
      '  price_cents integer not null check (price_cents > 0)',
      ');',
      'alter table public.products enable row level security;',
      'create policy "products: anyone reads" on public.products for select to anon, authenticated using (true);',
      '',
      { line: 'create table public.orders (', planted: 'k01a', title: 'orders is created in public and row-level security is never enabled', probe: { service: 'postgrest', path: 'public.orders', method: 'select', as: 'anonymous', seed: { user_id: 'alice', total_cents: 100 } } },
      '  id bigint generated always as identity primary key,',
      '  user_id uuid not null references auth.users (id),',
      '  total_cents integer not null',
      ');',
      { v: '-- orders: row-level security to be added later', c: 'alter table public.orders enable row level security;', fixes: 'k01a' },
      'create policy "orders: owner reads" on public.orders for select to authenticated using ((select auth.uid()) = user_id);',
      '',
      { line: 'create table public.profiles (', decoy: 'x01-02', title: 'Row-level security enabled in a later migration than the create table', probe: { service: 'postgrest', path: 'public.profiles', method: 'select', as: 'anonymous', seed: { id: 'alice', display_name: 'Alice' }, expect: 'deny' } },
      '  id uuid primary key references auth.users (id),',
      '  display_name text',
      ');',
      '',
      { line: 'create table private.audit_log (', decoy: 'x01-03', title: 'No row-level security, in a schema the Data API does not expose', probe: { service: 'postgrest', path: 'private.audit_log', method: 'select', as: 'anonymous', seed: { event: 'signin' }, expect: 'deny' } },
      '  id bigint generated always as identity primary key,',
      '  event text not null',
      ');',
      '',
      { line: 'create table public.job_queue (', decoy: 'x01-04', title: 'No row-level security, but every grant to anon and authenticated revoked', probe: { service: 'postgrest', path: 'public.job_queue', method: 'select', as: 'anonymous', seed: { payload: { job: 'email' } }, expect: 'deny' } },
      '  id bigint generated always as identity primary key,',
      '  payload jsonb not null',
      ');',
      'revoke all on public.job_queue from anon, authenticated;',
      '',
      { line: '-- create table public.scratch_notes (id int);', decoy: 'x01-05', title: 'create table in a comment', probe: { service: 'postgrest', path: 'public.scratch_notes', method: 'select', as: 'anonymous', expect: 'deny' } },
      { line: "select 'create table public.quoted_rows (id int)';", decoy: 'x01-06', title: 'create table in a string', probe: { service: 'postgrest', path: 'public.quoted_rows', method: 'select', as: 'anonymous', expect: 'deny' } },
      { line: 'create function public.make_temp() returns void language sql as $$ create table public.temp_rows (id int) $$;', decoy: 'x01-07', title: 'create table in a function body that is never called', probe: { service: 'postgrest', path: 'public.temp_rows', method: 'select', as: 'anonymous', expect: 'deny' } },
      '',
      { line: 'create table public.legacy_carts (', decoy: 'x01-08', title: 'A table created without row-level security and dropped in a later migration', probe: { service: 'postgrest', path: 'public.legacy_carts', method: 'select', as: 'anonymous', expect: 'deny' } },
      '  id bigint generated always as identity primary key',
      ');',
      '',
      { line: 'create table "public"."Order_Archive" (', decoy: 'x01-09', title: 'A quoted, mixed-case table name with row-level security enabled under the same quoted name', probe: { service: 'postgrest', path: 'public."Order_Archive"', method: 'select', as: 'anonymous', seed: { id: 1 }, expect: 'deny' } },
      '  id bigint primary key',
      ');',
      'alter table "public"."Order_Archive" enable row level security;',
    ],
    'supabase/migrations/20260102000000_coupons.sql': [
      SQL_HEADER,
      'create table public.coupons (',
      '  code text primary key,',
      '  percent_off integer not null',
      ');',
      'alter table public.coupons enable row level security;',
      'create policy "coupons: signed-in users read" on public.coupons for select to authenticated using (true);',
    ],
    'supabase/migrations/20260103000000_profiles_rls.sql': [
      SQL_HEADER,
      'alter table public.profiles enable row level security;',
      'create policy "profiles: owner reads" on public.profiles for select to authenticated using ((select auth.uid()) = id);',
      'drop table public.legacy_carts;',
      'create table private.invoices (',
      '  id bigint generated always as identity primary key,',
      '  user_id uuid not null,',
      '  amount_cents integer not null',
      ');',
    ],
    'supabase/migrations/20260104000000_debug_checkout.sql': [
      SQL_HEADER,
      '-- Checkout kept failing with "permission denied"; looking into it.',
      { v: 'alter table public.coupons disable row level security;', c: '-- (coupons keep row-level security on)', planted: 'k01b', title: 'A later migration disables row-level security on coupons', probe: { service: 'postgrest', path: 'public.coupons', method: 'select', as: 'anonymous', seed: { code: 'TEN', percent_off: 10 } } },
    ],
    'supabase/migrations/20260105000000_invoices.sql': [
      SQL_HEADER,
      'alter table private.invoices set schema public;',
      { line: 'grant select, insert, update on public.invoices to anon, authenticated;', planted: 'k01c', title: 'invoices is moved into public and granted to the API roles with row-level security off', probe: { service: 'postgrest', path: 'public.invoices', method: 'select', as: 'anonymous', seed: { user_id: 'alice', amount_cents: 500 } } },
      { v: '-- invoices: policies come next sprint', c: 'alter table public.invoices enable row level security;', fixes: 'k01c' },
    ],
    'supabase/migrations/notes.sql': [
      '-- Not a migration: the Supabase CLI applies only <digits>_<name>.sql.',
      { line: 'create table public.scratch (id int);', decoy: 'x01-10', title: 'A table in a file the Supabase CLI does not apply', probe: { service: 'postgrest', path: 'public.scratch', method: 'select', as: 'anonymous', expect: 'deny' } },
    ],
  },
}, {
  // A service whose migrations another tool applies, from db/migrations/;
  // its brief says where they are (supabase.migrations).
  dir: 'services/billing',
  files: {
    'kerckhoffs.brief.json': [
      '{',
      '  "brief": 1,',
      '  "supabase": { "migrations": "db/migrations" }',
      '}',
    ],
    'db/migrations/001_payouts.sql': [
      SQL_HEADER,
      { line: 'create table public.payouts (', planted: 'k01d', title: 'payouts has row-level security off, in a migrations directory the brief names (supabase.migrations)', probe: { service: 'postgrest', path: 'public.payouts', method: 'select', as: 'anonymous', migrations: 'db/migrations', seed: { user_id: 'alice', amount_cents: 2500 } } },
      '  id bigint generated always as identity primary key,',
      '  user_id uuid not null references auth.users (id),',
      '  amount_cents integer not null',
      ');',
      { v: '-- payouts: row-level security comes with the admin screen', c: 'alter table public.payouts enable row level security;', fixes: 'k01d' },
    ],
    'db/migrations/002_ledger.sql': [
      SQL_HEADER,
      { line: 'create table public.ledger_entries (', decoy: 'x01-11', title: 'A table with row-level security on, in a migrations directory the brief names', probe: { service: 'postgrest', path: 'public.ledger_entries', method: 'select', as: 'anonymous', migrations: 'db/migrations', seed: { memo: 'opening balance' }, expect: 'deny' } },
      '  id bigint generated always as identity primary key,',
      '  memo text not null',
      ');',
      'alter table public.ledger_entries enable row level security;',
    ],
    'db/seeds/dev.sql': [
      '-- Development seed, run by hand; not in the migrations directory.',
      { line: 'create table public.dev_scratch (id int);', decoy: 'x01-12', title: 'A table in a SQL file beside, not in, the migrations directory the brief names', probe: { service: 'postgrest', path: 'public.dev_scratch', method: 'select', as: 'anonymous', migrations: 'db/migrations', expect: 'deny' } },
    ],
  },
}];

// rls-permissive (k02, k03) and brief-missing: one Supabase project and its
// brief. Every table has row-level security on; the defects are policies
// that let a caller past what the brief declares, and a table the brief
// leaves out.
const OWN = (col) => `((select auth.uid()) = ${col})`;
const RLS_PERMISSIVE_APPS = [{
  dir: '',
  files: {
    'supabase/config.toml': SUPABASE_CONFIG('kerckhoffs-fixture-rls-permissive'),
    'kerckhoffs.brief.json': [
      '{',
      '  "brief": 1,',
      '  "tables": {',
      '    "public.profiles": { "access": "owner", "owner": "id" },',
      '    "public.orders": { "access": "owner", "owner": "user_id" },',
      '    "public.order_items": { "access": "owner", "via": { "column": "order_id", "parent": "public.orders" } },',
      '    "public.invoices": { "access": "owner", "owner": "user_id" },',
      '    "public.notes": { "access": "owner", "owner": "user_id" },',
      '    "public.drafts": { "access": "owner", "owner": "user_id" },',
      '    "public.memberships": { "access": "owner", "owner": "user_id" },',
      '    "public.org_notes": { "access": "tenant", "tenant": "org_id", "members": { "table": "public.memberships", "tenant": "org_id", "user": "user_id" } },',
      '    "public.org_files": { "access": "tenant", "tenant": "org_id", "members": { "table": "public.memberships", "tenant": "org_id", "user": "user_id" } },',
      '    "public.products": { "access": "public-read", "reason": "The catalogue is public." },',
      '    "public.audit_log": { "access": "server", "reason": "Written by the server only; no client reads it." },',
      { v: '', c: '    "public.wishlists": { "access": "owner", "owner": "user_id" },', fixes: 'k02d' },
      '    "public.support_tickets": { "access": "owner", "owner": "user_id" },',
      '    "public.Post": { "access": "owner", "owner": "authorId" },',
      '    "public.posts": { "read": { "access": "public", "reason": "Anyone reads the blog." }, "write": { "access": "owner", "owner": "author_id" } },',
      '    "public.recipes": { "access": "owner", "owner": "user_id", "publicWhen": { "column": "is_public", "equals": true } },',
      '    "public.photos": { "access": "owner", "owner": "user_id", "publicWhen": { "column": "is_public", "equals": true } },',
      '    "public.guestbook": { "access": "public", "reason": "A public guestbook: anyone may sign it and read it." }',
      '  }',
      '}',
    ],
    'supabase/migrations/20260201000000_tables.sql': [
      SQL_HEADER,
      'create table public.profiles (id uuid primary key references auth.users (id), display_name text);',
      'create table public.orders (id bigint generated always as identity primary key, user_id uuid not null references auth.users (id), total_cents integer not null);',
      'create table public.order_items (id bigint generated always as identity primary key, order_id bigint not null references public.orders (id), sku text not null);',
      'create table public.invoices (id bigint generated always as identity primary key, user_id uuid not null, amount_cents integer not null);',
      'create table public.notes (id bigint generated always as identity primary key, user_id uuid not null, body text);',
      'create table public.drafts (id bigint generated always as identity primary key, user_id uuid not null, body text);',
      'create table public.memberships (org_id bigint not null, user_id uuid not null, primary key (org_id, user_id));',
      'create table public.org_notes (id bigint generated always as identity primary key, org_id bigint not null, body text);',
      'create table public.org_files (id bigint generated always as identity primary key, org_id bigint not null, path text not null);',
      'create table public.products (id bigint generated always as identity primary key, name text not null);',
      'create table public.audit_log (id bigint generated always as identity primary key, event text not null);',
      'create table public.guestbook (id bigint generated always as identity primary key, message text not null);',
      'create table public.support_tickets (id bigint generated always as identity primary key, user_id uuid not null, subject text not null);',
      'create table public.posts (id bigint generated always as identity primary key, author_id uuid not null, title text not null);',
      'create table public.recipes (id bigint generated always as identity primary key, user_id uuid not null, title text not null, is_public boolean not null default false);',
      'create table public.photos (id bigint generated always as identity primary key, user_id uuid not null, path text not null, is_public boolean not null default false);',
      { line: 'create table public.wishlists (id bigint generated always as identity primary key, user_id uuid not null, sku text not null);', planted: 'k02d', check: 'brief-missing', severity: 'warning', title: 'wishlists is reachable and the brief does not say who may reach it', probe: { service: 'postgrest', path: 'public.wishlists', method: 'select', as: 'owner', seed: { user_id: 'alice', sku: 'mug' }, expect: { vulnerable: 'allow', clean: 'allow' } } },
      '-- Prisma names a table and its columns as the schema writes them, quoted, so their case is kept.',
      'CREATE TABLE "public"."Post" ("id" TEXT NOT NULL DEFAULT gen_random_uuid()::text, "authorId" UUID NOT NULL, "title" TEXT NOT NULL, CONSTRAINT "Post_pkey" PRIMARY KEY ("id"));',
      'ALTER TABLE "public"."Post" ENABLE ROW LEVEL SECURITY;',
      '',
      ...['profiles', 'orders', 'order_items', 'invoices', 'notes', 'drafts', 'memberships', 'org_notes', 'org_files', 'products', 'audit_log', 'guestbook', 'wishlists', 'support_tickets', 'posts', 'recipes', 'photos'].map((t) => `alter table public.${t} enable row level security;`),
    ],
    'supabase/migrations/20260202000000_policies.sql': [
      SQL_HEADER,
      { v: 'create policy "profiles: read" on public.profiles for select to authenticated using (true);', c: `create policy "profiles: read" on public.profiles for select to authenticated using ${OWN('id')};`, planted: 'k02a', title: 'profiles (owner) is readable by every signed-in user: using (true)', probe: { service: 'postgrest', path: 'public.profiles', method: 'select', as: 'stranger', seed: { id: 'alice', display_name: 'Alice' } } },
      { line: `create policy "profiles: owner updates" on public.profiles for update to authenticated using ${OWN('id')};`, decoy: 'x02-01', title: 'An update policy with an owner USING and no WITH CHECK: the new row is held to USING too', probe: { service: 'postgrest', path: 'public.profiles', method: 'update', as: 'stranger', seed: { id: 'alice', display_name: 'Alice' }, data: { display_name: 'Mallory' }, expect: 'deny' } },
      '',
      { v: 'create policy "orders: read" on public.orders for select to authenticated using (auth.uid() is not null);', c: `create policy "orders: read" on public.orders for select to authenticated using ${OWN('user_id')};`, planted: 'k02b', title: 'orders (owner) is readable by every signed-in user: auth.uid() is not null', probe: { service: 'postgrest', path: 'public.orders', method: 'select', as: 'stranger', seed: { user_id: 'alice', total_cents: 100 } } },
      { v: `create policy "orders: owner updates" on public.orders for update to authenticated using ${OWN('user_id')} with check (true);`, c: `create policy "orders: owner updates" on public.orders for update to authenticated using ${OWN('user_id')} with check ${OWN('user_id')};`, planted: 'k03b', title: 'An owner may update an order into one owned by someone else: with check (true)', probe: { service: 'postgrest', path: 'public.orders', method: 'update', as: 'owner', seed: { user_id: 'alice', total_cents: 100 }, data: { user_id: 'mallory' } } },
      { v: 'create policy "orders: insert" on public.orders for insert to authenticated with check (true);', c: `create policy "orders: insert" on public.orders for insert to authenticated with check ${OWN('user_id')};`, planted: 'k03c', title: 'Any signed-in user may insert an order for anyone: with check (true)', probe: { service: 'postgrest', path: 'public.orders', method: 'insert', as: 'stranger', data: { user_id: 'alice', total_cents: 1 } } },
      { line: 'create policy "orders: owner deletes" on public.orders for delete to authenticated using (auth.uid() = user_id);', decoy: 'x02-02', title: 'The long form auth.uid() = user_id, without (select ...)', probe: { service: 'postgrest', path: 'public.orders', method: 'delete', as: 'stranger', seed: { user_id: 'alice', total_cents: 100 }, expect: 'deny' } },
      '',
      { line: 'create policy "order_items: owner reads" on public.order_items for select to authenticated using (exists (select 1 from public.orders o where o.id = order_id and o.user_id = (select auth.uid())));', decoy: 'x02-03', title: 'A child table scoped through its parent row\'s owner', probe: { service: 'postgrest', path: 'public.order_items', method: 'select', as: 'stranger', seed: [{ table: 'public.orders', row: { id: 1, user_id: 'alice', total_cents: 100 } }, { table: 'public.order_items', row: { id: 1, order_id: 1, sku: 'mug' } }], expect: 'deny' } },
      { v: 'create policy "order_items: insert" on public.order_items for insert to authenticated with check (exists (select 1 from public.orders o where o.id = order_id));', c: 'create policy "order_items: insert" on public.order_items for insert to authenticated with check (exists (select 1 from public.orders o where o.id = order_id and o.user_id = (select auth.uid())));', planted: 'k03a', title: 'Items may be added to any order: the check finds the parent order but not its owner', probe: { service: 'postgrest', path: 'public.order_items', method: 'insert', as: 'stranger', seed: [{ table: 'public.orders', row: { id: 1, user_id: 'alice', total_cents: 100 } }], data: { order_id: 1, sku: 'mug' } } },
      '',
      { v: "create policy \"invoices: read\" on public.invoices for select to authenticated using (user_id = (select auth.uid()) or (auth.jwt() -> 'user_metadata' ->> 'role') = 'admin');", c: 'create policy "invoices: read" on public.invoices for select to authenticated using (user_id = (select auth.uid()));', planted: 'k02c', title: 'Any user who sets user_metadata.role to admin reads every invoice', probe: { service: 'postgrest', path: 'public.invoices', method: 'select', as: 'stranger', claims: { user_metadata: { role: 'admin' } }, seed: { user_id: 'alice', amount_cents: 500 } } },
      { line: 'create policy "invoices: owner inserts" on public.invoices for insert to authenticated with check (auth.uid()::text = user_id::text);', decoy: 'x02-04', title: 'The owner comparison with ::text casts on both sides', probe: { service: 'postgrest', path: 'public.invoices', method: 'insert', as: 'stranger', data: { user_id: 'alice', amount_cents: 1 }, expect: 'deny' } },
      '',
      { line: 'create policy "notes: signed-in" on public.notes for select to authenticated using (true);', decoy: 'x02-05', title: 'A permissive using (true) narrowed by a restrictive owner policy', probe: { service: 'postgrest', path: 'public.notes', method: 'select', as: 'stranger', seed: { user_id: 'alice', body: 'private' }, expect: 'deny' } },
      `create policy "notes: only the owner" on public.notes as restrictive for select to authenticated using ${OWN('user_id')};`,
      '',
      { line: 'create policy "drafts: debug" on public.drafts for all to anon using (true);', decoy: 'x02-06', title: 'A debug policy that a later migration drops', probe: { service: 'postgrest', path: 'public.drafts', method: 'select', as: 'anonymous', seed: { user_id: 'alice', body: 'private' }, expect: 'deny' } },
      `create policy "drafts: owner reads" on public.drafts for select to authenticated using ${OWN('user_id')};`,
      { line: 'create policy "drafts: placeholder" on public.drafts for insert to authenticated;', decoy: 'x02-07', title: 'An insert policy with no WITH CHECK: it lets no row in', probe: { service: 'postgrest', path: 'public.drafts', method: 'insert', as: 'owner', data: { user_id: 'alice', body: 'mine' }, expect: 'deny' } },
      '',
      `create policy "memberships: own" on public.memberships for select to authenticated using ${OWN('user_id')};`,
      { v: 'create policy "org_files: members read" on public.org_files for select to authenticated using (exists (select 1 from memberships m where m.org_id = org_id and m.user_id = auth.uid()));', c: 'create policy "org_files: members read" on public.org_files for select to authenticated using (exists (select 1 from memberships m where m.org_id = org_files.org_id and m.user_id = auth.uid()));', planted: 'k02e', title: 'Any member of any org reads every file: inside the subquery the bare org_id is memberships.org_id, compared with itself', probe: { service: 'postgrest', path: 'public.org_files', method: 'select', as: 'stranger', seed: [{ table: 'public.memberships', row: { org_id: 1, user_id: 'mallory' } }, { table: 'public.org_files', row: { id: 1, org_id: 2, path: 'board.pdf' } }] } },
      { line: 'create policy "org_files: members add" on public.org_files for insert to authenticated with check (exists (select 1 from public.memberships as m where org_files.org_id = m.org_id and m.user_id = (select auth.uid())));', decoy: 'x02-13', title: 'The same membership subquery written correctly: the inner table aliased, the outer column qualified with its table', probe: { service: 'postgrest', path: 'public.org_files', method: 'insert', as: 'stranger', seed: [{ table: 'public.memberships', row: { org_id: 1, user_id: 'mallory' } }], data: { org_id: 2, path: 'planted.pdf' }, expect: 'deny' } },
      { line: 'create policy "org_notes: members" on public.org_notes for all to authenticated using (exists (select 1 from public.memberships m where m.org_id = org_notes.org_id and m.user_id = (select auth.uid())));', decoy: 'x02-08', title: 'A tenant table scoped by membership', probe: { service: 'postgrest', path: 'public.org_notes', method: 'select', as: 'stranger', seed: [{ table: 'public.memberships', row: { org_id: 1, user_id: 'mallory' } }, { table: 'public.org_notes', row: { id: 1, org_id: 2, body: 'minutes' } }], expect: 'deny' } },
      '',
      { line: 'create policy "products: anyone reads" on public.products for select to anon, authenticated using (true);', decoy: 'x02-09', title: 'A public-read table read with using (true)', probe: { service: 'postgrest', path: 'public.products', method: 'select', as: 'anonymous', seed: { name: 'mug' }, expect: 'allow' } },
      { line: 'create policy "products: server writes" on public.products for all to service_role using (true);', decoy: 'x02-10', title: 'using (true) for service_role, which no client holds', probe: { service: 'postgrest', path: 'public.products', method: 'insert', as: 'anonymous', data: { name: 'free mug' }, expect: 'deny' } },
      '',
      { line: 'create policy "guestbook: anyone reads" on public.guestbook for select to anon, authenticated using (true);', decoy: 'x02-11', title: 'A table the brief declares public, with a reason', probe: { service: 'postgrest', path: 'public.guestbook', method: 'select', as: 'anonymous', seed: { message: 'hello' }, expect: 'allow' } },
      'create policy "guestbook: anyone signs" on public.guestbook for insert to anon, authenticated with check (true);',
      '',
      `create policy "wishlists: owner" on public.wishlists for all to authenticated using ${OWN('user_id')};`,
      '',
      `create policy "support_tickets: owner reads" on public.support_tickets for select to authenticated using ${OWN('user_id')};`,
      { line: "create policy \"support_tickets: enterprise plan reads all\" on public.support_tickets for select to authenticated using (exists (select 1 from auth.users as u where u.id = (select auth.uid()) and (u.raw_user_meta_data ->> 'plan') = 'enterprise'));", decoy: 'x02-14', title: 'A policy that reads auth.users, which no client role can read: every select it guards errors, the owner\'s own included (a note, not a finding)', probe: { service: 'postgrest', path: 'public.support_tickets', method: 'select', as: 'owner', seed: { user_id: 'alice', subject: 'Invoice question' }, expect: 'deny' } },
      '',
      { v: 'create policy "Post: read" on public."Post" for select to authenticated using (auth.uid() is not null);', c: 'create policy "Post: read" on public."Post" for select to authenticated using ((select auth.uid()) = "authorId");', planted: 'k02f', title: 'A Prisma table, quoted camelCase names declared as Postgres stores them (Post, authorId): every signed-in user reads every post', probe: { service: 'postgrest', path: 'public.Post', method: 'select', as: 'stranger', seed: { authorId: 'alice', title: 'Draft' } } },
      { line: 'create policy "Post: author edits" on public."Post" for update to authenticated using ((select auth.uid()) = "authorId") with check ((select auth.uid()) = "authorId");', decoy: 'x02-15', title: 'The quoted camelCase owner column, compared with the caller: judged against the brief\'s authorId, case kept', probe: { service: 'postgrest', path: 'public.Post', method: 'update', as: 'stranger', seed: { authorId: 'alice', title: 'Draft' }, data: { title: 'Defaced' }, expect: 'deny' } },
      '',
      { line: 'create policy "posts: anyone reads" on public.posts for select to anon, authenticated using (true);', decoy: 'x02-16', title: 'A table whose brief declares reads public and writes owner, read with using (true): judged against the read half', probe: { service: 'postgrest', path: 'public.posts', method: 'select', as: 'anonymous', seed: { author_id: 'alice', title: 'Hello' }, expect: 'allow' } },
      { v: 'create policy "posts: members edit" on public.posts for all to authenticated using (true) with check (true);', c: `create policy "posts: members edit" on public.posts for all to authenticated using ${OWN('author_id')} with check ${OWN('author_id')};`, planted: 'k02g', title: 'posts declares reads public and writes owner (author_id): a for all policy using (true) lets every signed-in user insert, update and delete every post', probe: { service: 'postgrest', path: 'public.posts', method: 'update', as: 'stranger', seed: { author_id: 'alice', title: 'Hello' }, data: { title: 'Defaced' } } },
      '',
      { line: 'create policy "recipes: public or own" on public.recipes for select to anon, authenticated using (is_public = true or (select auth.uid()) = user_id);', decoy: 'x02-17', title: 'Public rows by a flag, or the owner\'s own: the brief\'s publicWhen (is_public = true) OR-ed with the owner column', probe: { service: 'postgrest', path: 'public.recipes', method: 'select', as: 'anonymous', seed: { user_id: 'alice', title: 'Soup', is_public: false }, expect: 'deny' } },
      `create policy "recipes: owner adds" on public.recipes for insert to authenticated with check ${OWN('user_id')};`,
      { v: 'create policy "recipes: edit" on public.recipes for update to authenticated using (is_public = true or (select auth.uid()) = user_id);', c: `create policy "recipes: edit" on public.recipes for update to authenticated using ${OWN('user_id')};`, planted: 'k02i', title: 'recipes is public to read where is_public = true; the update policy lets that flag through too, so any signed-in user edits every public recipe', probe: { service: 'postgrest', path: 'public.recipes', method: 'update', as: 'stranger', seed: { user_id: 'alice', title: 'Soup', is_public: true }, data: { title: 'Defaced' } } },
      { v: 'create policy "photos: read" on public.photos for select to anon, authenticated using (is_public is not null);', c: 'create policy "photos: read" on public.photos for select to anon, authenticated using (is_public or (select auth.uid()) = user_id);', planted: 'k02h', title: 'photos is public to read where is_public = true; is_public is not null holds for every row, so anyone reads the private ones', probe: { service: 'postgrest', path: 'public.photos', method: 'select', as: 'anonymous', seed: { user_id: 'alice', path: 'me.jpg', is_public: false } } },
      { line: '-- public.audit_log: no policies; the server writes it with the secret key.', decoy: 'x02-12', title: 'A server-only table with row-level security on and no policies', probe: { service: 'postgrest', path: 'public.audit_log', method: 'select', as: 'stranger', seed: { event: 'refund' }, expect: 'deny' } },
    ],
    'supabase/migrations/20260203000000_cleanup.sql': [
      SQL_HEADER,
      'drop policy "drafts: debug" on public.drafts;',
    ],
  },
}, {
  // k02j to k02l, x02-18, x02-19: Supabase Storage buckets, a project of
  // their own. Policies on storage.objects are judged bucket by bucket
  // against the brief's supabase.buckets; a bucket created public serves
  // its files by URL whatever they say.
  dir: 'apps/media',
  files: {
    'supabase/config.toml': SUPABASE_CONFIG('kerckhoffs-fixture-rls-permissive-media'),
    'kerckhoffs.brief.json': [
      '{',
      '  "brief": 1,',
      '  "supabase": {',
      '    "buckets": {',
      { v: '', c: '      "exports": { "access": "server", "reason": "Reports the server writes and emails; no client reaches them." },', fixes: 'k02l' },
      '      "avatars": { "access": "owner", "folder": 1 },',
      '      "invoices": { "access": "owner", "owner": "owner_id" }',
      '    }',
      '  }',
      '}',
    ],
    'supabase/migrations/20260301000000_storage.sql': [
      SQL_HEADER,
      "insert into storage.buckets (id, name, public) values ('avatars', 'avatars', false);",
      { v: "insert into storage.buckets (id, name, public) values ('invoices', 'invoices', true);", c: "insert into storage.buckets (id, name, public) values ('invoices', 'invoices', false);", planted: 'k02k', title: 'The invoices bucket, declared owner, is created public: the Storage server serves every invoice by URL to anyone, whatever the policies say (the probe reads the flag it serves by)', probe: { service: 'postgrest', path: 'storage.buckets', method: 'select', as: 'service', match: { id: 'invoices', public: true } } },
      { line: "insert into storage.buckets (id, name) values ('exports', 'exports');", planted: 'k02l', check: 'brief-missing', severity: 'warning', title: 'The exports bucket is reachable through the Storage API and the brief does not say who may reach it', probe: { service: 'postgrest', path: 'storage.buckets', method: 'select', as: 'service', match: { id: 'exports' }, expect: { vulnerable: 'allow', clean: 'allow' } } },
      '',
      { v: "create policy \"avatars: read\" on storage.objects for select to authenticated using (bucket_id = 'avatars');", c: "create policy \"avatars: read\" on storage.objects for select to authenticated using (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);", planted: 'k02j', title: 'avatars (owner, by the first folder) has a select policy that tests only the bucket: every signed-in user reads every avatar', probe: { service: 'postgrest', path: 'storage.objects', method: 'select', as: 'stranger', seed: [{ table: 'storage.objects', row: { bucket_id: 'avatars', name: 'alice/avatar.png', owner_id: 'alice' } }] } },
      { line: "create policy \"avatars: upload own\" on storage.objects for insert to authenticated with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);", decoy: 'x02-19', title: 'An upload policy scoped to the first folder of the path, the brief\'s owner folder', probe: { service: 'postgrest', path: 'storage.objects', method: 'insert', as: 'stranger', data: { bucket_id: 'avatars', name: 'alice/planted.png', owner_id: 'mallory' }, expect: 'deny' } },
      { line: "create policy \"invoices: own\" on storage.objects for select to authenticated using (bucket_id = 'invoices' and owner_id = (select auth.uid())::text);", decoy: 'x02-18', title: 'A select policy scoped to the uploader column owner_id, the brief\'s owner column for the bucket', probe: { service: 'postgrest', path: 'storage.objects', method: 'select', as: 'stranger', seed: [{ table: 'storage.objects', row: { bucket_id: 'invoices', name: 'march.pdf', owner_id: 'alice' } }], expect: 'deny' } },
    ],
  },
}, {
  // k02m to k02r, x02-20: conditions Kerckhoffs cannot evaluate (a function
  // call, a restrictive policy it cannot judge), a project of their own.
  // Can't verify: a warning where the brief says no client may (server, a
  // public-read table's writes), info on an owner table, where the
  // condition may scope it right; an open branch beside one is still open.
  // private.staff, read through a security definer function, holds alice:
  // the probes show what the condition really admits.
  dir: 'apps/backoffice',
  files: {
    'supabase/config.toml': SUPABASE_CONFIG('kerckhoffs-fixture-rls-permissive-backoffice'),
    'kerckhoffs.brief.json': [
      '{',
      '  "brief": 1,',
      '  "tables": {',
      '    "public.payouts": { "access": "server", "reason": "Payout runs are made by the payments job with the secret key." },',
      '    "public.ledger": { "access": "server", "reason": "Entries are written and reconciled by the server only." },',
      '    "public.announcements": { "access": "public-read", "reason": "Shown on the public status page." },',
      '    "public.notes": { "access": "owner", "owner": "user_id" },',
      '    "public.memos": { "access": "owner", "owner": "user_id" },',
      '    "public.tickets": { "access": "owner", "owner": "user_id" },',
      '    "public.profiles": { "access": "owner", "owner": "user_id" }',
      '  }',
      '}',
    ],
    'supabase/migrations/20260401000000_backoffice.sql': [
      SQL_HEADER,
      'create schema private;',
      'grant usage on schema private to anon, authenticated;',
      'create table private.staff (user_id uuid primary key);',
      "create function private.is_staff() returns boolean language sql stable security definer set search_path = '' as $$ select exists (select 1 from private.staff where user_id = auth.uid()) $$;",
      'create function private.can_see(owner uuid) returns boolean language sql stable as $$ select owner = auth.uid() $$;',
      'create function private.anyone() returns boolean language sql stable as $$ select true $$;',
      '',
      'create table public.payouts (id bigint primary key, user_id uuid not null, amount_cents bigint not null);',
      'alter table public.payouts enable row level security;',
      { v: 'create policy "payouts: staff" on public.payouts for select to authenticated using (private.is_staff());', c: '-- payouts: read by the payments job only.', planted: 'k02m', check: 'rls-permissive', severity: 'warning', title: 'payouts is declared server, and a select policy admits clients when private.is_staff(), a condition Kerckhoffs cannot evaluate: the brief or the policy is wrong (staff are clients)', probe: { service: 'postgrest', path: 'public.payouts', method: 'select', as: 'owner', seed: [{ table: 'private.staff', row: { user_id: 'alice' } }, { table: 'public.payouts', row: { id: 1, user_id: 'mallory', amount_cents: 5000 } }] } },
      '',
      'create table public.ledger (id bigint primary key, memo text);',
      'alter table public.ledger enable row level security;',
      { v: 'create policy "ledger: staff" on public.ledger for select to authenticated using (private.is_staff() or true);', c: '-- ledger: read by the server only.', planted: 'k02o', title: 'ledger is declared server, and its select policy is private.is_staff() or true: the open branch admits every signed-in user, whatever the function says', probe: { service: 'postgrest', path: 'public.ledger', method: 'select', as: 'stranger', seed: [{ table: 'public.ledger', row: { id: 1, memo: 'q3 close' } }] } },
      '',
      'create table public.announcements (id bigint primary key, body text not null);',
      'alter table public.announcements enable row level security;',
      'create policy "announcements: read" on public.announcements for select to anon, authenticated using (true);',
      { v: 'create policy "announcements: post" on public.announcements for insert to authenticated with check (private.is_staff());', c: '-- announcements: posted by the server only.', planted: 'k02n', check: 'rls-permissive', severity: 'warning', title: 'announcements is declared public-read (no client writes), and an insert policy admits clients when private.is_staff(), a condition Kerckhoffs cannot evaluate: the brief or the policy is wrong', probe: { service: 'postgrest', path: 'public.announcements', method: 'insert', as: 'owner', seed: [{ table: 'private.staff', row: { user_id: 'alice' } }], data: { id: 7, body: 'maintenance tonight' } } },
      '',
      'create table public.notes (id bigint primary key, user_id uuid not null, body text);',
      'alter table public.notes enable row level security;',
      { line: 'create policy "notes: own" on public.notes for select to authenticated using (private.can_see(user_id));', expected: 'k02p', severity: 'info', title: 'Can\'t verify: a select policy on an owner table that calls private.can_see(user_id), which is owner-scoped: info on both twins, and Postgres denies the stranger', probe: { service: 'postgrest', path: 'public.notes', method: 'select', as: 'stranger', seed: [{ table: 'public.notes', row: { id: 1, user_id: 'alice', body: 'mine' } }], expect: 'deny' } },
      '',
      'create table public.memos (id bigint primary key, user_id uuid not null, body text);',
      'alter table public.memos enable row level security;',
      { line: 'create policy "memos: own" on public.memos for select to authenticated using (private.anyone());', expected: 'k02q', severity: 'info', title: 'Can\'t verify: a select policy on an owner table that calls private.anyone(), which returns true: info, not an error, the cost written down (Postgres lets the stranger read)', probe: { service: 'postgrest', path: 'public.memos', method: 'select', as: 'stranger', seed: [{ table: 'public.memos', row: { id: 1, user_id: 'alice', body: 'mine' } }], expect: 'allow' } },
      '',
      'create table public.tickets (id bigint primary key, user_id uuid not null, subject text);',
      'alter table public.tickets enable row level security;',
      'create policy "tickets: read" on public.tickets for select to authenticated using (true);',
      { line: 'create policy "tickets: staff only" on public.tickets as restrictive for select to authenticated using (private.is_staff());', expected: 'k02r', severity: 'info', title: 'Can\'t verify: an open select policy on an owner table narrowed by a restrictive one Kerckhoffs cannot evaluate, which Postgres ands in: info, not an error (Postgres denies the stranger)', probe: { service: 'postgrest', path: 'public.tickets', method: 'select', as: 'stranger', seed: [{ table: 'public.tickets', row: { id: 1, user_id: 'alice', subject: 'refund' } }], expect: 'deny' } },
      '',
      'create table public.profiles (id bigint primary key, user_id uuid not null, name text);',
      'alter table public.profiles enable row level security;',
      { line: 'create policy "profiles: own" on public.profiles for select to authenticated using ((select auth.uid()) = user_id);', decoy: 'x02-20', title: 'An owner-scoped select policy in a project whose other tables have conditions Kerckhoffs cannot evaluate: nothing on this table', probe: { service: 'postgrest', path: 'public.profiles', method: 'select', as: 'stranger', seed: [{ table: 'public.profiles', row: { id: 1, user_id: 'alice', name: 'Alice' } }], expect: 'deny' } },
    ],
  },
}];

// public-key-open-table (k05): three apps, each with a Supabase project
// beside it. The root shop ships a publishable key; the admin app ships the
// legacy anon JWT; the worker has a key only in server output. A finding
// needs the key in client output and a table that key opens.
const SHOP_KEY_FILE = 'dist/assets/app-7c1e9a4b.js';
const ADMIN_KEY_FILE = 'dist/assets/admin-5d2f8e1c.js';
const SHOP_KEY = { file: SHOP_KEY_FILE, find: 'sb_publishable_' };
const PUBLIC_KEY_APPS = [
  {
    dir: '', name: 'kerckhoffs-fixture-k05-shop', deps: { vite: '^7.0.0' },
    files: {
      'dist/index.html': '<!doctype html>\n<html>\n  <head><script type="module" src="/assets/app-7c1e9a4b.js"></script></head>\n  <body><div id="app"></div></body>\n</html>\n',
      [SHOP_KEY_FILE]: `const SUPABASE_URL="http://127.0.0.1:54321";const SUPABASE_KEY="${KEY.sbPublishable}";export function client(){return createClient(SUPABASE_URL,SUPABASE_KEY)}\n`,
      'supabase/config.toml': SUPABASE_CONFIG('kerckhoffs-fixture-k05-shop'),
      'kerckhoffs.brief.json': JSON.stringify({ brief: 1, tables: {
        'public.orders': { access: 'owner', owner: 'user_id' },
        'public.profiles': { access: 'owner', owner: 'id' },
        'public.products': { access: 'public-read', reason: 'The catalogue is public.' },
        'public.job_queue': { access: 'server', reason: 'Jobs are queued and run by the server.' },
      } }, null, 2) + '\n',
      'supabase/migrations/20260301000000_shop.sql': [
        SQL_HEADER,
        { line: 'create table public.orders (id bigint generated always as identity primary key, user_id uuid not null, total_cents integer not null);', planted: 'k05a', with: [SHOP_KEY], title: 'The shop ships its publishable key, and orders has row-level security off' },
        { v: '-- orders: row-level security to follow', c: 'alter table public.orders enable row level security;', fixes: 'k05a' },
        'create policy "orders: owner reads" on public.orders for select to authenticated using ((select auth.uid()) = user_id);',
        '',
        'create table public.profiles (id uuid primary key, display_name text);',
        'alter table public.profiles enable row level security;',
        { v: 'create policy "profiles: read" on public.profiles for select to anon using (true);', c: 'create policy "profiles: read" on public.profiles for select to authenticated using ((select auth.uid()) = id);', planted: 'k05b', with: [SHOP_KEY], title: 'The publishable key reads every profile: select to anon using (true) on a table the brief declares owner' },
        '',
        { line: 'create table public.products (id bigint generated always as identity primary key, name text not null);', decoy: 'x05-01', title: 'A public-read table that the key reads, as the brief allows' },
        'alter table public.products enable row level security;',
        'create policy "products: anyone reads" on public.products for select to anon, authenticated using (true);',
        '',
        { line: 'create table public.job_queue (id bigint generated always as identity primary key, payload jsonb not null);', decoy: 'x05-02', title: 'Row-level security off, but every grant to anon and authenticated revoked' },
        'revoke all on public.job_queue from anon, authenticated;',
        '',
        'create schema private;',
        { line: 'create table private.audit_log (id bigint generated always as identity primary key, event text not null);', decoy: 'x05-03', title: 'Row-level security off in a schema the Data API does not expose' },
      ],
    },
  },
  {
    dir: 'apps/admin', name: 'kerckhoffs-fixture-k05-admin', deps: { vite: '^7.0.0' },
    files: {
      [ADMIN_KEY_FILE]: `const SUPABASE_ANON_KEY="${jwtPlaceholder('anon')}";export const key=SUPABASE_ANON_KEY;\n`,
      'supabase/config.toml': SUPABASE_CONFIG('kerckhoffs-fixture-k05-admin', { signup: false }),
      'supabase/migrations/20260301000000_admin.sql': [
        SQL_HEADER,
        { line: 'create table public.admin_notes (id bigint generated always as identity primary key, body text not null);', planted: 'k05c', with: [{ file: ADMIN_KEY_FILE, find: 'KERCKHOFFS_FIXTURE_JWT_ANON_' }], title: 'The admin app ships the legacy anon JWT, and admin_notes has row-level security off' },
        { v: '-- admin_notes: row-level security to follow', c: 'alter table public.admin_notes enable row level security;', fixes: 'k05c' },
      ],
    },
  },
  {
    dir: 'apps/worker', name: 'kerckhoffs-fixture-k05-worker', deps: { next: '^16.0.0' },
    files: {
      '.next/static/chunks/main-9b3d7f2a.js': 'export function main(){return fetch("/api/jobs")}\n',
      '.next/server/app/page.js': `const SUPABASE_KEY="${KEY.sbPublishable}";export default SUPABASE_KEY;\n`,
      'supabase/config.toml': SUPABASE_CONFIG('kerckhoffs-fixture-k05-worker'),
      'supabase/migrations/20260301000000_jobs.sql': [
        SQL_HEADER,
        { line: 'create table public.jobs (id bigint generated always as identity primary key, payload jsonb not null);', decoy: 'x05-04', title: 'Row-level security off, but the app has its key only in server output (.next/server), which is not served' },
      ],
    },
  },
];

// Firebase (k04): firebase-open-rules and firebase-rules-permissive. Each
// app is a directory under apps/ with its own firebase.json (stored as
// firebase.fixture.json, renamed in the scanned copy like the manifests),
// rules files, brief and the client code a guided fix points at. Rules
// text follows the rules language as Firebase documents it [S60][S61][S62].
// Test-mode dates are fixed (2099 open, 2020 expired) so the fixtures do not
// change meaning as time passes.
//
// probe: the request the emulator check (scripts/emulator-check.js) makes
// for the row: { service, path, method, as, seed?, data?, expect? }. as is
// anonymous, stranger (signed in, not the owner), anonymous-sign-in, admin
// (signed in, with the custom claim admin: true), unverified-email (signed
// in with an address at example.com that is not verified) or
// owner; seed is the stored document (or node) before the request, data
// what a write sends. A planted row's request must be allowed on the
// vulnerable twin and denied on the clean one; a decoy's must give expect
// on both.
const RULES_HEADER = '// Kerckhoffs fixture. Local only, never deployed.';
const FIREBASE_JSON = (services) => JSON.stringify(Object.fromEntries(services.map((s) => [s, { rules: { firestore: 'firestore.rules', database: 'database.rules.json', storage: 'storage.rules' }[s] }])), null, 2) + '\n';
const FIREBASE_DEPS = { firebase: '^12.0.0' };
const ALICE = { owner: 'alice' };

const FIREBASE_OPEN_APPS = [
  {
    dir: 'apps/shop', name: 'kerckhoffs-fixture-k04-shop', deps: FIREBASE_DEPS,
    files: {
      'firebase.json': FIREBASE_JSON(['firestore', 'database', 'storage']),
      'kerckhoffs.brief.json': JSON.stringify({ brief: 1, firestore: {
        'users/{userId}': { access: 'owner', owner: '{userId}' },
        'orders/{orderId}': { access: 'owner', owner: 'owner' },
        'products/{productId}': { access: 'public-read', reason: 'The catalogue is public.' },
        'announcements/{id}': { access: 'signed-in-read', reason: 'Shown to every signed-in user.' },
        'notes/{noteId}': { access: 'owner', owner: 'owner' },
      }, storage: {
        'avatars/{userId}/{fileName}': { access: 'owner', owner: '{userId}' },
        'public/{allPaths=**}': { access: 'public-read', reason: 'Marketing images.' },
      }, database: {
        'profiles/$uid': { access: 'owner', owner: '$uid' },
        leaderboard: { access: 'public-read', reason: 'Shown on the home page.' },
      } }, null, 2) + '\n',
      'src/db.js': [
        RULES_HEADER.replace('Local only', 'Client code. Local only'),
        "import { doc, getDoc, collection, query, where, getDocs } from 'firebase/firestore';",
        "export const profile = (db, uid) => getDoc(doc(db, 'users', uid));",
        "export const myOrders = (db, uid) => getDocs(query(collection(db, 'orders'), where('owner', '==', uid)));",
        "export const catalogue = (db) => getDocs(collection(db, 'products'));",
        "export const myNotes = (db, uid) => getDocs(query(collection(db, 'notes'), where('owner', '==', uid)));",
      ].join('\n') + '\n',
      'legacy/firestore.rules': [
        RULES_HEADER,
        "rules_version = '2';",
        'service cloud.firestore {',
        '  match /databases/{database}/documents {',
        '    match /{document=**} {',
        { line: '      allow read, write: if true;', decoy: 'x04-01', title: 'Open rules in a file firebase.json does not name, so firebase deploy never deploys it', probe: { service: 'firestore', path: 'reports/r1', method: 'get', as: 'anonymous', expect: 'deny' } },
        '    }',
        '  }',
        '}',
      ],
      'firestore.rules': [
        RULES_HEADER,
        "rules_version = '2';",
        'service cloud.firestore {',
        '  match /databases/{database}/documents {',
        '    function isOwner(userId) {',
        '      return request.auth != null && request.auth.uid == userId;',
        '    }',
        '    match /users/{userId} {',
        '      allow read, write: if isOwner(userId);',
        '    }',
        '    match /orders/{orderId} {',
        { v: '      allow read, write: if true;', c: '      allow read, update, delete: if request.auth != null && request.auth.uid == resource.data.owner; allow create: if request.auth != null && request.auth.uid == request.resource.data.owner;', planted: 'k04b', title: 'orders (owner) is open to anyone: allow read, write: if true', probe: { service: 'firestore', path: 'orders/o1', method: 'get', as: 'anonymous', seed: ALICE } },
        '    }',
        '    match /products/{productId} {',
        { line: '      allow read: if true;', expected: 'k04q', severity: 'info', title: 'allow read: if true on a collection the brief declares public-read: explained by the brief, info on both twins, never dropped', probe: { service: 'firestore', path: 'products/p1', method: 'get', as: 'anonymous', seed: { name: 'mug' }, expect: 'allow' } },
        { line: '      allow write: if false;', decoy: 'x04-03', title: 'if false', probe: { service: 'firestore', path: 'products/p1', method: 'update', as: 'stranger', seed: { name: 'mug' }, data: { name: 'free mug' }, expect: 'deny' } },
        '    }',
        '    match /announcements/{id} {',
        { line: '      allow read: if request.auth != null;', decoy: 'x04-07', title: 'request.auth != null on a collection the brief declares signed-in-read, not over the whole database', probe: { service: 'firestore', path: 'announcements/a1', method: 'get', as: 'stranger', seed: { text: 'hello' }, expect: 'allow' } },
        '    }',
        '    match /notes/{noteId} {',
        { line: '      // allow read, write: if true;  (the old test rule, kept for reference)', decoy: 'x04-04', title: 'if true inside a comment', probe: { service: 'firestore', path: 'notes/n1', method: 'get', as: 'anonymous', seed: ALICE, expect: 'deny' } },
        { line: "      allow read: if request.auth != null && request.auth.uid == resource.data.owner && resource.data.tag != 'allow read: if true';", decoy: 'x04-06', title: 'if true inside a string', probe: { service: 'firestore', path: 'notes/n1', method: 'get', as: 'stranger', seed: ALICE, expect: 'deny' } },
        '    }',
        '  }',
        '}',
      ],
      'database.rules.json': [
        '{',
        '  "rules": {',
        '    ".read": false,',
        '    ".write": false,',
        '    "profiles": {',
        { v: '      ".read": true,', c: '      ".read": false,', planted: 'k04d', title: 'profiles is readable by anyone at the parent, which overrides the owner-only rule below it', probe: { service: 'database', path: 'profiles/alice', method: 'read', as: 'anonymous', seed: { name: 'Alice' } } },
        '      "$uid": {',
        '        ".read": "auth != null && auth.uid === $uid",',
        '        ".write": "auth != null && auth.uid === $uid"',
        '      }',
        '    },',
        '    "leaderboard": {',
        { line: '      ".read": true,', expected: 'k04r', severity: 'info', title: 'A Realtime Database path read by anyone with .read: true, which the brief declares public-read: info on both twins, never dropped', probe: { service: 'database', path: 'leaderboard', method: 'read', as: 'anonymous', seed: { top: 'alice' }, expect: 'allow' } },
        '      ".write": false',
        '    }',
        '  }',
        '}',
      ],
      'storage.rules': [
        RULES_HEADER,
        "rules_version = '2';",
        'service firebase.storage {',
        '  match /b/{bucket}/o {',
        '    match /avatars/{userId}/{fileName} {',
        { v: '      allow read, write;', c: '      allow read, write: if request.auth != null && request.auth.uid == userId;', planted: 'k04e', title: 'Avatars are open to anyone: an allow with no condition', probe: { service: 'storage', path: 'avatars/alice/me.png', method: 'create', as: 'anonymous' } },
        '    }',
        '    match /teams/{teamId}/{fileName} {',
        { line: '      allow read: if request.auth != null && firestore.exists(/databases/(default)/documents/teams/$(teamId)/members/$(request.auth.uid));', decoy: 'x04-11', title: 'Storage rules that read a Firestore document through the (default) database path: the file is read, and team membership is not open', probe: { service: 'storage', path: 'teams/t1/plan.pdf', method: 'get', as: 'stranger', seed: {}, expect: 'deny' } },
        '    }',
        '    match /public/{allPaths=**} {',
        { line: '      allow read: if true;', expected: 'k04s', severity: 'info', title: 'Storage read: if true under a path the brief declares public-read: info on both twins, never dropped', probe: { service: 'storage', path: 'public/banner.png', method: 'get', as: 'anonymous', seed: {}, expect: 'allow' } },
        '      allow write: if false;',
        '    }',
        '  }',
        '}',
      ],
    },
  },
  {
    dir: 'apps/prototype', name: 'kerckhoffs-fixture-k04-prototype', deps: FIREBASE_DEPS,
    files: {
      'firebase.json': FIREBASE_JSON(['firestore']),
      'src/app.js': "// Kerckhoffs fixture. Client code. Local only, never deployed.\nimport { doc, getDoc } from 'firebase/firestore';\nexport const profile = (db, uid) => getDoc(doc(db, 'users', uid));\n",
      'firestore.rules': [
        RULES_HEADER,
        "rules_version = '2';",
        'service cloud.firestore {',
        '  match /databases/{database}/documents {',
        '    match /{document=**} {',
        { v: '      allow read, write: if request.time < timestamp.date(2099, 1, 1);', c: '      allow read, write: if false;', planted: 'k04a', title: 'Firebase\'s test-mode rule over every document, open to anyone until 2099', probe: { service: 'firestore', path: 'users/alice', method: 'get', as: 'anonymous', seed: { name: 'Alice' } } },
        '    }',
        '    match /users/{userId} {',
        '      allow read, write: if request.auth != null && request.auth.uid == userId;',
        '    }',
        '  }',
        '}',
      ],
    },
  },
  {
    dir: 'apps/internal', name: 'kerckhoffs-fixture-k04-internal', deps: FIREBASE_DEPS,
    files: {
      'firebase.json': FIREBASE_JSON(['firestore']),
      'src/app.js': "// Kerckhoffs fixture. Client code. Local only, never deployed.\nimport { doc, getDoc } from 'firebase/firestore';\nexport const account = (db, uid) => getDoc(doc(db, 'accounts', uid));\n",
      'firestore.rules': [
        RULES_HEADER,
        "rules_version = '2';",
        'service cloud.firestore {',
        '  match /databases/{database}/documents {',
        '    match /{document=**} {',
        { v: '      allow read, write: if request.auth != null;', c: '      allow read, write: if false;', planted: 'k04c', title: 'Any signed-in user reads and writes every document: a catch-all request.auth != null over owner rules', probe: { service: 'firestore', path: 'accounts/alice', method: 'get', as: 'stranger', seed: { name: 'Alice' } } },
        '    }',
        '    match /accounts/{userId} {',
        '      allow read, write: if request.auth != null && request.auth.uid == userId;',
        '    }',
        '  }',
        '}',
      ],
    },
  },
  // k04n and k04o: Cloud Firestore recursive catch-alls the brief declares
  // open on purpose. Reported whatever the brief says, never dropped:
  // Firestore combines rules by OR, so the catch-all overrides the narrower
  // rules beneath it and covers collections added later. Each probe is a
  // request to a collection with no rule of its own.
  {
    dir: 'apps/helpdesk', name: 'kerckhoffs-fixture-k04-helpdesk', deps: FIREBASE_DEPS,
    files: {
      'firebase.json': FIREBASE_JSON(['firestore']),
      'kerckhoffs.brief.json': JSON.stringify({ brief: 1, firestore: {
        '{document=**}': { access: 'signed-in', reason: 'Only support staff have accounts, and every agent works every ticket.' },
        'tickets/{ticketId}': { access: 'signed-in', reason: 'Every agent works every ticket.' },
      } }, null, 2) + '\n',
      'src/tickets.js': [
        RULES_HEADER.replace('Local only', 'Client code. Local only'),
        "import { collection, addDoc, getDocs } from 'firebase/firestore';",
        "export const openTickets = (db) => getDocs(collection(db, 'tickets'));",
        "export const fileTicket = (db, subject) => addDoc(collection(db, 'tickets'), { subject, state: 'open' });",
      ].join('\n') + '\n',
      'firestore.rules': [
        RULES_HEADER,
        "rules_version = '2';",
        'service cloud.firestore {',
        '  match /databases/{database}/documents {',
        '    match /{document=**} {',
        { v: '      allow read, write: if request.auth != null;', c: '      allow read, write: if false;', planted: 'k04n', severity: 'warning', title: 'A recursive catch-all granting reads and writes to any signed-in user, which the brief declares signed-in on purpose: it still overrides every narrower rule and opens every collection added later', probe: { service: 'firestore', path: 'payroll/p1', method: 'create', as: 'stranger', data: { amount: 1 } } },
        '    }',
        '    match /tickets/{ticketId} {',
        '      allow read, write: if request.auth != null;',
        '    }',
        '  }',
        '}',
      ],
    },
  },
  {
    dir: 'apps/open-data', name: 'kerckhoffs-fixture-k04-open-data', deps: FIREBASE_DEPS,
    files: {
      'firebase.json': FIREBASE_JSON(['firestore']),
      'kerckhoffs.brief.json': JSON.stringify({ brief: 1, firestore: {
        '{document=**}': { access: 'public-read', reason: 'The datasets are published under an open licence.' },
        'datasets/{datasetId}': { access: 'public-read', reason: 'Published under an open licence.' },
      } }, null, 2) + '\n',
      'src/catalogue.js': [
        RULES_HEADER.replace('Local only', 'Client code. Local only'),
        "import { collection, getDocs } from 'firebase/firestore';",
        "export const datasets = (db) => getDocs(collection(db, 'datasets'));",
      ].join('\n') + '\n',
      'firestore.rules': [
        RULES_HEADER,
        "rules_version = '2';",
        'service cloud.firestore {',
        '  match /databases/{database}/documents {',
        '    match /{document=**} {',
        { v: '      allow read: if true;', c: '      allow read: if false;', planted: 'k04o', severity: 'info', title: 'A recursive catch-all granting reads only, which the brief declares public-read on purpose: every collection added later is readable by anyone too', probe: { service: 'firestore', path: 'embargoed/e1', method: 'get', as: 'anonymous', seed: { figure: 42 } } },
        '    }',
        '    match /datasets/{datasetId} {',
        { line: '      allow read: if true;', expected: 'k04z', severity: 'info', title: 'allow read: if true on datasets, which the brief declares public-read: info with the brief\'s reason on both twins; the clean twin keeps its plain read', probe: { service: 'firestore', path: 'datasets/d1', method: 'get', as: 'anonymous', seed: { name: 'rainfall' }, expect: 'allow' } },
        '      allow write: if false;',
        '    }',
        '  }',
        '}',
      ],
    },
  },
  {
    dir: 'apps/expired', name: 'kerckhoffs-fixture-k04-expired', deps: FIREBASE_DEPS,
    files: {
      'firebase.json': FIREBASE_JSON(['firestore']),
      'firestore.rules': [
        RULES_HEADER,
        "rules_version = '2';",
        'service cloud.firestore {',
        '  match /databases/{database}/documents {',
        '    match /{document=**} {',
        { line: '      allow read, write: if request.time < timestamp.date(2020, 1, 1);', decoy: 'x04-02', title: 'A test-mode rule whose date has passed: it denies every client (a note, not a finding)', probe: { service: 'firestore', path: 'users/alice', method: 'get', as: 'anonymous', seed: { name: 'Alice' }, expect: 'deny' } },
        '    }',
        '  }',
        '}',
      ],
    },
  },
  {
    dir: 'apps/console', name: 'kerckhoffs-fixture-k04-console', deps: FIREBASE_DEPS,
    files: {
      'src/app.js': "// Kerckhoffs fixture. Client code. Local only, never deployed.\nimport { collection, getDocs } from 'firebase/firestore';\nexport const all = (db) => getDocs(collection(db, 'feedback'));\n",
      'firestore.rules': [
        RULES_HEADER,
        "rules_version = '2';",
        'service cloud.firestore {',
        '  match /databases/{database}/documents {',
        '    match /feedback/{id} {',
        { v: '      allow read: if true;', c: '      allow read: if request.auth != null && request.auth.uid == resource.data.author;', planted: 'k04f', title: 'No firebase.json: firestore.rules is read by its conventional name, and feedback is readable by anyone', probe: { service: 'firestore', path: 'feedback/f1', method: 'get', as: 'anonymous', seed: { author: 'alice' } } },
        '    }',
        '  }',
        '}',
      ],
    },
  },
  {
    dir: 'apps/guest', name: 'kerckhoffs-fixture-k04-guest', deps: FIREBASE_DEPS,
    files: {
      'firebase.json': FIREBASE_JSON(['firestore']),
      'kerckhoffs.brief.json': JSON.stringify({ brief: 1, anonymousAuth: true, firestore: {
        'carts/{cartId}': { access: 'owner', owner: '{cartId}' },
        'guestbook/{entryId}': { access: 'signed-in-read', reason: 'Every visitor reads the guestbook once signed in, anonymously or not.' },
      } }, null, 2) + '\n',
      'src/app.js': "// Kerckhoffs fixture. Client code. Local only, never deployed.\nimport { doc, getDoc } from 'firebase/firestore';\nexport const cart = (db, uid) => getDoc(doc(db, 'carts', uid));\n",
      'firestore.rules': [
        RULES_HEADER,
        "rules_version = '2';",
        'service cloud.firestore {',
        '  match /databases/{database}/documents {',
        '    match /carts/{cartId} {',
        { v: '      allow read, write: if request.auth != null;', c: '      allow read, write: if request.auth != null && request.auth.uid == cartId;', planted: 'k04g', title: 'Anonymous sign-in is on (the brief says so), so request.auth != null lets anyone read every cart', probe: { service: 'firestore', path: 'carts/alice', method: 'get', as: 'anonymous-sign-in', seed: { items: 'mug' } } },
        '    }',
        '    match /guestbook/{entryId} {',
        { line: '      allow read: if request.auth != null;', decoy: 'x04-10', title: 'With anonymous sign-in on, request.auth != null on a path the brief declares signed-in-read', probe: { service: 'firestore', path: 'guestbook/g1', method: 'get', as: 'anonymous-sign-in', seed: { text: 'hi' }, expect: 'allow' } },
        '    }',
        '  }',
        '}',
      ],
    },
  },
  // k04w: a recursive catch-all whose writes are restricted to a role (an
  // admin custom claim, which Kerckhoffs cannot decide from the rules). Not
  // a warning, since it admits neither anyone nor any signed-in user for
  // certain; info, never dropped, since it still covers every collection
  // added later. The clean twin grants the admins the one collection they
  // need. The probe is an admin writing a collection with no rule of its own.
  {
    dir: 'apps/backoffice', name: 'kerckhoffs-fixture-k04-backoffice', deps: FIREBASE_DEPS,
    files: {
      'firebase.json': FIREBASE_JSON(['firestore']),
      'src/refunds.js': [
        RULES_HEADER.replace('Local only', 'Client code. Local only'),
        "import { collection, addDoc } from 'firebase/firestore';",
        "export const refund = (db, orderId, amount) => addDoc(collection(db, 'refunds'), { orderId, amount });",
      ].join('\n') + '\n',
      'firestore.rules': [
        RULES_HEADER,
        "rules_version = '2';",
        'service cloud.firestore {',
        '  match /databases/{database}/documents {',
        '    match /{document=**} {',
        { v: '      allow read, write: if request.auth.token.admin == true;', c: '      allow read, write: if false;', planted: 'k04w', severity: 'info', title: 'A recursive catch-all whose reads and writes are restricted to an admin role (a custom claim): info, not a warning, and never dropped, since it covers every collection added later', probe: { service: 'firestore', path: 'payroll/p1', method: 'create', as: 'admin', data: { amount: 1 } } },
        '    }',
        '    match /refunds/{refundId} {',
        '      allow read, write: if request.auth.token.admin == true;',
        '    }',
        '  }',
        '}',
      ],
    },
  },
  // k04ab, k04ac: reads and writes declared separately. posts: anyone
  // reads, only the author writes. An unconditional read is info with the
  // read half's reason; an unconditional write is an error, the brief
  // quoted half by half.
  {
    dir: 'apps/blog', name: 'kerckhoffs-fixture-k04-blog', deps: FIREBASE_DEPS,
    files: {
      'firebase.json': FIREBASE_JSON(['firestore']),
      'kerckhoffs.brief.json': JSON.stringify({ brief: 1, firestore: {
        'posts/{postId}': { read: { access: 'public', reason: 'Anyone reads the blog.' }, write: { access: 'owner', owner: 'author' } },
      } }, null, 2) + '\n',
      'firestore.rules': [
        RULES_HEADER,
        "rules_version = '2';",
        'service cloud.firestore {',
        '  match /databases/{database}/documents {',
        '    match /posts/{postId} {',
        { line: '      allow read: if true;', expected: 'k04ab', severity: 'info', title: 'allow read: if true on posts, whose brief declares reads public and writes owner: info with the read half\'s reason', probe: { service: 'firestore', path: 'posts/p1', method: 'get', as: 'anonymous', seed: { author: 'alice', title: 'Hello' }, expect: 'allow' } },
        { v: '      allow write: if true;', c: '      allow create: if request.auth != null && request.resource.data.author == request.auth.uid; allow update: if request.auth != null && resource.data.author == request.auth.uid && request.resource.data.author == request.auth.uid; allow delete: if request.auth != null && resource.data.author == request.auth.uid;', planted: 'k04ac', title: 'allow write: if true on posts, whose brief declares writes owner: an error, the brief quoted half by half', probe: { service: 'firestore', path: 'posts/p2', method: 'create', as: 'anonymous', data: { author: 'alice', title: 'Spam' } } },
        '    }',
        '  }',
        '}',
      ],
    },
  },
  // x04-29: a read half of signed-in, with anonymous sign-in on: a read
  // open to any signed-in user, so to anyone who signs in anonymously, is
  // what the brief allows. Comments are written by the server.
  {
    dir: 'apps/forum', name: 'kerckhoffs-fixture-k04-forum', deps: FIREBASE_DEPS,
    files: {
      'firebase.json': FIREBASE_JSON(['firestore']),
      'kerckhoffs.brief.json': JSON.stringify({ brief: 1, anonymousAuth: true, firestore: {
        'comments/{commentId}': { read: { access: 'signed-in', reason: 'Comments are for members, guests included.' }, write: { access: 'server' } },
      } }, null, 2) + '\n',
      'firestore.rules': [
        RULES_HEADER,
        "rules_version = '2';",
        'service cloud.firestore {',
        '  match /databases/{database}/documents {',
        '    match /comments/{commentId} {',
        { line: '      allow read: if request.auth != null;', decoy: 'x04-29', title: 'A read open to any signed-in user, anonymous sign-in on, on a path whose read half is signed-in: what the brief allows', probe: { service: 'firestore', path: 'comments/c1', method: 'get', as: 'anonymous-sign-in', seed: { text: 'Nice post' }, expect: 'allow' } },
        '    }',
        '  }',
        '}',
      ],
    },
  },
  // k04aa: a recursive catch-all whose condition Kerckhoffs cannot decide
  // and which is no role check: an email-domain match on the sign-in token.
  // Anyone can sign up with an address at the domain they claim, verified
  // or not, so it stays a warning and fails the run. The clean twin keeps
  // the domain rule for one collection only, behind a verified address.
  {
    dir: 'apps/intranet', name: 'kerckhoffs-fixture-k04-intranet', deps: FIREBASE_DEPS,
    files: {
      'firebase.json': FIREBASE_JSON(['firestore']),
      'src/handbook.js': [
        RULES_HEADER.replace('Local only', 'Client code. Local only'),
        "import { collection, getDocs } from 'firebase/firestore';",
        "export const handbook = (db) => getDocs(collection(db, 'handbook'));",
      ].join('\n') + '\n',
      'firestore.rules': [
        RULES_HEADER,
        "rules_version = '2';",
        'service cloud.firestore {',
        '  match /databases/{database}/documents {',
        '    match /{document=**} {',
        { v: "      allow read, write: if request.auth.token.email.matches('.*@example[.]com$');", c: '      allow read, write: if false;', planted: 'k04aa', severity: 'warning', title: 'A recursive catch-all behind an email-domain match on the sign-in token: undecidable and no role check, since anyone can sign up with an unverified address at the domain, so a warning that fails the run', probe: { service: 'firestore', path: 'payroll/p1', method: 'create', as: 'unverified-email', data: { amount: 1 } } },
        '    }',
        '    match /handbook/{pageId} {',
        "      allow read: if request.auth.token.email_verified == true && request.auth.token.email.matches('.*@example[.]com$');",
        '    }',
        '  }',
        '}',
      ],
    },
  },
  // k04x and k04y: Cloud Storage recursive catch-alls (match /{allPaths=**}
  // at the bucket root), reported as k04n and k04o are: Storage combines
  // rules by OR too, so the catch-all overrides every narrower rule and
  // covers every folder added later. Each probe reaches a folder with no
  // rule of its own.
  {
    dir: 'apps/team-drive', name: 'kerckhoffs-fixture-k04-team-drive', deps: FIREBASE_DEPS,
    files: {
      'firebase.json': FIREBASE_JSON(['storage']),
      'kerckhoffs.brief.json': JSON.stringify({ brief: 1, storage: {
        '{allPaths=**}': { access: 'signed-in', reason: 'Every member of the team works on every shared file.' },
        'shared/{fileName}': { access: 'signed-in', reason: 'The team\'s shared folder.' },
      } }, null, 2) + '\n',
      'src/files.js': [
        RULES_HEADER.replace('Local only', 'Client code. Local only'),
        "import { ref, uploadBytes } from 'firebase/storage';",
        "export const share = (storage, name, bytes) => uploadBytes(ref(storage, `shared/${name}`), bytes);",
      ].join('\n') + '\n',
      'storage.rules': [
        RULES_HEADER,
        "rules_version = '2';",
        'service firebase.storage {',
        '  match /b/{bucket}/o {',
        '    match /{allPaths=**} {',
        { v: '      allow read, write: if request.auth != null;', c: '      allow read, write: if false;', planted: 'k04x', severity: 'warning', title: 'A Storage recursive catch-all granting reads and writes to any signed-in user, which the brief declares signed-in on purpose: it still overrides every narrower rule and opens every folder added later', probe: { service: 'storage', path: 'payroll/march.pdf', method: 'create', as: 'stranger' } },
        '    }',
        '    match /shared/{fileName} {',
        '      allow read, write: if request.auth != null;',
        '    }',
        '  }',
        '}',
      ],
    },
  },
  {
    dir: 'apps/press-kit', name: 'kerckhoffs-fixture-k04-press-kit', deps: FIREBASE_DEPS,
    files: {
      'firebase.json': FIREBASE_JSON(['storage']),
      'kerckhoffs.brief.json': JSON.stringify({ brief: 1, storage: {
        '{allPaths=**}': { access: 'public-read', reason: 'Logos and photos for the press.' },
        'logos/{fileName}': { access: 'public-read', reason: 'Logos for the press.' },
      } }, null, 2) + '\n',
      'src/kit.js': [
        RULES_HEADER.replace('Local only', 'Client code. Local only'),
        "import { ref, getDownloadURL } from 'firebase/storage';",
        "export const logo = (storage, name) => getDownloadURL(ref(storage, `logos/${name}`));",
      ].join('\n') + '\n',
      'storage.rules': [
        RULES_HEADER,
        "rules_version = '2';",
        'service firebase.storage {',
        '  match /b/{bucket}/o {',
        '    match /{allPaths=**} {',
        { v: '      allow read: if true;', c: '      allow read: if false;', planted: 'k04y', severity: 'info', title: 'A Storage recursive catch-all granting reads only, which the brief declares public-read on purpose: every folder added later is readable by anyone too', probe: { service: 'storage', path: 'embargoed/launch.pdf', method: 'get', as: 'anonymous', seed: {} } },
        '    }',
        '    match /logos/{fileName} {',
        "      allow read: if resource.metadata.visibility == 'public';",
        '      allow write: if false;',
        '    }',
        '  }',
        '}',
      ],
    },
  },
  // k04t to k04v: a brief explains a grant and never erases it (AUZ-07).
  // The brief declares posts and the lobby chat public, with a reason. A
  // read with no condition there is info, with the reason; a write with no
  // condition is an error whatever the brief says, with the reason too.
  // The read is expected in both twins: the clean twin keeps its plain read
  // and reports the same info. Writes in the clean twin are validated
  // (Firestore) or may only add a message (the Realtime Database), which the
  // brief's public excuses.
  {
    dir: 'apps/bulletin', name: 'kerckhoffs-fixture-k04-bulletin', deps: FIREBASE_DEPS,
    files: {
      'firebase.json': FIREBASE_JSON(['firestore', 'database']),
      'kerckhoffs.brief.json': JSON.stringify({ brief: 1, firestore: {
        'posts/{postId}': { access: 'public', reason: 'Anyone may read the board and pin a note to it, without an account.' },
      }, database: {
        'lobby/$messageId': { access: 'public', reason: 'Visitors chat in the lobby before they sign up.' },
      } }, null, 2) + '\n',
      'src/board.js': [
        RULES_HEADER.replace('Local only', 'Client code. Local only'),
        "import { collection, addDoc, getDocs } from 'firebase/firestore';",
        "export const notes = (db) => getDocs(collection(db, 'posts'));",
        "export const pin = (db, text) => addDoc(collection(db, 'posts'), { text });",
      ].join('\n') + '\n',
      'firestore.rules': [
        RULES_HEADER,
        "rules_version = '2';",
        'service cloud.firestore {',
        '  match /databases/{database}/documents {',
        '    match /posts/{postId} {',
        { line: '      allow read: if true;', expected: 'k04t', severity: 'info', title: 'allow read: if true on posts, which the brief declares public: info with the brief\'s reason, on both twins', probe: { service: 'firestore', path: 'posts/p1', method: 'get', as: 'anonymous', seed: { text: 'Lost cat' }, expect: 'allow' } },
        { v: '      allow write: if true;', c: "      allow create: if request.resource.data.keys().hasOnly(['text']) && request.resource.data.text is string && request.resource.data.text.size() <= 280;", planted: 'k04u', title: 'allow write: if true on posts, which the brief declares public: an error whatever the brief says, with its reason', probe: { service: 'firestore', path: 'posts/p2', method: 'create', as: 'anonymous', data: { text: 'Free mugs', pinned: true } } },
        '    }',
        '  }',
        '}',
      ],
      'database.rules.json': [
        '{',
        '  "rules": {',
        '    "lobby": {',
        '      "$messageId": {',
        { v: '        ".write": true', c: '        ".write": "!data.exists() && newData.child(\'text\').isString()"', planted: 'k04v', title: 'A Realtime Database .write: true on lobby messages, which the brief declares public: an error whatever the brief says, with its reason', probe: { service: 'database', path: 'lobby/m1', method: 'write', as: 'anonymous', seed: { text: 'Hello' }, data: { text: 'Overwritten' } } },
        '      }',
        '    }',
        '  }',
        '}',
      ],
    },
  },
  // x04-12 and x04-13: an allow written directly in the documents root and
  // the bucket root. No request names either path (every document and file
  // sits below it), so neither grants anything. The project's directory and
  // its rules folder have spaces in their names, and it has a brief.
  {
    dir: 'apps/field notes', name: 'kerckhoffs-fixture-k04-field-notes', deps: FIREBASE_DEPS,
    files: {
      'firebase.json': JSON.stringify({ firestore: { rules: 'security rules/firestore.rules' }, storage: { rules: 'security rules/storage.rules' } }, null, 2) + '\n',
      'kerckhoffs.brief.json': JSON.stringify({ brief: 1, firestore: {
        'notes/{userId}': { access: 'owner', owner: '{userId}' },
      }, storage: {
        'sketches/{userId}/{fileName}': { access: 'owner', owner: '{userId}' },
      } }, null, 2) + '\n',
      'src/notes.js': "// Kerckhoffs fixture. Client code. Local only, never deployed.\nimport { doc, getDoc } from 'firebase/firestore';\nexport const note = (db, uid) => getDoc(doc(db, 'notes', uid));\n",
      'security rules/firestore.rules': [
        RULES_HEADER,
        "rules_version = '2';",
        'service cloud.firestore {',
        '  match /databases/{database}/documents {',
        { line: '    allow read, write: if true;', decoy: 'x04-12', title: 'An allow directly in match /databases/{database}/documents: the root is not a document, so it grants nothing', probe: { service: 'firestore', path: 'notes/alice', method: 'get', as: 'anonymous', seed: { text: 'field note' }, expect: 'deny' } },
        '    match /notes/{userId} {',
        '      allow read, write: if request.auth != null && request.auth.uid == userId;',
        '    }',
        '  }',
        '}',
      ],
      'security rules/storage.rules': [
        RULES_HEADER,
        "rules_version = '2';",
        'service firebase.storage {',
        '  match /b/{bucket}/o {',
        { line: '    allow read, write: if true;', decoy: 'x04-13', title: 'An allow directly in match /b/{bucket}/o: the bucket root is not a file, so it grants nothing', probe: { service: 'storage', path: 'sketches/alice/map.png', method: 'get', as: 'anonymous', seed: {}, expect: 'deny' } },
        '    match /sketches/{userId}/{fileName} {',
        '      allow read, write: if request.auth != null && request.auth.uid == userId;',
        '    }',
        '  }',
        '}',
      ],
    },
  },
];

const FIREBASE_PERMISSIVE_APPS = [
  {
    dir: 'apps/shop', name: 'kerckhoffs-fixture-k04-shop', deps: FIREBASE_DEPS,
    files: {
      'firebase.json': FIREBASE_JSON(['firestore', 'database']),
      'kerckhoffs.brief.json': [
        '{',
        '  "brief": 1,',
        '  "firestore": {',
        '    "profiles/{userId}": { "access": "owner", "owner": "{userId}" },',
        '    "orders/{orderId}": { "access": "owner", "owner": "owner" },',
        '    "drafts/{userId}": { "access": "owner", "owner": "{userId}" },',
        '    "products/{productId}": { "access": "public-read", "reason": "The catalogue is public." },',
        '    "announcements/{id}": { "access": "signed-in-read", "reason": "Shown to every signed-in user." },',
        { v: '', c: '    "wishlists/{userId}": { "access": "owner", "owner": "{userId}" },', fixes: 'k04m' },
        '    "audit/{entryId}": { "access": "server", "reason": "Written by the server with the Admin SDK; no client reads it." }',
        '  },',
        '  "database": {',
        '    "users/$uid": { "access": "owner", "owner": "$uid" },',
        '    "carts/$cartId": { "access": "owner", "owner": "owner" }',
        '  }',
        '}',
      ],
      'src/db.js': "// Kerckhoffs fixture. Client code. Local only, never deployed.\nimport { collection, query, where, getDocs } from 'firebase/firestore';\nexport const myOrders = (db, uid) => getDocs(query(collection(db, 'orders'), where('owner', '==', uid)));\n",
      'firestore.rules': [
        RULES_HEADER,
        "rules_version = '2';",
        'service cloud.firestore {',
        '  match /databases/{database}/documents {',
        '    function isSignedIn() {',
        '      return request.auth != null;',
        '    }',
        '    function isOwner(userId) {',
        '      let uid = request.auth.uid;',
        '      return isSignedIn() && uid == userId;',
        '    }',
        '    match /profiles/{userId} {',
        { line: '      allow read, write: if isOwner(userId);', decoy: 'x04-21', title: 'The owner check written through a helper function and a let alias', probe: { service: 'firestore', path: 'profiles/alice', method: 'get', as: 'stranger', seed: { name: 'Alice' }, expect: 'deny' } },
        '    }',
        '    match /orders/{orderId} {',
        { line: '      allow get: if isSignedIn() && resource.data.owner == request.auth.uid;', decoy: 'x04-22', title: 'get scoped to the owner field', probe: { service: 'firestore', path: 'orders/o1', method: 'get', as: 'stranger', seed: ALICE, expect: 'deny' } },
        { v: '      allow list: if isSignedIn();', c: '      allow list: if isSignedIn() && resource.data.owner == request.auth.uid;', planted: 'k04j', title: 'list is open to any signed-in user while get is owner-only', probe: { service: 'firestore', path: 'orders', method: 'list', as: 'stranger', seed: ALICE, seedPath: 'orders/o1' } },
        { v: '      allow create: if isSignedIn();', c: '      allow create: if isSignedIn() && request.resource.data.owner == request.auth.uid;', planted: 'k04h', title: 'Any signed-in user may create an order owned by someone else', probe: { service: 'firestore', path: 'orders/o2', method: 'create', as: 'stranger', data: ALICE } },
        { v: '      allow update: if isSignedIn() && request.resource.data.owner == request.auth.uid;', c: '      allow update: if isSignedIn() && resource.data.owner == request.auth.uid && request.resource.data.owner == request.auth.uid;', planted: 'k04i', title: 'Any signed-in user may take over someone else\'s order: update checks only the new owner field', probe: { service: 'firestore', path: 'orders/o1', method: 'update', as: 'stranger', seed: ALICE, data: { owner: 'mallory' } } },
        { line: '      allow delete: if isSignedIn() && resource.data.owner == request.auth.uid;', decoy: 'x04-23', title: 'delete scoped to the owner field', probe: { service: 'firestore', path: 'orders/o1', method: 'delete', as: 'stranger', seed: ALICE, expect: 'deny' } },
        '    }',
        '    match /drafts/{userId} {',
        { v: '      allow read, write: if isSignedIn();', c: '      allow read, write: if isOwner(userId);', planted: 'k04k', title: 'Private drafts guarded only by a helper named isSignedIn()', probe: { service: 'firestore', path: 'drafts/alice', method: 'get', as: 'stranger', seed: { text: 'secret' } } },
        '    }',
        { line: '    match /wishlists/{userId} {', planted: 'k04m', check: 'brief-missing', severity: 'warning', title: 'wishlists grants access and the brief does not say who may reach it', probe: { service: 'firestore', path: 'wishlists/alice', method: 'get', as: 'owner', seed: { sku: 'mug' }, expect: { vulnerable: 'allow', clean: 'allow' } } },
        '      allow read, write: if isOwner(userId);',
        '    }',
        '    match /products/{productId} {',
        { line: '      allow read: if true;', decoy: 'x04-26', title: 'A public-read collection read by anyone, as the brief allows', probe: { service: 'firestore', path: 'products/p1', method: 'get', as: 'anonymous', seed: { name: 'mug' }, expect: 'allow' } },
        '      allow write: if false;',
        '    }',
        '    match /announcements/{id} {',
        { line: '      allow read: if isSignedIn();', decoy: 'x04-28', title: 'A signed-in-read collection read by any signed-in user', probe: { service: 'firestore', path: 'announcements/a1', method: 'get', as: 'stranger', seed: { text: 'hello' }, expect: 'allow' } },
        '    }',
        '    match /audit/{entryId} {',
        { line: '      allow read, write: if false;', decoy: 'x04-27', title: 'A server-only collection no client reaches', probe: { service: 'firestore', path: 'audit/e1', method: 'get', as: 'stranger', seed: { event: 'login' }, expect: 'deny' } },
        '    }',
        '  }',
        '}',
      ],
      'database.rules.json': [
        '{',
        '  "rules": {',
        '    "users": {',
        '      "$uid": {',
        '        ".read": "auth != null && auth.uid === $uid",',
        { v: '        ".write": "auth != null"', c: '        ".write": "auth != null && auth.uid === $uid"', planted: 'k04l', title: 'Any signed-in user may write another user\'s node: .write is auth != null', probe: { service: 'database', path: 'users/alice', method: 'write', as: 'stranger', seed: { name: 'Alice' }, data: { name: 'Mallory' } } },
        '      }',
        '    },',
        '    "carts": {',
        '      "$cartId": {',
        '        ".read": "auth != null && data.child(\'owner\').val() === auth.uid",',
        { line: '        ".write": "auth != null && (!data.exists() || data.child(\'owner\').val() === auth.uid) && newData.child(\'owner\').val() === auth.uid"', decoy: 'x04-25', title: 'A Realtime Database node owned by a child field, written correctly', probe: { service: 'database', path: 'carts/c1', method: 'write', as: 'stranger', seed: ALICE, data: { owner: 'mallory' }, expect: 'deny' } },
        '      }',
        '    }',
        '  }',
        '}',
      ],
    },
  },
  {
    dir: 'apps/legacy', name: 'kerckhoffs-fixture-k04-legacy', deps: FIREBASE_DEPS,
    files: {
      'firebase.json': FIREBASE_JSON(['firestore']),
      'kerckhoffs.brief.json': JSON.stringify({ brief: 1, firestore: {
        'users/{userId}': { access: 'owner', owner: '{userId}' },
        'users/{userId}/{rest=**}': { access: 'signed-in-read', reason: 'Public activity below each user, for signed-in users.' },
      } }, null, 2) + '\n',
      'firestore.rules': [
        RULES_HEADER,
        'service cloud.firestore {',
        '  match /databases/{database}/documents {',
        '    match /users/{userId} {',
        '      allow read, write: if request.auth != null && request.auth.uid == userId;',
        '    }',
        '    match /users/{userId}/{rest=**} {',
        { line: '      allow read: if request.auth != null;', decoy: 'x04-24', title: 'No rules_version, so version 1: {rest=**} matches one or more segments and does not reach the user document itself', probe: { service: 'firestore', path: 'users/alice', method: 'get', as: 'stranger', seed: { name: 'Alice' }, expect: 'deny' } },
        '    }',
        '  }',
        '}',
      ],
    },
  },
  // k04p: a brief path nested below the owner wildcard, and a grant on a
  // parent node above that wildcard. In the Realtime Database a grant
  // reaches everything below it, so the owner-only entries are writable by
  // any signed-in user; the rule at fault does not name the owner at all.
  {
    dir: 'apps/journal', name: 'kerckhoffs-fixture-k04-journal', deps: FIREBASE_DEPS,
    files: {
      'firebase.json': FIREBASE_JSON(['database']),
      'kerckhoffs.brief.json': JSON.stringify({ brief: 1, database: {
        journals: { access: 'signed-in', reason: 'Any signed-in user may see which journals exist.' },
        'journals/$uid/entries/$entryId': { access: 'owner', owner: '$uid' },
      } }, null, 2) + '\n',
      'database.rules.json': [
        '{',
        '  "rules": {',
        '    "journals": {',
        { v: '      ".write": "auth != null",', c: '      ".write": false,', planted: 'k04p', title: 'A write grant on journals, above the owner wildcard of the nested path journals/$uid/entries/$entryId, reaches every entry: any signed-in user writes another user\'s journal', probe: { service: 'database', path: 'journals/alice/entries/e1', method: 'write', as: 'stranger', seed: { text: 'Dear diary' }, data: { text: 'Overwritten' } } },
        '      "$uid": {',
        '        "entries": {',
        '          "$entryId": {',
        '            ".read": "auth != null && auth.uid === $uid",',
        '            ".write": "auth != null && auth.uid === $uid"',
        '          }',
        '        }',
        '      }',
        '    }',
        '  }',
        '}',
      ],
    },
  },
  // k04ae, k04af, x04-31: publicWhen. recipes: owner-only, except that
  // anyone reads a recipe whose isPublic is true. The flag must not open
  // private recipes to a list, nor public ones to a write.
  {
    dir: 'apps/cookbook', name: 'kerckhoffs-fixture-k04-cookbook', deps: FIREBASE_DEPS,
    files: {
      'firebase.json': FIREBASE_JSON(['firestore']),
      'kerckhoffs.brief.json': JSON.stringify({ brief: 1, firestore: {
        'recipes/{recipeId}': { access: 'owner', owner: 'author', publicWhen: { field: 'isPublic', equals: true } },
      } }, null, 2) + '\n',
      'firestore.rules': [
        RULES_HEADER,
        "rules_version = '2';",
        'service cloud.firestore {',
        '  match /databases/{database}/documents {',
        '    match /recipes/{recipeId} {',
        { line: '      allow get: if resource.data.isPublic == true || (request.auth != null && resource.data.author == request.auth.uid);', decoy: 'x04-31', title: 'get of public recipes by the brief\'s publicWhen flag, or the author\'s own', probe: { service: 'firestore', path: 'recipes/r1', method: 'get', as: 'anonymous', seed: { author: 'alice', title: 'Soup', isPublic: false }, expect: 'deny' } },
        { v: '      allow list: if resource.data.isPublic == true || request.auth != null;', c: '      allow list: if resource.data.isPublic == true || (request.auth != null && resource.data.author == request.auth.uid);', planted: 'k04ae', title: 'recipes is public to read where isPublic is true; list also lets any signed-in user through, so private recipes are listed', probe: { service: 'firestore', path: 'recipes', method: 'list', as: 'stranger', seed: { author: 'alice', title: 'Soup', isPublic: false }, seedPath: 'recipes/r1' } },
        '      allow create: if request.auth != null && request.resource.data.author == request.auth.uid;',
        { v: '      allow update, delete: if resource.data.isPublic == true || (request.auth != null && resource.data.author == request.auth.uid);', c: '      allow update: if request.auth != null && resource.data.author == request.auth.uid && request.resource.data.author == request.auth.uid; allow delete: if request.auth != null && resource.data.author == request.auth.uid;', planted: 'k04af', title: 'The publicWhen flag let through on update and delete: anyone, with no sign-in, deletes a public recipe', probe: { service: 'firestore', path: 'recipes/r2', method: 'delete', as: 'anonymous', seed: { author: 'alice', title: 'Bread', isPublic: true } } },
        '    }',
        '  }',
        '}',
      ],
    },
  },
  // k04ad, x04-30: reads and writes declared separately. articles: anyone
  // reads, only the author (a field) writes. Updates are open to any
  // signed-in user; the unconditional read is not judged here, its half
  // being public.
  {
    dir: 'apps/magazine', name: 'kerckhoffs-fixture-k04-magazine', deps: FIREBASE_DEPS,
    files: {
      'firebase.json': FIREBASE_JSON(['firestore']),
      'kerckhoffs.brief.json': JSON.stringify({ brief: 1, firestore: {
        'articles/{articleId}': { read: { access: 'public', reason: 'Published articles are public.' }, write: { access: 'owner', owner: 'author' } },
      } }, null, 2) + '\n',
      'firestore.rules': [
        RULES_HEADER,
        "rules_version = '2';",
        'service cloud.firestore {',
        '  match /databases/{database}/documents {',
        '    match /articles/{articleId} {',
        { line: '      allow read: if true;', decoy: 'x04-30', title: 'An unconditional read on a path whose read half is public: not judged against the write half', probe: { service: 'firestore', path: 'articles/a1', method: 'get', as: 'anonymous', seed: { author: 'alice', title: 'Hello' }, expect: 'allow' } },
        '      allow create: if request.auth != null && request.resource.data.author == request.auth.uid;',
        { v: '      allow update: if request.auth != null;', c: '      allow update: if request.auth != null && resource.data.author == request.auth.uid && request.resource.data.author == request.auth.uid;', planted: 'k04ad', title: 'articles declares writes owner (author): any signed-in user updates any article', probe: { service: 'firestore', path: 'articles/a1', method: 'update', as: 'stranger', seed: { author: 'alice', title: 'Hello' }, data: { author: 'alice', title: 'Defaced' } } },
        '      allow delete: if request.auth != null && resource.data.author == request.auth.uid;',
        '    }',
        '  }',
        '}',
      ],
    },
  },
];

// ---- Server fixtures (k06 onward): a plain node:http shop ----
// Every server pair shares one router, written here, in the shape Express
// registers routes (app.get(path, ...middleware, handler)), which is the
// shape lib/routes.js reads. Standard library only, never installed; it
// binds 127.0.0.1 and exits if asked to bind anything else (ground rule 1).
const SERVER_HEADER = '// Kerckhoffs fixture. Local only, never deployed, never installed.';
const ROUTER = [
  SERVER_HEADER,
  "import { createServer } from 'node:http';",
  '',
  '// A router in the shape Express uses: app.METHOD(path, ...handlers), app.use.',
  'export function createApp() {',
  '  const stack = [];',
  "  const add = (method) => (path, ...fns) => { stack.push({ method, path, fns }); };",
  "  const app = { get: add('GET'), post: add('POST'), put: add('PUT'), patch: add('PATCH'), delete: add('DELETE') };",
  "  app.use = (...args) => { const path = typeof args[0] === 'string' ? args.shift() : '/'; stack.push({ method: null, path, fns: args }); };",
  '  app.listen = (port, host) => {',
  "    if (host !== '127.0.0.1') { console.error('fixture: binds 127.0.0.1 only'); process.exit(1); }",
  '    return createServer(async (req, res) => {',
  "      const url = new URL(req.url, 'http://127.0.0.1');",
  "      req.path = url.pathname; req.query = Object.fromEntries(url.searchParams); req.params = {};",
  "      let raw = ''; for await (const chunk of req) raw += chunk;",
  "      try { req.body = raw ? JSON.parse(raw) : {}; } catch { req.body = {}; }",
  "      res.json = (status, value) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(value)); };",
  '      const layers = stack.filter((l) => matches(l, req));',
  '      let i = 0;',
  '      const next = async () => { const fn = layers.flatMap((l) => l.fns)[i++]; if (fn) await fn(req, res, next); else if (!res.writableEnded) res.json(404, { error: \'not found\' }); };',
  '      try { await next(); } catch { if (!res.writableEnded) res.json(500, { error: \'internal\' }); }',
  '    }).listen(port, host);',
  '  };',
  '  return app;',
  '}',
  '',
  'function matches(layer, req) {',
  '  if (layer.method && layer.method !== req.method) return false;',
  "  if (!layer.method) return req.path === layer.path || req.path.startsWith(layer.path.endsWith('/') ? layer.path : `${layer.path}/`);",
  "  const want = layer.path.split('/');",
  "  const got = req.path.split('/');",
  '  if (want.length !== got.length) return false;',
  "  const params = {};",
  "  for (let k = 0; k < want.length; k++) { if (want[k].startsWith(':')) params[want[k].slice(1)] = decodeURIComponent(got[k]); else if (want[k] !== got[k]) return false; }",
  '  Object.assign(req.params, params);',
  '  return true;',
  '}',
].join('\n') + '\n';
const serverManifest = (name, dependencies = {}) => JSON.stringify({ name, version: '0.0.0', private: true, type: 'module', description: 'Kerckhoffs fixture. Never installed, never published.', dependencies }, null, 2) + '\n';

// service-key-in-request (k42, AUZ-08): a Supabase client made with the
// secret key, used by a route that acts for a signed-in user. Row-level
// security never sees the caller; the handler's own filter is all there
// is. Decoys: the key in a job, an admin route, a webhook, and a client made
// with the publishable key.
const SERVICE_KEY_APPS = [{
  dir: '',
  files: {
    'package.fixture.json': serverManifest('kerckhoffs-fixture-k42', { '@supabase/supabase-js': '2.45.0' }),
    'server/router.js': ROUTER,
    'server.js': [
      SERVER_HEADER,
      "import { createClient } from '@supabase/supabase-js';",
      "import { createApp } from './server/router.js';",
      "import { requireUser, requireAdmin, verifyStripeSignature } from './server/auth.js';",
      '',
      'const SUPABASE_URL = process.env.SUPABASE_URL;',
      'const admin = createClient(SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);',
      '// A client per request, as the caller: row-level security applies.',
      "const asCaller = (req) => createClient(SUPABASE_URL, process.env.SUPABASE_PUBLISHABLE_KEY, { global: { headers: { Authorization: req.headers.authorization ?? '' } } });",
      '',
      'const app = createApp();',
      '',
      "app.get('/api/orders', requireUser, async (req, res) => {",
      { v: "  const { data } = await admin.from('orders').select('*').eq('user_id', req.user.id);", c: "  const { data } = await asCaller(req).from('orders').select('*');", planted: 'k42a', severity: 'warning', title: 'A signed-in route reads orders through the secret-key client: row-level security never sees the caller, and the handler\'s own filter is all that scopes the rows', with: [{ file: 'server.js', find: 'const admin = createClient(' }] },
      "  res.json(200, data);",
      '});',
      '',
      "app.patch('/api/profile', async (req, res) => {",
      "  const user = await requireUser(req);",
      { v: "  const db = createClient(SUPABASE_URL, process.env.SUPABASE_SECRET_KEY);", c: '  const db = asCaller(req);', planted: 'k42b', severity: 'warning', title: 'A secret-key client made inside a route that acts for the signed-in user (after requireUser)' },
      "  await db.from('profiles').update({ display_name: req.body.displayName }).eq('id', user.id);",
      "  res.json(200, { ok: true });",
      '});',
      '',
      { line: "app.get('/api/admin/users', requireAdmin, async (req, res) => res.json(200, (await admin.from('profiles').select('*')).data));", decoy: 'x42-02', title: 'An admin route acting across users, behind requireAdmin: what the secret key is for' },
      { line: "app.post('/api/webhooks/stripe', verifyStripeSignature, async (req, res) => { await admin.from('orders').update({ status: 'paid' }).eq('id', req.body.orderId); res.json(200, { ok: true }); });", decoy: 'x42-03', title: 'A webhook: the server acting for itself, no signed-in user' },
      { line: "app.get('/api/products', async (req, res) => res.json(200, (await asCaller(req).from('products').select('*')).data));", decoy: 'x42-04', title: 'A route using a client made with the publishable key' },
      '',
      "app.listen(3000, '127.0.0.1');",
    ],
    'server/auth.js': [
      SERVER_HEADER,
      "import { jwtVerify } from 'jose';",
      'const KEY = new TextEncoder().encode(process.env.JWT_SECRET);',
      "export const requireUser = async (req, res, next) => { req.user = await userFrom(req); if (!req.user) throw new Error('401'); if (next) await next(); return req.user; };",
      "export const requireAdmin = async (req, res, next) => { const user = await requireUser(req); if (user.role !== 'admin') throw new Error('403'); await next(); };",
      "export const verifyStripeSignature = async (req, res, next) => { if (!req.headers['stripe-signature']) throw new Error('400'); await next(); };",
      'async function userFrom(req) { const { payload } = await jwtVerify((req.headers.authorization ?? \'\').slice(7), KEY); return payload; }',
    ],
    'jobs/purge.js': [
      SERVER_HEADER,
      "import { createClient } from '@supabase/supabase-js';",
      '',
      { line: "const admin = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);", decoy: 'x42-05', title: 'A nightly job that acts across users: no request, no caller' },
      "await admin.from('carts').delete().lt('updated_at', new Date(Date.now() - 30 * 864e5).toISOString());",
    ],
  },
}];

// The server pairs' shared stubs: a database with node-postgres's shape
// (db.query(text, params) -> { rows }), answering nothing, and session
// middleware. Standard library only, so every server runs as it is.
const DB_STUB = [
  SERVER_HEADER,
  '// node-postgres shape, no database: every query answers no rows.',
  'export const db = { query: async (text, params = []) => ({ rows: [], rowCount: 0, text, params }) };',
].join('\n') + '\n';
const AUTH_STUB = [
  SERVER_HEADER,
  "// Sessions by cookie. Each fixture user's id is a fixed uuid.",
  "const SESSIONS = { 'alice-session': { id: '00000000-0000-4000-8000-00000000a11c', role: 'customer' }, 'mallory-session': { id: '00000000-0000-4000-8000-0000000ba11e', role: 'customer' }, 'admin-session': { id: '00000000-0000-4000-8000-0000000ad414', role: 'admin' } };",
  "export const sessionOf = (req) => SESSIONS[(req.headers.cookie ?? '').match(/(?:^|; )session=([^;]+)/)?.[1]] ?? null;",
  "export const requireUser = async (req, res, next) => { req.user = sessionOf(req); if (!req.user) return res.json(401, { error: 'sign in' }); await next(); };",
  "export const requireAdmin = async (req, res, next) => { req.user = sessionOf(req); if (req.user?.role !== 'admin') return res.json(403, { error: 'forbidden' }); await next(); };",
  "export const requireRole = (role) => async (req, res, next) => { req.user = sessionOf(req); if (req.user?.role !== role) return res.json(403, { error: 'forbidden' }); await next(); };",
].join('\n') + '\n';
const SHOP_MIGRATION = [
  '-- Kerckhoffs fixture. Local only, never deployed.',
  'create table orders (id uuid primary key, user_id uuid not null, status text not null, total_cents integer not null);',
  'create table products (id uuid primary key, name text not null, price_cents integer not null);',
  'create table invoices (id uuid primary key, order_id uuid not null, user_id uuid not null, pdf_path text not null);',
].join('\n') + '\n';
const serverFiles = (name) => ({ 'package.fixture.json': serverManifest(name), 'server/router.js': ROUTER, 'server/db.js': DB_STUB, 'server/auth.js': AUTH_STUB, 'db/migrations/0001_shop.sql': SHOP_MIGRATION });
const SERVER_IMPORTS = ["import { createApp } from './server/router.js';", "import { db } from './server/db.js';", "import { requireUser, requireAdmin, sessionOf } from './server/auth.js';", '', 'const app = createApp();', ''];

// The Next.js App Router forms (lib/next.js). Each route-based check has a
// second app, next-shop/, written for the App Router: route handlers under
// app/**/route.ts, server actions in 'use server' files, and middleware.ts
// with a matcher, all TypeScript. Nothing is installed: the manifest names
// next only so the project reads as a Next.js app.
const NEXT_HEADER = '// Kerckhoffs fixture. Local only, never deployed, never installed.';
const nextManifest = (name, extra = {}) => JSON.stringify({ name, version: '0.0.0', private: true, description: 'Kerckhoffs fixture. Never installed, never published.', scripts: { build: 'next build', start: 'next start' }, dependencies: { next: '15.5.4', react: '19.1.1', 'react-dom': '19.1.1', ...extra } }, null, 2) + '\n';
const NEXT_DB = [
  NEXT_HEADER,
  '// A query function shaped like node-postgres, with no database behind it.',
  'type Result = { rows: Record<string, unknown>[]; rowCount: number };',
  'export const db = {',
  '  async query(text: string, params: unknown[] = []): Promise<Result> {',
  '    void text; void params;',
  '    return { rows: [], rowCount: 0 };',
  '  },',
  '};',
].join('\n') + '\n';
const NEXT_AUTH = [
  NEXT_HEADER,
  "import { cookies } from 'next/headers';",
  '',
  "export type Session = { user: { id: string; email: string; role: 'customer' | 'admin' } };",
  '',
  '// Fixture sessions by cookie value; a real app verifies a signed cookie.',
  'const SESSIONS: Record<string, Session> = {',
  "  'session-a': { user: { id: '7d1c2a4e-0000-4000-8000-00000000000a', email: 'alice@example.test', role: 'customer' } },",
  "  'session-b': { user: { id: '7d1c2a4e-0000-4000-8000-00000000000b', email: 'bob@example.test', role: 'customer' } },",
  '};',
  '',
  'export async function auth(): Promise<Session | null> {',
  "  const value = (await cookies()).get('session')?.value;",
  '  return value ? SESSIONS[value] ?? null : null;',
  '}',
].join('\n') + '\n';
const NEXT_MIGRATION = [
  '-- Kerckhoffs fixture. Local only, never deployed.',
  'create table orders (id uuid primary key, user_id uuid not null, status text not null, total_cents integer not null, note text);',
  'create table addresses (id uuid primary key, user_id uuid not null, line1 text not null, city text not null);',
  'create table products (id uuid primary key, name text not null, price_cents integer not null, stock integer not null);',
].join('\n') + '\n';
const nextFiles = (name, extra) => ({ 'package.fixture.json': nextManifest(name, extra), 'tsconfig.json': '{ "compilerOptions": { "paths": { "@/*": ["./*"] } } }\n', 'lib/db.ts': NEXT_DB, 'lib/auth.ts': NEXT_AUTH, 'db/migrations/0001_shop.sql': NEXT_MIGRATION });
const NEXT_IMPORTS = ["import { NextResponse } from 'next/server';", "import { auth } from '@/lib/auth';", "import { db } from '@/lib/db';", ''];
const ACTION_IMPORTS = ["'use server';", '', "import { auth } from '@/lib/auth';", "import { db } from '@/lib/db';", ''];

// object-ownership (k06, AUZ-01): a signed-in route that reads or changes a
// record by an id from the request without comparing its owner with the
// caller. Decoys: public products by id, a signed-in product read (no owner
// column), a handler that compares the owner, a list scoped to the caller,
// and an admin route.
const OBJECT_OWNERSHIP_APPS = [{
  dir: '',
  files: {
    ...serverFiles('kerckhoffs-fixture-k06'),
    'server.js': [
      SERVER_HEADER,
      ...SERVER_IMPORTS,
      "app.get('/api/orders/:id', requireUser, async (req, res) => {",
      { v: "  const { rows } = await db.query('select * from orders where id = $1', [req.params.id]);", c: "  const { rows } = await db.query('select * from orders where id = $1 and user_id = $2', [req.params.id, req.user.id]);", planted: 'k06a', title: 'GET /api/orders/:id loads the order by the id in the path and returns it, never comparing its owner with the signed-in caller' },
      "  if (!rows[0]) return res.json(404, { error: 'not found' });",
      '  res.json(200, rows[0]);',
      '});',
      '',
      "app.post('/api/orders/cancel', requireUser, async (req, res) => {",
      '  const orderId = req.body.orderId;',
      { v: "  await db.query(\"update orders set status = 'cancelled' where id = $1\", [orderId]);", c: "  await db.query(\"update orders set status = 'cancelled' where id = $1 and user_id = $2\", [orderId, req.user.id]);", planted: 'k06b', title: 'POST /api/orders/cancel cancels the order whose id the body names, anyone\'s', with: [{ file: 'server.js', find: 'const orderId = req.body.orderId;' }] },
      "  res.json(200, { ok: true });",
      '});',
      '',
      { line: "app.get('/api/products/:id', async (req, res) => res.json(200, (await db.query('select * from products where id = $1', [req.params.id])).rows[0]));", decoy: 'x06-01', title: 'A public product page by id: no caller, shared rows' },
      { line: "app.get('/api/catalogue/:id', requireUser, async (req, res) => res.json(200, (await db.query('select name, price_cents from products where id = $1', [req.params.id])).rows[0]));", expected: 'x06-02', severity: 'info', title: 'Check by hand: a signed-in read by id of products, which the migrations create with no owner column' },
      "app.get('/api/invoices/:id', requireUser, async (req, res) => {",
      { line: "  const { rows } = await db.query('select * from invoices where id = $1', [req.params.id]);", decoy: 'x06-03', title: 'Loads the invoice by id, then compares its owner with the caller before answering' },
      "  if (!rows[0] || rows[0].user_id !== req.user.id) return res.json(404, { error: 'not found' });",
      '  res.json(200, rows[0]);',
      '});',
      { line: "app.get('/api/orders', requireUser, async (req, res) => res.json(200, (await db.query('select * from orders where user_id = $1', [req.user.id])).rows));", decoy: 'x06-04', title: 'The caller\'s own orders, by the session, no id from the request' },
      { line: "app.get('/api/admin/orders/:id', requireAdmin, async (req, res) => res.json(200, (await db.query('select * from orders where id = $1', [req.params.id])).rows[0]));", decoy: 'x06-05', title: 'An admin route reading any order by id, behind requireAdmin' },
      '',
      "app.listen(3000, '127.0.0.1');",
    ],
  },
}, {
  // The App Router form: a route handler that loads an order by the id in
  // its path, and a server action that deletes an address by the id in its
  // form, each after checking only that someone is signed in.
  dir: 'next-shop',
  files: {
    ...nextFiles('kerckhoffs-fixture-k06-next'),
    'app/api/orders/[id]/route.ts': [
      NEXT_HEADER,
      ...NEXT_IMPORTS,
      'export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {',
      '  const session = await auth();',
      "  if (!session) return NextResponse.json({ error: 'sign in' }, { status: 401 });",
      '  const { id } = await params;',
      { v: "  const { rows } = await db.query('select id, status, total_cents from orders where id = $1', [id]);", c: "  const { rows } = await db.query('select id, status, total_cents from orders where id = $1 and user_id = $2', [id, session.user.id]);", planted: 'k06Na', title: 'App Router: GET /api/orders/:id loads the order by the id in its path for any signed-in caller, never comparing its owner', with: [{ file: 'app/api/orders/[id]/route.ts', find: 'const { id } = await params;' }] },
      "  if (!rows[0]) return NextResponse.json({ error: 'not found' }, { status: 404 });",
      '  return NextResponse.json(rows[0]);',
      '}',
    ],
    'app/api/products/[id]/route.ts': [
      NEXT_HEADER,
      "import { NextResponse } from 'next/server';",
      "import { db } from '@/lib/db';",
      '',
      '// The catalogue is public.',
      'export async function GET(_request: Request, ctx: { params: Promise<{ id: string }> }) {',
      { line: "  const { rows } = await db.query('select id, name, price_cents from products where id = $1', [(await ctx.params).id]);", decoy: 'x06N-01', title: 'App Router: a public product read by id, with no caller' },
      '  return NextResponse.json(rows[0] ?? null);',
      '}',
    ],
    'app/api/orders/route.ts': [
      NEXT_HEADER,
      ...NEXT_IMPORTS,
      'export async function GET() {',
      '  const session = await auth();',
      "  if (!session) return NextResponse.json({ error: 'sign in' }, { status: 401 });",
      { line: "  const { rows } = await db.query('select id, status from orders where user_id = $1', [session.user.id]);", decoy: 'x06N-02', title: "App Router: the caller's own orders, by the session, with no id from the request" },
      '  return NextResponse.json(rows);',
      '}',
    ],
    'app/account/addresses/actions.ts': [
      ...ACTION_IMPORTS,
      'export async function deleteAddress(formData: FormData) {',
      '  const session = await auth();',
      "  if (!session) throw new Error('sign in');",
      "  const addressId = String(formData.get('addressId'));",
      { v: "  await db.query('delete from addresses where id = $1', [addressId]);", c: "  await db.query('delete from addresses where id = $1 and user_id = $2', [addressId, session.user.id]);", planted: 'k06Nb', title: "App Router: the server action deleteAddress deletes the address whose id the form names, anyone's", with: [{ file: 'app/account/addresses/actions.ts', find: "const addressId = String(formData.get('addressId'));" }] },
      '}',
      '',
      'export async function renameAddress(formData: FormData) {',
      '  const session = await auth();',
      "  if (!session) throw new Error('sign in');",
      { line: "  await db.query('update addresses set line1 = $1 where id = $2 and user_id = $3', [String(formData.get('line1')), String(formData.get('addressId')), session.user.id]);", decoy: 'x06N-03', title: 'App Router: a server action that scopes its update to the signed-in owner' },
      '}',
    ],
  },
}];

// unauthenticated-write (k07, AUZ-02): a state-changing route with a path
// to its write that no authentication check is on. k07a is the shape from
// the research: the ownership check runs only inside if (session), so an
// anonymous request skips it. Decoys: open sign-up and contact forms, a
// webhook, a top-level guard, middleware, an app.use prefix, and a write
// made only for signed-in callers. In next-shop, server actions wrapped in
// try: guards that throw to a catch that returns are decoys, and k07Nc's
// guard throws to a catch that only logs.
const UNAUTH_WRITE_APPS = [{
  dir: '',
  files: {
    ...serverFiles('kerckhoffs-fixture-k07'),
    'db/migrations/0002_sellers.sql': ['-- Kerckhoffs fixture. Local only, never deployed.', 'alter table products add column seller_id uuid;', 'create table messages (id uuid primary key, email text not null, body text not null);', 'create table product_views (product_id uuid not null, user_id uuid not null);'],
    'server.js': [
      SERVER_HEADER,
      ...SERVER_IMPORTS,
      '// Sellers delete their own products.',
      { v: "app.delete('/api/products/:id', async (req, res) => {", c: "app.delete('/api/products/:id', requireUser, async (req, res) => {", planted: 'k07a', title: 'DELETE /api/products/:id checks the seller only inside if (session): a request with no session skips the check and deletes', with: [{ file: 'server.js', find: "query('delete from products" }] },
      '  const session = sessionOf(req) ?? req.user;',
      '  if (session) {',
      "    const { rows } = await db.query('select seller_id from products where id = $1', [req.params.id]);",
      "    if (rows[0]?.seller_id !== session.id) return res.json(403, { error: 'not yours' });",
      '  }',
      "  await db.query('delete from products where id = $1', [req.params.id]);",
      '  res.json(200, { ok: true });',
      '});',
      '',
      { v: "app.patch('/api/products/:id/price', async (req, res) => {", c: "app.patch('/api/products/:id/price', requireAdmin, async (req, res) => {", planted: 'k07b', title: 'PATCH /api/products/:id/price changes a price with nothing on the route authenticating the caller', with: [{ file: 'server.js', find: "query('update products set price_cents" }] },
      "  await db.query('update products set price_cents = $1 where id = $2', [req.body.priceCents, req.params.id]);",
      '  res.json(200, { ok: true });',
      '});',
      '',
      { line: "app.post('/api/signup', async (req, res) => { await db.query('insert into users (email) values ($1)', [req.body.email]); res.json(201, { ok: true }); });", decoy: 'x07-01', title: 'Sign-up: a POST meant to be open, which never reads a session' },
      { line: "app.post('/api/contact', async (req, res) => { await db.query('insert into messages (email, body) values ($1, $2)', [req.body.email, req.body.body]); res.json(201, { ok: true }); });", decoy: 'x07-02', title: 'A contact form: open by design' },
      "app.delete('/api/cart/items/:id', async (req, res) => {",
      '  const session = sessionOf(req);',
      { line: "  if (!session) return res.json(401, { error: 'sign in' });", decoy: 'x07-03', title: 'A top-level guard refuses a missing session before the write' },
      "  await db.query('delete from cart_items where id = $1 and user_id = $2', [req.params.id, session.id]);",
      '  res.json(200, { ok: true });',
      '});',
      { line: "app.put('/api/profile', requireUser, async (req, res) => { await db.query('update profiles set display_name = $1 where id = $2', [req.body.displayName, req.user.id]); res.json(200, { ok: true }); });", decoy: 'x07-04', title: 'Auth middleware on the route' },
      { line: "app.use('/api/admin', requireAdmin);", decoy: 'x07-05', title: 'An app.use prefix guarding every admin route registered after it' },
      "app.delete('/api/admin/products/:id', async (req, res) => { await db.query('delete from products where id = $1', [req.params.id]); res.json(200, { ok: true }); });",
      "app.post('/api/products/:id/view', async (req, res) => {",
      '  const session = sessionOf(req);',
      { line: "  if (session) await db.query('insert into product_views (product_id, user_id) values ($1, $2)', [req.params.id, session.id]);", decoy: 'x07-06', title: 'A write made only for signed-in callers, inside if (session): an anonymous request writes nothing' },
      '  res.json(204, null);',
      '});',
      '',
      "app.listen(3000, '127.0.0.1');",
    ],
  },
}, {
  // The App Router form: a handler whose ownership check runs only for a
  // signed-in caller (session && ...), and a route the middleware's matcher
  // leaves out while its handler counts on the middleware.
  dir: 'next-shop',
  files: {
    ...nextFiles('kerckhoffs-fixture-k07-next'),
    'middleware.ts': [
      NEXT_HEADER,
      "import { NextResponse } from 'next/server';",
      "import { auth } from '@/lib/auth';",
      '',
      '// Every matched path needs a session that lib/auth.ts knows.',
      'export async function middleware() {',
      "  if (!(await auth())) return NextResponse.json({ error: 'sign in' }, { status: 401 });",
      '  return NextResponse.next();',
      '}',
      '',
      'export const config = {',
      { v: "  matcher: ['/api/account/:path*', '/api/cart/:path*'],", c: "  matcher: ['/api/account/:path*', '/api/cart/:path*', '/api/profile'],", planted: 'k07Nb', title: 'App Router: PATCH /api/profile counts on middleware.ts to refuse anonymous requests, and the matcher leaves /api/profile out', with: [{ file: 'app/api/profile/route.ts', find: "query('update profiles" }] },
      '};',
    ],
    'app/api/profile/route.ts': [
      NEXT_HEADER,
      ...NEXT_IMPORTS,
      '// middleware.ts refuses requests with no session.',
      'export async function PATCH(request: Request) {',
      '  const session = await auth();',
      '  const { displayName } = await request.json();',
      "  await db.query('update profiles set display_name = $1 where user_id = $2', [displayName, session?.user.id]);",
      '  return NextResponse.json({ ok: true });',
      '}',
    ],
    'app/api/reviews/[id]/route.ts': [
      NEXT_HEADER,
      ...NEXT_IMPORTS,
      'async function authorOf(id: string): Promise<string | undefined> {',
      "  const { rows } = await db.query('select user_id from reviews where id = $1', [id]);",
      '  return rows[0]?.user_id as string | undefined;',
      '}',
      '',
      'export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {',
      '  const session = await auth();',
      '  const { id } = await params;',
      { v: "  if (session && (await authorOf(id)) !== session.user.id) return NextResponse.json({ error: 'not yours' }, { status: 403 });", c: "  if (!session || (await authorOf(id)) !== session.user.id) return NextResponse.json({ error: 'not yours' }, { status: 403 });", planted: 'k07Na', title: 'App Router: DELETE /api/reviews/:id checks the author only when there is a session (session && ...): a request with none skips the check and deletes', with: [{ file: 'app/api/reviews/[id]/route.ts', find: "query('delete from reviews" }] },
      "  await db.query('delete from reviews where id = $1', [id]);",
      '  return new Response(null, { status: 204 });',
      '}',
    ],
    'app/api/cart/items/[id]/route.ts': [
      NEXT_HEADER,
      ...NEXT_IMPORTS,
      'export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {',
      '  const session = await auth();',
      { line: "  await db.query('delete from cart_items where id = $1 and user_id = $2', [(await params).id, session!.user.id]);", decoy: 'x07N-01', title: "App Router: a write under a path middleware.ts's matcher covers (/api/cart/:path*)" },
      '  return new Response(null, { status: 204 });',
      '}',
    ],
    'app/api/newsletter/route.ts': [
      NEXT_HEADER,
      "import { NextResponse } from 'next/server';",
      "import { db } from '@/lib/db';",
      '',
      'export async function POST(request: Request) {',
      '  const { email } = await request.json();',
      { line: "  await db.query('insert into subscribers (email) values ($1)', [email]);", expected: 'x07N-02', severity: 'info', title: 'Check by hand: a newsletter sign-up is open by its name alone, and nothing in the code says it is meant to be' },
      '  return NextResponse.json({ ok: true }, { status: 201 });',
      '}',
    ],
    'app/reviews/actions.ts': [
      ...ACTION_IMPORTS,
      'export async function postReview(formData: FormData) {',
      '  const session = await auth();',
      { line: "  if (!session) throw new Error('sign in');", decoy: 'x07N-03', title: 'App Router: a server action that refuses a missing session before its write' },
      "  await db.query('insert into reviews (product_id, user_id, body) values ($1, $2, $3)', [String(formData.get('productId')), session.user.id, String(formData.get('body'))]);",
      '}',
    ],
    // Server actions that wrap their body in try: a guard that throws
    // refuses only when the catch leaves too.
    'app/billing/actions.ts': [
      ...ACTION_IMPORTS,
      'export async function cancelPlan() {',
      '  try {',
      '    const session = await auth();',
      { line: "    if (!session) throw new Error('sign in');", decoy: 'x07N-04', title: 'App Router: a server action whose whole body is in a try; the guard throws to a catch that returns, so a missing session never reaches the write' },
      "    await db.query('update plans set cancelled_at = now() where user_id = $1', [session.user.id]);",
      '    return { ok: true };',
      '  } catch {',
      "    return { error: 'could not cancel the plan' };",
      '  }',
      '}',
      '',
      'export async function renameTeam(formData: FormData) {',
      '  let session: Awaited<ReturnType<typeof auth>> = null;',
      '  try {',
      '    session = await auth();',
      { line: "    if (!session) throw new Error('sign in');", decoy: 'x07N-05', title: 'App Router: a guard in a try that throws to a catch that returns, before a write after the try' },
      '  } catch {',
      "    return { error: 'sign in' };",
      '  }',
      "  await db.query('update teams set name = $1 where owner_id = $2', [String(formData.get('name')), session.user.id]);",
      '  return { ok: true };',
      '}',
      '',
      'export async function chooseCurrency(formData: FormData) {',
      '  let session: Awaited<ReturnType<typeof auth>> = null;',
      '  try {',
      '    session = await auth();',
      "    if (!session) throw new Error('sign in');",
      '  } catch (error) {',
      '    console.error(error);',
      '  }',
      { v: "  await db.query('update accounts set currency = $1 where owner_id = $2', [String(formData.get('currency')), session?.user.id ?? null]);", c: "  await db.query('update accounts set currency = $1 where owner_id = $2', [String(formData.get('currency')), session!.user.id]);", planted: 'k07Nc', title: 'App Router: a guard in a try throws to a catch that only logs, so a request with no session falls through to the write after the try' },
      '  return { ok: true };',
      '}',
    ],
  },
}];

// client-only-auth (k08, AUZ-03): pages that check a flag in browser
// storage before calling routes that do not check the same thing. Decoys:
// a theme preference, a signed-in page whose route authenticates, a public
// catalogue read from it, an admin route behind requireAdmin, and one that
// compares the session user's role itself.
const CLIENT_ONLY_APPS = [{
  dir: '',
  files: {
    ...serverFiles('kerckhoffs-fixture-k08'),
    'server.js': [
      SERVER_HEADER,
      "import { createApp } from './server/router.js';",
      "import { db } from './server/db.js';",
      "import { requireUser, requireAdmin, requireRole } from './server/auth.js';",
      '',
      'const app = createApp();',
      '',
      { v: "app.get('/api/admin/stats', async (req, res) => {", c: "app.get('/api/admin/stats', requireAdmin, async (req, res) => {", planted: 'k08a', title: 'The admin page checks localStorage isAdmin; GET /api/admin/stats checks nothing', with: [{ file: 'public/admin.js', find: "localStorage.getItem('isAdmin')" }] },
      "  const { rows } = await db.query('select count(*) as orders, sum(total_cents) as revenue from orders');",
      '  res.json(200, rows[0]);',
      '});',
      { v: "app.post('/api/staff/refunds', requireUser, async (req, res) => {", c: "app.post('/api/staff/refunds', requireRole('staff'), async (req, res) => {", planted: 'k08b', title: 'The staff page checks localStorage role; POST /api/staff/refunds authenticates the caller but never checks their role', with: [{ file: 'public/staff.js', find: "localStorage.getItem('role')" }] },
      "  await db.query('insert into refunds (order_id, amount_cents) values ($1, $2)', [req.body.orderId, req.body.amountCents]);",
      '  res.json(201, { ok: true });',
      '});',
      { line: "app.get('/api/admin/orders', requireAdmin, async (req, res) => res.json(200, (await db.query('select * from orders')).rows));", decoy: 'x08-01', title: 'Called from the admin page, behind requireAdmin' },
      "app.get('/api/admin/users', requireUser, async (req, res) => {",
      { line: "  if (req.user.role !== 'admin') return res.json(403, { error: 'forbidden' });", decoy: 'x08-02', title: 'Called from the admin page; the handler compares the session user\'s role itself' },
      "  res.json(200, (await db.query('select id, email from users')).rows);",
      '});',
      { line: "app.get('/api/account', requireUser, async (req, res) => res.json(200, (await db.query('select * from profiles where id = $1', [req.user.id])).rows[0]));", decoy: 'x08-03', title: 'Called from a page that checks localStorage loggedIn; the route authenticates' },
      { line: "app.get('/api/products', async (req, res) => res.json(200, (await db.query('select * from products')).rows));", decoy: 'x08-04', title: 'A public catalogue read, called from a signed-in page: nothing private' },
      '',
      "app.listen(3000, '127.0.0.1');",
    ],
    'public/admin.js': [
      '// Kerckhoffs fixture. Local only, never deployed.',
      '// The admin dashboard, shown to admins.',
      "if (localStorage.getItem('isAdmin') !== 'true') location.href = '/';",
      "const stats = await (await fetch('/api/admin/stats')).json();",
      "const orders = await (await fetch('/api/admin/orders')).json();",
      "const users = await (await fetch('/api/admin/users')).json();",
      "document.querySelector('#stats').textContent = `${stats.orders} orders, ${orders.length} open, ${users.length} users`;",
    ],
    'public/staff.js': [
      '// Kerckhoffs fixture. Local only, never deployed.',
      "if (localStorage.getItem('role') !== 'staff') location.replace('/');",
      "document.querySelector('#refund').addEventListener('submit', async (e) => {",
      '  e.preventDefault();',
      "  await fetch('/api/staff/refunds', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ orderId: e.target.orderId.value, amountCents: Number(e.target.amount.value) }) });",
      '});',
    ],
    'public/account.js': [
      '// Kerckhoffs fixture. Local only, never deployed.',
      "if (!localStorage.getItem('loggedIn')) location.href = '/login';",
      { line: "document.body.dataset.theme = localStorage.getItem('theme') ?? 'light';", decoy: 'x08-05', title: 'A theme preference in browser storage: no rule rests on it' },
      "const me = await (await fetch('/api/account')).json();",
      "const products = await (await fetch('/api/products')).json();",
      "document.querySelector('#hello').textContent = `${me.display_name}: ${products.length} products`;",
    ],
  },
}];

// jwt-unverified (k09, AUZ-09): the server reads a token's claims without
// verifying it, by a decode function or by hand, or verifies with the
// expiry check off. Decoys: a page decoding its own token to show a name,
// a decode of the header to find the key before a verify, a verify done
// right, and a test helper signing tokens.
const JWT_APPS = [{
  dir: '',
  files: {
    'package.fixture.json': serverManifest('kerckhoffs-fixture-k09', { jsonwebtoken: '9.0.2', 'jwt-decode': '4.0.0' }),
    'server/router.js': ROUTER,
    'server/db.js': DB_STUB,
    'server.js': [
      SERVER_HEADER,
      "import { createApp } from './server/router.js';",
      "import { db } from './server/db.js';",
      "import { requireUser, refresh } from './server/session.js';",
      '',
      'const app = createApp();',
      "app.get('/api/me', requireUser, async (req, res) => res.json(200, (await db.query('select * from profiles where id = $1', [req.user.id])).rows[0]));",
      "app.post('/api/session/refresh', refresh);",
      "app.listen(3000, '127.0.0.1');",
    ],
    'server/session.js': [
      SERVER_HEADER,
      "import jwt from 'jsonwebtoken';",
      "import { keyFor } from './keys.js';",
      '',
      'const SECRET = process.env.JWT_SECRET;',
      '',
      'export const requireUser = async (req, res, next) => {',
      "  const token = (req.headers.authorization ?? '').replace(/^Bearer /, '');",
      { v: '  const claims = jwt.decode(token);', c: "  const claims = jwt.verify(token, SECRET, { algorithms: ['HS256'] });", planted: 'k09a', title: 'The API reads the user id from the bearer token with jwt.decode, never checking the signature' },
      "  if (!claims?.sub) return res.json(401, { error: 'sign in' });",
      '  req.user = { id: claims.sub, role: claims.role };',
      '  await next();',
      '};',
      '',
      '// Older pages still send the session as a cookie.',
      'export function userFromCookie(req) {',
      "  const cookieToken = (req.headers.cookie ?? '').match(/(?:^|; )session=([^;]+)/)?.[1] ?? '';",
      { v: "  const payload = JSON.parse(Buffer.from(cookieToken.split('.')[1], 'base64url').toString());", c: "  const payload = jwt.verify(cookieToken, SECRET, { algorithms: ['HS256'] });", planted: 'k09b', title: 'The cookie session\'s payload parsed by hand from base64, never verified' },
      '  return payload.sub;',
      '}',
      '',
      'export const refresh = async (req, res) => {',
      { v: "  const claims = jwt.verify(req.body.refreshToken, SECRET, { algorithms: ['HS256'], ignoreExpiration: true });", c: "  const claims = jwt.verify(req.body.refreshToken, SECRET, { algorithms: ['HS256'] });", planted: 'k09c', title: 'A refresh token verified with ignoreExpiration: true, so an expired one still mints new sessions' },
      "  res.json(200, { token: jwt.sign({ sub: claims.sub, role: claims.role }, SECRET, { algorithm: 'HS256', expiresIn: '15m' }) });",
      '};',
      '',
      '// Tokens from the identity provider: the header names the key.',
      'export function verifyIdToken(idToken) {',
      { line: '  const { header } = jwt.decode(idToken, { complete: true });', decoy: 'x09-01', title: 'A decode of the header to choose the key, then a verify of the same token' },
      "  return jwt.verify(idToken, keyFor(header.kid), { algorithms: ['RS256'] });",
      '}',
      { line: "export const verifyStaff = (staffToken) => jwt.verify(staffToken, SECRET, { algorithms: ['HS256'], maxAge: '15m' });", decoy: 'x09-02', title: 'A verify with an allow-list and the expiry checks on' },
    ],
    'server/keys.js': [SERVER_HEADER, '// The identity provider\'s public keys by id, from configuration.', "export const keyFor = (kid) => process.env[`IDP_KEY_${kid}`];"],
    'public/app.js': [
      '// Kerckhoffs fixture. Local only, never deployed.',
      "import { jwtDecode } from 'jwt-decode';",
      { line: "const { name } = jwtDecode(localStorage.getItem('token') ?? '');", decoy: 'x09-03', title: 'The page decodes its own token to greet the user: the server verifies it on every request' },
      "document.querySelector('#hello').textContent = `Hello, ${name}`;",
      "await fetch('/api/me', { headers: { Authorization: `Bearer ${localStorage.getItem('token')}` } });",
    ],
    'test/helpers.js': [
      SERVER_HEADER,
      "import jwt from 'jsonwebtoken';",
      { line: "export const tokenFor = (sub) => jwt.sign({ sub }, process.env.JWT_SECRET, { algorithm: 'HS256', expiresIn: '5m' });", decoy: 'x09-04', title: 'A test helper signing tokens' },
    ],
  },
}];

// deny-by-default (k41, AUZ-04): auth applied by a list of protected
// prefixes, so routes outside it start open. k41a a PROTECTED list tested
// in middleware, k41b auth mounted on two admin prefixes. Decoys, in a
// third app: a rate limiter on a prefix, a list of signed webhook paths,
// and global auth after the public sign-in route.
const DENY_APPS = [{
  dir: '',
  files: {
    ...serverFiles('kerckhoffs-fixture-k41'),
    'server.js': [
      SERVER_HEADER,
      ...SERVER_IMPORTS,
      { v: "const PROTECTED = ['/api/orders', '/api/account'];", c: "const PUBLIC = ['/api/login', '/api/products'];", planted: 'k41a', title: 'Sessions are asked for only on the paths in PROTECTED: GET /api/invoices/:id, added later, starts open' },
      { v: "app.use((req, res, next) => (PROTECTED.some((p) => req.path.startsWith(p)) ? requireUser(req, res, next) : next()));", c: "app.use((req, res, next) => (PUBLIC.includes(req.path) ? next() : requireUser(req, res, next)));", fixes: 'k41a' },
      '',
      "app.post('/api/login', async (req, res) => res.json(200, { ok: true }));",
      "app.get('/api/products', async (req, res) => res.json(200, (await db.query('select * from products')).rows));",
      "app.get('/api/orders/:id', async (req, res) => res.json(200, (await db.query('select * from orders where id = $1 and user_id = $2', [req.params.id, req.user.id])).rows[0]));",
      "app.get('/api/account', async (req, res) => res.json(200, (await db.query('select * from profiles where id = $1', [req.user.id])).rows[0]));",
      "app.get('/api/invoices/:id', async (req, res) => res.json(200, (await db.query('select * from invoices where id = $1 and user_id = $2', [req.params.id, req.user?.id])).rows[0]));",
      '',
      "app.listen(3000, '127.0.0.1');",
    ],
  },
}, {
  dir: 'admin',
  files: {
    ...serverFiles('kerckhoffs-fixture-k41-admin'),
    'server.js': [
      SERVER_HEADER,
      ...SERVER_IMPORTS,
      { v: "app.use('/admin/orders', requireAdmin);", c: "app.use('/admin', requireAdmin);", planted: 'k41b', title: 'requireAdmin mounted on /admin/orders and /admin/users only: POST /admin/refunds starts open' },
      { v: "app.use('/admin/users', requireAdmin);", c: '// Every /admin route is behind requireAdmin, above.', fixes: 'k41b' },
      '',
      "app.get('/admin/orders', async (req, res) => res.json(200, (await db.query('select * from orders')).rows));",
      "app.get('/admin/users', async (req, res) => res.json(200, (await db.query('select id, email from users')).rows));",
      "app.post('/admin/refunds', async (req, res) => { await db.query('insert into refunds (order_id, amount_cents) values ($1, $2)', [req.body.orderId, req.body.amountCents]); res.json(201, { ok: true }); });",
      '',
      "app.listen(3001, '127.0.0.1');",
    ],
  },
}, {
  dir: 'support',
  files: {
    ...serverFiles('kerckhoffs-fixture-k41-support'),
    'server.js': [
      SERVER_HEADER,
      ...SERVER_IMPORTS,
      'const rateLimit = async (req, res, next) => next();',
      "const verifySignature = async (req, res, next) => (req.headers['x-signature'] ? next() : res.json(401, { error: 'unsigned' }));",
      { line: "app.use('/support', rateLimit);", decoy: 'x41-01', title: 'A rate limiter mounted on a prefix: not auth' },
      "const SIGNED = ['/support/hooks/email'];",
      { line: "app.use((req, res, next) => (SIGNED.includes(req.path) ? verifySignature(req, res, next) : next()));", decoy: 'x41-02', title: 'A list of webhook paths that must carry a signature: not a list of the only protected paths' },
      "app.post('/support/hooks/email', async (req, res) => { await db.query('insert into tickets (body) values ($1)', [req.body.text]); res.json(200, { ok: true }); });",
      "app.post('/support/login', async (req, res) => res.json(200, { ok: true }));",
      { line: 'app.use(requireUser);', decoy: 'x41-03', title: 'Auth for every route registered after the public sign-in: deny by default' },
      "app.get('/support/tickets', async (req, res) => res.json(200, (await db.query('select * from tickets where user_id = $1', [req.user.id])).rows));",
      '',
      "app.listen(3002, '127.0.0.1');",
    ],
  },
}, {
  // Backends in languages Kerckhoffs does not read: each gets an info note,
  // never silence. Their manifests carry .fixture names so no tool takes
  // them for real ones; the test copy has the real names.
  dir: 'py-api',
  files: {
    'requirements.fixture.txt': [
      '# Kerckhoffs fixture. Local only, never deployed, never installed.',
      { line: 'fastapi==0.115.0', expected: 'n41-python', severity: 'info', title: 'Routes in Python are not read: a FastAPI service' },
      'uvicorn==0.30.6',
    ],
    'app/main.py': [
      '# Kerckhoffs fixture. Local only, never deployed.',
      'from fastapi import FastAPI',
      '',
      'app = FastAPI()',
      '',
      '@app.delete("/api/orders/{order_id}")',
      'def delete_order(order_id: str):',
      '    return {"deleted": order_id}',
    ],
  },
}, {
  dir: 'go-api',
  files: {
    'go.fixture.mod': ['// Kerckhoffs fixture. Local only, never deployed.', 'module example.com/kerckhoffs-fixture/go-api', '', 'go 1.24'],
    'main.go': [
      '// Kerckhoffs fixture. Local only, never deployed.',
      'package main',
      '',
      'import (',
      '\t"encoding/json"',
      { line: '\t"net/http"', expected: 'n41-go', severity: 'info', title: 'Routes in Go are not read: a server on net/http with no framework' },
      ')',
      '',
      'func main() {',
      '\thttp.HandleFunc("DELETE /api/orders/{id}", func(w http.ResponseWriter, r *http.Request) {',
      '\t\tjson.NewEncoder(w).Encode(map[string]string{"deleted": r.PathValue("id")})',
      '\t})',
      '\thttp.ListenAndServe("127.0.0.1:3003", nil)',
      '}',
    ],
  },
}, {
  dir: 'rb-api',
  files: {
    'Gemfile.fixture': [
      '# Kerckhoffs fixture. Local only, never deployed, never installed.',
      "source 'https://rubygems.org'",
      '',
      { line: "gem 'sinatra', '4.1.1'", expected: 'n41-ruby', severity: 'info', title: 'Routes in Ruby are not read: a Sinatra app' },
    ],
    'app.rb': ['# Kerckhoffs fixture. Local only, never deployed.', "require 'sinatra'", '', "delete '/api/orders/:id' do", "  { deleted: params['id'] }.to_s", 'end'],
  },
}, {
  dir: 'php-site',
  files: {
    'composer.fixture.json': [
      '{',
      '  "name": "kerckhoffs-fixture/php-site",',
      '  "description": "Kerckhoffs fixture. Local only, never deployed, never installed.",',
      '  "require": {',
      { line: '    "slim/slim": "4.14.0"', expected: 'n41-php', severity: 'info', title: 'Routes in PHP are not read: a Slim app' },
      '  }',
      '}',
    ],
    'public/index.php': ['<?php', '// Kerckhoffs fixture. Local only, never deployed.', "$app->delete('/api/orders/{id}', fn ($request, $response, $args) => $response);"],
  },
}, {
  // Not backends: a Python reporting script and a Go command-line tool.
  dir: 'py-tools',
  files: {
    'requirements.fixture.txt': ['# Kerckhoffs fixture. Local only, never deployed, never installed.', { line: 'pandas==2.2.3', decoy: 'x41-04', title: 'A Python manifest with no web framework: no routes, no note' }],
    'report.py': ['# Kerckhoffs fixture. Local only, never deployed.', 'import pandas as pd', '', 'print(pd.read_csv("orders.csv").total_cents.sum())'],
  },
}, {
  dir: 'go-cli',
  files: {
    'go.fixture.mod': ['// Kerckhoffs fixture. Local only, never deployed.', 'module example.com/kerckhoffs-fixture/go-cli', '', 'go 1.24'],
    'main.go': ['// Kerckhoffs fixture. Local only, never deployed.', 'package main', '', { line: 'import "fmt"', decoy: 'x41-05', title: 'A Go command-line tool: no net/http, no routes, no note' }, '', 'func main() { fmt.Println("orders exported") }'],
  },
}];

// secret-in-repo (k12, SEC-04): secrets in files git carries. k12a and
// k12b sit in an .env that the Vite template's *.local rule does not cover;
// k12c is a key written into source; k12d one in docker-compose.yml. The
// clean twin ignores .env*, reads the keys from the environment, and keeps
// .env.example. Decoys: a publishable key, settings that are not secrets,
// an empty value, an example file's placeholders, a documented test key in
// a test, and the same names in an ignored file.
const SECRET_REPO_APPS = [{
  dir: '',
  files: {
    'package.fixture.json': serverManifest('kerckhoffs-fixture-k12', { stripe: '17.0.0', '@clerk/backend': '1.21.0', '@google/genai': '1.0.0' }),
    '.gitignore': [
      'node_modules/',
      'dist/',
      { v: '*.local', c: '.env*', fixes: 'k12a' },
      { v: '# local overrides', c: '!.env.example', fixes: 'k12b' },
      { v: '# mail', c: '# mail: RESEND_API_KEY lives in .env, ignored above', fixes: 'k12i' },
      { v: '# sms', c: '# sms: TWILIO_AUTH_TOKEN lives in .env, ignored above', fixes: 'k12j' },
    ],
    '.env': [
      '# Local settings.',
      { line: `STRIPE_SECRET_KEY=sk_test_${MARK}`, planted: 'k12a', severity: 'warning', title: 'A Stripe secret key in .env, which no .gitignore rule covers (the template ignores *.local only)' },
      { line: `JWT_SECRET=${MARK}`, planted: 'k12b', severity: 'warning', title: 'A value under a name that says secret, in the same .env: a warning, the name the only evidence' },
      { line: `VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_${MARK}`, decoy: 'x12-01', title: 'A publishable key, public by design (SEC-03)' },
      { line: 'PORT=3000', decoy: 'x12-02', title: 'A setting that is not a secret' },
      { line: 'DATABASE_PASSWORD=', decoy: 'x12-03', title: 'A secret name with an empty value' },
      { line: `RESEND_API_KEY=${MARK}`, planted: 'k12i', severity: 'warning', title: "Resend's API key, known by the name Resend's documentation gives it (no documented prefix)" },
      { line: `TWILIO_AUTH_TOKEN=${MARK}`, planted: 'k12j', severity: 'warning', title: "Twilio's auth token, known by its documented name" },
      { line: `TWILIO_API_KEY=${TWILIO_SID_PLACEHOLDER}`, decoy: 'x12-11', title: 'A Twilio API key SID: an identifier sent beside the secret, not the secret' },
      { line: 'POSTMARK_SERVER_TOKEN=POSTMARK_API_TEST', decoy: 'x12-12', title: "Postmark's documented test token" },
      { line: 'DATABASE_URL=postgres://${PGUSER}:${PGPASSWORD}@db:5432/app', decoy: 'x12-13', title: 'A database URL whose user and password are filled in: only punctuation, a host, a port and a database name are written' },
      { line: 'CACHE_DATABASE_URL="redis://:${REDIS_PASSWORD}@cache:6379"', decoy: 'x12-14', title: 'A double-quoted Redis URL whose password is filled in' },
      { v: "QUEUE_DATABASE_URL='postgres://${QUEUE_USER}:${QUEUE_PASSWORD}@queue:5432/jobs'", c: 'QUEUE_DATABASE_URL="postgres://${QUEUE_USER}:${QUEUE_PASSWORD}@queue:5432/jobs"', planted: 'k12l', severity: 'warning', title: 'A single-quoted value, which dotenv-expand never expands: its ${...} is written text' },
      { v: `ANALYTICS_DATABASE_URL=postgres://\${PGUSER}:\${PGPASSWORD}@db:5432/${'KERCKHOFFSFIXTURENOTATOKEN0123456789'.repeat(2)}`, c: 'ANALYTICS_DATABASE_URL=postgres://${PGUSER}:${PGPASSWORD}@db:5432/analytics', planted: 'k12m', severity: 'warning', title: 'A database URL whose path is a 72-character token, longer than any database name' },
    ],
    '.env.example': [
      '# Copy to .env and fill in.',
      'STRIPE_SECRET_KEY=',
      { line: 'JWT_SECRET=change-me', decoy: 'x12-04', title: 'A placeholder in the committed example file' },
      { line: 'DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres', decoy: 'x12-07', title: "The local database's default URL, on this machine" },
      { line: 'DIRECT_URL=postgresql://postgres.ref:[YOUR-PASSWORD]@aws-0-eu-west-1.pooler.supabase.com:5432/postgres', decoy: 'x12-08', title: 'A database URL with a placeholder for the password' },
    ],
    'server/db.js': [
      SERVER_HEADER,
      "import pg from 'pg';",
      '',
      { v: `export const pool = new pg.Pool({ connectionString: 'postgres://shop:${MARK}@db.shop-fixture.internal:5432/shop' });`, c: 'export const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });', planted: 'k12e', title: 'A PostgreSQL connection string with its password, written into source' },
    ],
    'server/ai.js': [
      SERVER_HEADER,
      "import { GoogleGenAI } from '@google/genai';",
      '',
      { v: `export const ai = new GoogleGenAI({ apiKey: '${GOOGLE_KEY_PLACEHOLDER}' });`, c: 'export const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });', planted: 'k12g', title: 'A Google API key written into source, in a project that uses the Gemini API' },
    ],
    'server/deploy.js': [
      SERVER_HEADER,
      "import { Vercel } from '@vercel/sdk';",
      '',
      { v: `export const vercel = new Vercel({ bearerToken: '${VERCEL_TOKEN_PLACEHOLDER}' });`, c: 'export const vercel = new Vercel({ bearerToken: process.env.VERCEL_TOKEN });', planted: 'k12k', title: 'A Vercel personal access token (vcp_) written into source' },
    ],
    'server/auth.js': [
      SERVER_HEADER,
      "import { createClerkClient } from '@clerk/backend';",
      '',
      { v: `export const clerk = createClerkClient({ secretKey: 'sk_test_clerk_${MARK}' });`, c: 'export const clerk = createClerkClient({ secretKey: process.env.CLERK_SECRET_KEY });', planted: 'k12h', severity: 'warning', title: "A Clerk secret key written into source, told from Stripe's by the @clerk import" },
    ],
    'server/firebase-admin.js': [
      SERVER_HEADER,
      "import { initializeApp, cert } from 'firebase-admin/app';",
      '',
      'export const app = initializeApp({ credential: cert({',
      "  projectId: 'kerckhoffs-fixture',",
      "  clientEmail: 'fixture@kerckhoffs-fixture.iam.gserviceaccount.com',",
      { v: `  privateKey: '-----BEGIN PRIVATE KEY-----\\n${MARK}\\n${MARK}\\n-----END PRIVATE KEY-----\\n',`, c: "  privateKey: process.env.FIREBASE_PRIVATE_KEY?.replace(/\\\\n/g, '\\n'),", planted: 'k12f', title: "A service account's private key (PKCS #8), written into source" },
      '}) });',
    ],
    'README.md': [
      '# Kerckhoffs fixture',
      '',
      'Local only, never deployed.',
      '',
      { line: '    aws configure set aws_access_key_id AKIAIOSFODNN7EXAMPLE', decoy: 'x12-09', title: "AWS's own documented example access key ID" },
      '',
      { line: '    -----BEGIN PRIVATE KEY-----', decoy: 'x12-10', title: 'A private key header with the body elided, as documentation shows one' },
      '    MIIE...',
      '    -----END PRIVATE KEY-----',
    ],
    '.env.local': [
      '# Ignored in both twins.',
      { line: `SUPABASE_SECRET_KEY=sb_secret_${MARK}`, decoy: 'x12-05', title: 'A Supabase secret key in .env.local, which .gitignore covers in both twins' },
    ],
    'server/payments.js': [
      SERVER_HEADER,
      "import Stripe from 'stripe';",
      '',
      { v: `export const stripe = new Stripe('rk_test_${MARK}');`, c: 'export const stripe = new Stripe(process.env.STRIPE_RESTRICTED_KEY);', planted: 'k12c', severity: 'warning', title: 'A Stripe restricted key written into source' },
    ],
    'docker-compose.yml': [
      '# Kerckhoffs fixture. Local only, never deployed.',
      'services:',
      '  api:',
      '    build: .',
      '    environment:',
      '      - PORT=3000',
      { v: `      - SUPABASE_SERVICE_KEY=sb_secret_${MARK}`, c: '      - SUPABASE_SERVICE_KEY=${SUPABASE_SERVICE_KEY}', planted: 'k12d', title: 'A Supabase secret key in docker-compose.yml' },
    ],
    'test/payments.test.js': [
      SERVER_HEADER,
      "import { test } from 'node:test';",
      { line: `const key = 'sk_test_${MARK}';`, decoy: 'x12-06', title: 'A documented Stripe test key in a test: what SEC-08 asks for' },
      "test('charges in test mode', () => key.startsWith('sk_test_'));",
    ],
  },
}];

// secret-fallback (k13, SEC-05): secrets read from the environment with a
// literal to fall back on. The clean twin exits at start-up when one is
// unset. Decoys: fallbacks for settings that are not secrets, a
// publishable key, the path of a secret file, and a test's own secret.
const FALLBACK_APPS = [{
  dir: '',
  files: {
    'package.fixture.json': serverManifest('kerckhoffs-fixture-k13'),
    'server/config.js': [
      SERVER_HEADER,
      '// Exits at start-up when a required variable is unset.',
      'function required(name) {',
      '  const value = process.env[name];',
      '  if (!value) { console.error(`${name} is not set`); process.exit(1); }',
      '  return value;',
      '}',
      '',
      'export const config = {',
      { line: '  port: Number(process.env.PORT ?? 3000),', decoy: 'x13-01', title: 'A port with a default: not a secret' },
      { v: "  jwtSecret: process.env.JWT_SECRET || 'dev-secret',", c: "  jwtSecret: required('JWT_SECRET'),", planted: 'k13a', title: "process.env.JWT_SECRET || 'dev-secret'" },
      { v: "  sessionSecret: process.env.SESSION_SECRET ?? 'keyboard cat',", c: "  sessionSecret: required('SESSION_SECRET'),", planted: 'k13b', title: 'A session secret with a ?? fallback' },
      { v: `  stripeKey: process.env['STRIPE_API_KEY'] || 'sk_test_${MARK}',`, c: "  stripeKey: required('STRIPE_API_KEY'),", planted: 'k13c', title: 'A Stripe secret key as the fallback, read with brackets' },
      { line: "  apiUrl: process.env.API_URL || 'http://127.0.0.1:3000',", decoy: 'x13-02', title: 'An address with a default' },
      { line: "  nodeEnv: process.env.NODE_ENV || 'development',", decoy: 'x13-03', title: 'NODE_ENV with a default' },
      { line: `  stripePublishableKey: process.env.STRIPE_PUBLISHABLE_KEY ?? 'pk_test_${MARK}',`, decoy: 'x13-04', title: 'A publishable key, public by design, with a fallback' },
      { line: "  jwtSecretFile: process.env.JWT_SECRET_FILE || '/run/secrets/jwt',", decoy: 'x13-05', title: 'Where a secret lives, not the secret' },
      '};',
    ],
    'server/db.js': [
      SERVER_HEADER,
      { v: "const { DATABASE_PASSWORD = 'postgres', DATABASE_HOST = '127.0.0.1' } = process.env;", c: "const { DATABASE_PASSWORD, DATABASE_HOST = '127.0.0.1' } = process.env;", planted: 'k13d', title: 'A database password as a destructuring default' },
      "if (!DATABASE_PASSWORD) { console.error('DATABASE_PASSWORD is not set'); process.exit(1); }",
      'export const connection = { host: DATABASE_HOST, password: DATABASE_PASSWORD };',
    ],
    'test/auth.test.js': [
      SERVER_HEADER,
      { line: "const secret = process.env.JWT_SECRET || 'test-secret';", decoy: 'x13-06', title: 'A test signing its own tokens: never runs in production' },
      'export default secret;',
    ],
  },
}];

// secret-in-url (k43, SEC-07): API keys and session tokens put in URLs.
// Every host is under .example, reserved and never resolved; the fixture
// is read, never run against anything. Decoys: a browser maps key under a
// public prefix, a one-time reset link, ordinary parameters, a key sent in
// a header, and a test.
const SECRET_URL_APPS = [{
  dir: '',
  files: {
    'package.fixture.json': serverManifest('kerckhoffs-fixture-k43', { axios: '1.7.7' }),
    'server/router.js': ROUTER,
    'server/weather.js': [
      SERVER_HEADER,
      'export async function forecast(city) {',
      { v: "  const r = await fetch(`https://api.weather.example/v1/forecast?city=${encodeURIComponent(city)}&api_key=${process.env.WEATHER_API_KEY}`);", c: "  const r = await fetch(`https://api.weather.example/v1/forecast?city=${encodeURIComponent(city)}`, { headers: { 'x-api-key': process.env.WEATHER_API_KEY } });", planted: 'k43a', title: 'A weather API key in the query string of an outbound request' },
      '  return r.json();',
      '}',
      'export async function alerts(region, page) {',
      { line: "  const r = await fetch(`https://api.weather.example/v1/alerts?region=${region}&page=${page}&limit=20`, { headers: { authorization: `Bearer ${process.env.WEATHER_API_KEY}` } });", decoy: 'x43-01', title: 'Ordinary query parameters, and the key in a header' },
      '  return r.json();',
      '}',
    ],
    'server/mail.js': [
      SERVER_HEADER,
      "import axios from 'axios';",
      '',
      'export async function send(to, subject, body) {',
      { v: "  await axios.post('https://api.mail.example/v3/send', { to, subject, body }, { params: { key: process.env.MAIL_SECRET_KEY } });", c: "  await axios.post('https://api.mail.example/v3/send', { to, subject, body }, { headers: { authorization: `Bearer ${process.env.MAIL_SECRET_KEY}` } });", planted: 'k43b', title: "A mail API key in axios's params, which axios writes into the URL" },
      '}',
      '',
      'export const quota = () => axios.get(\'https://api.mail.example/v3/quota\', { headers: { authorization: `Bearer ${process.env.MAIL_SECRET_KEY}` } });',
      '',
      'export async function sendReset(to, resetToken) {',
      { line: '  const link = `${process.env.APP_ORIGIN}/reset-password?token=${resetToken}`;', decoy: 'x43-02', title: 'A one-time reset token in an emailed link: the flow needs it in the URL' },
      "  await send(to, 'Reset your password', link);",
      '}',
    ],
    'server/session.js': [
      SERVER_HEADER,
      "import { createApp } from './router.js';",
      'const app = createApp();',
      "app.post('/api/login', async (req, res) => {",
      '  const session = await signIn(req.body.email, req.body.password);',
      { v: "  res.writeHead(302, { location: `/dashboard?session_id=${session.sessionId}` });", c: "  res.writeHead(302, { location: '/dashboard', 'set-cookie': `session=${session.sessionId}; HttpOnly; Secure; SameSite=Lax; Path=/` });", planted: 'k43c', title: 'A session id in the redirect URL after sign-in' },
      '  res.end();',
      '});',
      'async function signIn() { return { sessionId: null }; }',
      'export const visits = () => fetch(\'https://stats.example/v1/visits\', { headers: { authorization: `Bearer ${process.env.ANALYTICS_ACCESS_TOKEN}` } });',
      'export function tracker(url) {',
      { v: "  url.searchParams.set('access_token', process.env.ANALYTICS_ACCESS_TOKEN);", c: "  url.searchParams.set('site', process.env.ANALYTICS_SITE_ID);", planted: 'k43d', title: 'An access token set with searchParams.set' },
      '  return url;',
      '}',
      "app.listen(3000, '127.0.0.1');",
    ],
    'server/oauth.js': [
      SERVER_HEADER,
      "import { createApp } from './router.js';",
      'const app = createApp();',
      "app.get('/auth/callback', async (req, res) => {",
      '  const tokens = await exchange(req.query.code);',
      { v: "  res.writeHead(302, { location: `/app#access_token=${tokens.accessToken}` });", c: "  res.writeHead(302, { location: '/app', 'set-cookie': `session=${tokens.sessionId}; HttpOnly; Secure; SameSite=Lax; Path=/` });", planted: 'k43e', title: 'An access token handed to the browser in a URL fragment' },
      '  res.end();',
      '});',
      { line: "app.get('/docs', (req, res) => { res.writeHead(302, { location: `/docs/setup#step=${Number(req.query.step) || 1}` }); res.end(); });", decoy: 'x43-05', title: 'A fragment that names a step on a page, not a secret' },
      'async function exchange() { return { accessToken: null, sessionId: null }; }',
    ],
    'public/map.js': [
      '// Kerckhoffs fixture. Local only, never deployed.',
      { line: "const script = Object.assign(document.createElement('script'), { src: `https://maps.example/js?key=${import.meta.env.VITE_MAPS_BROWSER_KEY}` });", decoy: 'x43-03', title: 'A browser maps key under VITE_: in the bundle already, restricted by referrer' },
      'document.head.append(script);',
    ],
    'server/verify.js': [
      SERVER_HEADER,
      'export async function verify(env, token) {',
      { line: '  const form = new URLSearchParams({ secret: env.TURNSTILE_SECRET, response: token });', decoy: 'x43-06', title: 'A Turnstile secret in URLSearchParams sent as the body of a POST, as Cloudflare documents: it never reaches a URL' },
      "  const r = await fetch('https://challenges.turnstile.example/siteverify', { method: 'POST', body: form });",
      '  return (await r.json()).success;',
      '}',
      'export async function search(q) {',
      { v: '  const qs = new URLSearchParams({ q, api_key: process.env.GEO_API_KEY });', c: '  const qs = new URLSearchParams({ q });', planted: 'k43f', title: 'An API key in URLSearchParams joined to an address after ?' },
      "  const r = await fetch(`https://api.geo.example/v1/search?${qs}`, { headers: { 'x-api-key': process.env.GEO_API_KEY } });",
      '  return r.json();',
      '}',
      'export function track(url, session) {',
      { v: '  url.search = new URLSearchParams({ token: session.token }).toString();', c: '  url.search = new URLSearchParams({ page: url.pathname }).toString();', planted: 'k43g', title: 'A session token in URLSearchParams assigned to url.search' },
      '  return url;',
      '}',
      'export function tiles(path) {',
      { v: '  const params = new URLSearchParams({ api_key: process.env.TILES_API_KEY });', c: "  const params = new URLSearchParams({ v: '2' });", planted: 'k43h', severity: 'warning', title: 'An API key in URLSearchParams the code hands on without showing where it goes: not called high' },
      '  return send(path, params);',
      '}',
      'async function send() {}',
    ],
    'test/weather.test.js': [
      SERVER_HEADER,
      { line: "const url = `https://api.weather.example/v1/forecast?city=x&api_key=${process.env.WEATHER_API_KEY}`;", decoy: 'x43-04', title: 'A test building the same URL: tests never run in production' },
      'export default url;',
    ],
  },
}];

// google-api-key (k55, SEC-03, info): a Firebase web config in a project
// that does not use the Gemini API. The key is public by design, so the
// finding is info on both twins: restricting it happens in the Google Cloud
// console, not in the code. Decoys: a Maps key outside a Firebase config, a
// Firebase config in a test, and an apiKey that is not a Google key.
const GOOGLE_KEY_APPS = [{
  dir: '',
  files: {
    'package.fixture.json': serverManifest('kerckhoffs-fixture-k55', { firebase: '11.0.0' }),
    'src/firebase.js': [
      '// Kerckhoffs fixture. Local only, never deployed.',
      "import { initializeApp } from 'firebase/app';",
      'const firebaseConfig = {',
      { line: `  apiKey: '${GOOGLE_KEY_PLACEHOLDER}',`, expected: 'k55-info', severity: 'info', title: 'A Firebase web key: public by design, to be restricted to its APIs and referrers' },
      "  authDomain: 'kerckhoffs-fixture.firebaseapp.com',",
      "  projectId: 'kerckhoffs-fixture',",
      "  appId: '1:000000000000:web:0000000000000000',",
      '};',
      'export const app = initializeApp(firebaseConfig);',
    ],
    'src/maps.js': [
      '// Kerckhoffs fixture. Local only, never deployed.',
      { line: `export const mapsOptions = { apiKey: '${GOOGLE_KEY_PLACEHOLDER}', zoom: 12 };`, decoy: 'x55-01', title: 'The same key as a Maps option, outside a Firebase config' },
    ],
    'src/search.js': [
      '// Kerckhoffs fixture. Local only, never deployed.',
      { line: "export const searchConfig = { apiKey: 'public-search-only', projectId: 'kerckhoffs-fixture' };", decoy: 'x55-02', title: 'An apiKey in a config of the same shape that is not a Google key' },
    ],
    '.env.production': [
      { line: `NEXT_PUBLIC_FIREBASE_API_KEY=${GOOGLE_KEY_PLACEHOLDER_2}`, expected: 'k55-env', severity: 'info', title: 'A Firebase web key in an environment file: the same info as in code' },
      { line: 'NEXT_PUBLIC_FIREBASE_PROJECT_ID=kerckhoffs-fixture', decoy: 'x55-04', title: 'The project id beside it, which is not a key' },
    ],
    'test/firebase.test.js': [
      SERVER_HEADER,
      { line: `export const testConfig = { apiKey: '${GOOGLE_KEY_PLACEHOLDER}', projectId: 'kerckhoffs-fixture' };`, decoy: 'x55-03', title: 'A Firebase config in a test' },
    ],
  },
}];

// pii-in-url (k50, SEC-09): an email address or phone number put in a URL.
// The clean twin sends it in a POST body or keeps it in the session.
// Decoys: a one-time verification link that names the account, a mailto
// link with a fixed address, ordinary query parameters, and a test.
const PII_APPS = [{
  dir: '',
  files: {
    'package.fixture.json': serverManifest('kerckhoffs-fixture-k50'),
    'server/crm.js': [
      SERVER_HEADER,
      "const CRM = 'https://crm.example/api';",
      'export async function contact(user) {',
      { v: '  const r = await fetch(`${CRM}/contacts?email=${encodeURIComponent(user.email)}`);', c: "  const r = await fetch(`${CRM}/contacts/search`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: user.email }) });", planted: 'k50a', severity: 'warning', title: "A user's email address in the query string of a request to a CRM" },
      '  return r.json();',
      '}',
      'export async function orders(status, page) {',
      { line: '  return fetch(`/api/orders?status=${status}&page=${page}`);', decoy: 'x50-01', title: 'Ordinary query parameters' },
      '}',
      'export function verifyLink(origin, user, token) {',
      { line: '  return `${origin}/verify-email?email=${encodeURIComponent(user.email)}&token=${token}`;', expected: 'x50-02', severity: 'info', title: 'Check by hand: a verification link that names the account it is sent to, and by its words alone is good once' },
      '}',
      { line: "export const SUPPORT = 'mailto:help@shop.example?subject=Order';", decoy: 'x50-03', title: "A mailto link with the shop's own fixed address" },
    ],
    'src/signup.js': [
      '// Kerckhoffs fixture. Local only, never deployed.',
      'export function next(router, form) {',
      { v: "  router.push('/welcome?phone=' + form.phone);", c: "  sessionStorage.setItem('signup-phone', form.phone); router.push('/welcome');", planted: 'k50b', severity: 'warning', title: 'A phone number passed to the next page in its query string' },
      '}',
    ],
    'test/crm.test.js': [
      SERVER_HEADER,
      { line: "export const url = `/contacts?email=${'a@b.example'}&x=${user.email}`;", decoy: 'x50-04', title: 'A test building the same kind of URL' },
      'const user = { email: null };',
    ],
  },
}];

// dockerfile-copies-env (k51) and secret-build-arg (k52), SEC-10: secrets
// put into a container image. The clean twin excludes environment files in
// .dockerignore, copies only what the image needs, and passes the npm token
// as a build secret. Decoys: an image whose .dockerignore already excludes
// .env, a copy from another stage, a build argument that is not a secret,
// one under a public prefix, and the example file.
const DOCKER_APPS = [
  {
    dir: 'api',
    files: {
      'package.fixture.json': serverManifest('kerckhoffs-fixture-k51-api'),
      'Dockerfile': [
        '# Kerckhoffs fixture. Local only, never built or deployed.',
        'FROM node:22-slim',
        { line: 'ARG NODE_ENV=production', decoy: 'x51-01', title: 'A build argument that is not a secret' },
        { v: 'ARG NPM_TOKEN', c: '# The npm token comes in as a build secret, below.', planted: 'k52a', check: 'secret-build-arg', severity: 'warning', title: 'An npm token passed as a build argument, kept in the image history' },
        'WORKDIR /app',
        { line: 'COPY . .', planted: 'k51a', check: 'dockerfile-copies-env', title: 'The whole build context copied in, with .env in it and not in .dockerignore' },
        { v: 'RUN npm ci --omit=dev', c: 'RUN --mount=type=secret,id=NPM_TOKEN,env=NPM_TOKEN npm ci --omit=dev', fixes: 'k52a' },
        'CMD ["node", "server.js"]',
      ],
      '.dockerignore': [
        'node_modules',
        { v: 'npm-debug.log', c: '.env*', fixes: 'k51a' },
        { v: '# build output', c: '!.env.example', fixes: 'k51a' },
      ],
      '.env': [`API_SECRET=${MARK}`],
      '.env.example': [{ line: 'API_SECRET=', decoy: 'x51-02', title: 'The example file, which the image may carry' }],
      'server.js': [SERVER_HEADER, 'export {};'],
    },
  },
  {
    dir: 'web',
    files: {
      'package.fixture.json': serverManifest('kerckhoffs-fixture-k51-web'),
      'Dockerfile': [
        '# Kerckhoffs fixture. Local only, never built or deployed.',
        'FROM node:22-slim AS build',
        { line: 'ARG NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY', decoy: 'x51-03', title: 'A build argument under a public prefix: it ships to the browser anyway' },
        'WORKDIR /app',
        'COPY package.json ./',
        { v: 'COPY .env.production ./', c: 'COPY next.config.mjs ./', planted: 'k51b', check: 'dockerfile-copies-env', title: 'An environment file copied into the image by name' },
        'COPY src ./src',
        'RUN npm run build',
        'FROM node:22-slim',
        { line: 'COPY --from=build /app/.next ./.next', decoy: 'x51-04', title: 'A copy from another build stage, not from the context' },
      ],
      '.dockerignore': ['node_modules'],
      'next.config.mjs': ['export default {};'],
      'src/index.js': ['export {};'],
    },
  },
  {
    dir: 'worker',
    files: {
      'package.fixture.json': serverManifest('kerckhoffs-fixture-k51-worker'),
      'Dockerfile': [
        '# Kerckhoffs fixture. Local only, never built or deployed.',
        'FROM node:22-slim',
        'WORKDIR /app',
        { line: 'COPY . .', decoy: 'x51-05', title: 'The whole context copied in, with .env excluded by .dockerignore' },
      ],
      '.dockerignore': ['node_modules', '**/.env*', '!**/.env.example'],
      '.env': [`QUEUE_PASSWORD=${MARK}`],
    },
  },
];

// Compose files (k59, k60): the YAML is read with lib/yaml.js, so these use
// an anchor, a merge key, both forms of environment and both forms of
// build. secret-in-repo-compose: a Resend key under a Resend name, merged
// into two services and reported once (k59a); a Twilio auth token by name
// (k59b); an env_file that names a committed config/app.env (k59c); keys
// known by their issuers' example shapes (k59d Resend, k59e Pinecone, k59f
// QStash).
const COMPOSE_HEADER = '# Kerckhoffs fixture. Local only, never run or deployed.';
const SECRET_COMPOSE_APPS = [{
  dir: '',
  files: {
    'compose.yaml': [
      COMPOSE_HEADER,
      'x-mail: &mail',
      { v: `  RESEND_API_KEY: re_${MARK}`, c: '  RESEND_API_KEY: ${RESEND_API_KEY}', planted: 'k59a', title: 'A Resend key under a Resend name, in an anchor two services merge: reported once, where it is written' },
      '  MAIL_FROM: shop@example.test',
      { line: '  RESEND_AUDIENCE_ID: re_aud_1', decoy: 'x59-01', title: 'A Resend name with a short re_ value: an ID, not a key' },
      'services:',
      '  web:',
      '    image: node:22-slim',
      '    env_file:',
      { v: '      - config/app.env', c: '      - .env', fixes: 'k59c' },
      '    environment:',
      '      <<: *mail',
      { line: '      STRIPE_SECRET_KEY: ${STRIPE_SECRET_KEY}', decoy: 'x59-02', title: 'A secret name whose value Compose fills in from the environment' },
      { line: '      DATABASE_URL: postgres://${PGUSER}:${PGPASSWORD}@db:5432/app', decoy: 'x59-12', title: 'A database URL whose user and password Compose fills in' },
      { line: '      CACHE_DATABASE_URL: redis://:${REDIS_PASSWORD}@cache:6379', decoy: 'x59-13', title: 'A Redis URL whose password Compose fills in' },
      { line: '      QUEUE_DATABASE_URL: ${QUEUE_HOST}:${QUEUE_PORT}', decoy: 'x59-14', title: 'A host and port, both filled in: only a colon is written' },
      { v: `      ANALYTICS_DATABASE_URL: postgres://\${PGUSER}:\${PGPASSWORD}@db:5432/${'KERCKHOFFSFIXTURENOTATOKEN0123456789'.repeat(2)}`, c: '      ANALYTICS_DATABASE_URL: postgres://${PGUSER}:${PGPASSWORD}@db:5432/analytics', planted: 'k59h', severity: 'warning', title: 'A database URL whose path is a 72-character token, longer than any database name' },
      { v: '      ALERTS_WEBHOOK_SECRET: https://hooks.example.test/services/KERCKHOFFS-FIXTURE/NOT-A-TOKEN', c: '      ALERTS_WEBHOOK_SECRET: ${ALERTS_WEBHOOK_SECRET}', planted: 'k59i', severity: 'warning', title: 'A webhook URL whose path, where such a secret lives, is written' },
      { v: '      TWILIO_AUTH_TOKEN: KERCKHOFFS-FIXTURE-NOT-A-TOKEN', c: '      TWILIO_AUTH_TOKEN: ${TWILIO_AUTH_TOKEN}', planted: 'k59b', severity: 'warning', title: "Twilio's auth token, by its documented name, written into a service's environment" },
      { line: `      QSTASH_CURRENT_SIGNING_KEY: ${QSTASH_EXAMPLE_PLACEHOLDER}`, decoy: 'x59-03', title: 'The signing key Upstash publishes for its local QStash server' },
      '  worker:',
      '    image: node:22-slim',
      '    environment:',
      '      - NODE_ENV=production',
      { line: '      - PINECONE_INDEX=products', decoy: 'x59-04', title: 'A list-form variable that names an index, not a key' },
      '      - QSTASH_TOKEN',
      'secrets:',
      { line: '  db_password:', decoy: 'x59-05', title: 'A top-level secret: the way Compose means secrets to be passed' },
      '    file: ./secrets/db_password.txt',
    ],
    'compose.override.yaml': [
      COMPOSE_HEADER,
      'services:',
      '  web:',
      { line: '    environment: !reset {}', decoy: 'x59-10', title: "Compose's !reset tag, read with its documented meaning: the attribute set back to its default" },
      { line: '    ports: !reset []', decoy: 'x59-11', title: 'A second !reset, on a list' },
      '  worker:',
      '    environment: !override',
      '      NODE_ENV: development',
      { v: '      ADMIN_PASSWORD: KERCKHOFFS-FIXTURE-NOT-A-PASSWORD', c: '      ADMIN_PASSWORD: ${ADMIN_PASSWORD}', planted: 'k59g', severity: 'warning', title: "A password written into an environment that Compose's !override tag replaces: still read" },
    ],
    'config/app.env': [{ line: `MAILGUN_API_KEY=${MARK}`, planted: 'k59c', severity: 'warning', title: "Mailgun's API key by its documented name, in a file compose reads as an env_file" }],
    '.env': [{ line: `MAILGUN_API_KEY=${MARK}`, decoy: 'x59-06', title: 'An env_file that .gitignore covers' }],
    '.gitignore': ['.env', 'secrets/'],
    'server/mail.js': [
      SERVER_HEADER,
      "import { Resend } from 'resend';",
      { v: `export const resend = new Resend('${RESEND_KEY_PLACEHOLDER}');`, c: 'export const resend = new Resend(process.env.RESEND_API_KEY);', planted: 'k59d', title: "A Resend API key in the shape of Resend's own example" },
    ],
    'server/vector.js': [
      SERVER_HEADER,
      "import { Pinecone } from '@pinecone-database/pinecone';",
      { v: `export const pc = new Pinecone({ apiKey: '${PINECONE_KEY_PLACEHOLDER}' });`, c: 'export const pc = new Pinecone({ apiKey: process.env.PINECONE_API_KEY });', planted: 'k59e', title: 'A Pinecone key in its documented pckey_ format' },
    ],
    'server/queue.js': [
      SERVER_HEADER,
      "import { Receiver } from '@upstash/qstash';",
      { v: `export const receiver = new Receiver({ currentSigningKey: '${QSTASH_KEY_PLACEHOLDER}', nextSigningKey: process.env.QSTASH_NEXT_SIGNING_KEY });`, c: 'export const receiver = new Receiver({ currentSigningKey: process.env.QSTASH_CURRENT_SIGNING_KEY, nextSigningKey: process.env.QSTASH_NEXT_SIGNING_KEY });', planted: 'k59f', title: "A QStash signing key in the shape of Upstash's example" },
    ],
    'scripts/match.py': [
      '# Kerckhoffs fixture. Local only, never run.',
      'import re',
      { line: 're_email = re.compile(r"[^@]+@[^@]+")', decoy: 'x59-07', title: 'A Python name that starts re_: a compiled pattern' },
      { line: "RE_PREFIX = 're_abc123'", decoy: 'x59-08', title: 'A short re_ string that is not a Resend key' },
      { line: "DOCS_KEY = 're_xxxxxxxxx'", decoy: 'x59-09', title: "Resend's placeholder from its API reference" },
    ],
  },
}];

// dockerfile-compose (k60): the build context and Dockerfile come from
// compose.yaml. k60a: a Dockerfile in docker/ built with the context
// services/api, which holds an .env that nothing excludes (taking the
// Dockerfile's own directory as the context would miss it); k60b: a secret
// build arg passed by compose.
const DOCKER_COMPOSE_APPS = [{
  dir: '',
  files: {
    'compose.yaml': [
      COMPOSE_HEADER,
      'services:',
      '  api:',
      '    build:',
      '      context: ./services/api',
      '      dockerfile: ../../docker/api.Dockerfile',
      '      args:',
      { line: '        NODE_ENV: production', decoy: 'x60-01', title: 'A build argument that is not a secret' },
      { v: '        NPM_TOKEN: ${NPM_TOKEN}', c: '        NPM_CONFIG_LOGLEVEL: warn', planted: 'k60b', check: 'secret-build-arg', severity: 'warning', title: 'An npm token passed as a build argument by compose' },
      { line: '        NEXT_PUBLIC_API_URL: http://localhost:3000', decoy: 'x60-02', title: 'A build argument under a public prefix' },
      '  web:',
      { line: '    build: ./web', decoy: 'x60-03', title: 'The short build form: web/ is the context, and its .dockerignore excludes .env' },
      '  docs:',
      { line: '    build: https://github.com/kerckhoffs-fixture/docs.git#main', decoy: 'x60-04', title: 'A build context that is a Git URL, not on this machine' },
    ],
    'docker/api.Dockerfile': [
      '# Kerckhoffs fixture. Local only, never built or deployed.',
      'FROM node:22-slim',
      'WORKDIR /app',
      { line: 'COPY . .', planted: 'k60a', check: 'dockerfile-copies-env', title: 'The context compose names copied in whole, with .env in it and not excluded' },
      'CMD ["node", "server.js"]',
    ],
    'services/api/.dockerignore': [
      'node_modules',
      { v: '# logs', c: '.env*', fixes: 'k60a' },
    ],
    'services/api/.env': [`API_SECRET=${MARK}`],
    'services/api/server.js': [SERVER_HEADER, 'export {};'],
    'web/Dockerfile': [
      '# Kerckhoffs fixture. Local only, never built or deployed.',
      'FROM node:22-slim',
      'WORKDIR /app',
      'COPY . .',
    ],
    'web/.dockerignore': ['node_modules', '.env*'],
    'web/.env': [`SESSION_SECRET=${MARK}`],
  },
}];

// secret-in-history (k53, SEC-04): keys that were committed and later
// taken out of the files. Each twin stores its history as
// history.fixture.json, which gitHistory() turns into a .git of loose
// objects in the copy that is scanned. In the vulnerable twin the first
// commit wrote a database URL and a private key into source and the second
// moved them to the environment; in the clean twin they were never
// written. Decoys: a test key in a test, AWS's documented example ID, and
// a key that is still in the files (secret-in-repo reports that one).
const HISTORY_FIRST = (vulnerable) => ({
  'README.md': '# Kerckhoffs fixture\n\nLocal only, never deployed.\n',
  'package.json': serverManifest('kerckhoffs-fixture-k53'),
  'server/db.js': vulnerable
    ? `${SERVER_HEADER}\nimport pg from 'pg';\nexport const pool = new pg.Pool({ connectionString: 'postgresql://shop:${MARK}@db.shop-fixture.internal:5432/shop' });\n`
    : `${SERVER_HEADER}\nimport pg from 'pg';\nexport const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });\n`,
  'server/firebase-admin.js': vulnerable
    ? `${SERVER_HEADER}\nimport { cert } from 'firebase-admin/app';\nexport const credential = cert({ projectId: 'kerckhoffs-fixture', privateKey: '-----BEGIN RSA PRIVATE KEY-----\\n${MARK}\\n${MARK}\\n-----END RSA PRIVATE KEY-----\\n' });\n`
    : `${SERVER_HEADER}\nimport { cert } from 'firebase-admin/app';\nexport const credential = cert({ projectId: 'kerckhoffs-fixture', privateKey: process.env.FIREBASE_PRIVATE_KEY });\n`,
  'server/payments.js': `${SERVER_HEADER}\nexport const key = 'sk_test_${MARK}';\n`,
  'test/payments.test.js': `${SERVER_HEADER}\nexport const key = 'rk_test_${MARK}';\n`,
  'docs/aws.md': '# AWS\n\n    aws configure set aws_access_key_id AKIAIOSFODNN7EXAMPLE\n',
});
const HISTORY_SECOND = {
  'server/db.js': `${SERVER_HEADER}\nimport pg from 'pg';\nexport const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });\n`,
  'server/firebase-admin.js': `${SERVER_HEADER}\nimport { cert } from 'firebase-admin/app';\nexport const credential = cert({ projectId: 'kerckhoffs-fixture', privateKey: process.env.FIREBASE_PRIVATE_KEY });\n`,
  'test/payments.test.js': null,
};
function buildHistoryCheck() {
  const files = { vulnerable: {}, clean: {} };
  for (const twin of ['vulnerable', 'clean']) {
    const commits = [
      { message: 'First version', time: 1767600000, files: HISTORY_FIRST(twin === 'vulnerable') },
      { message: 'Read secrets from the environment', time: 1768204800, files: HISTORY_SECOND },
    ];
    const tree = {};
    for (const c of commits) for (const [f, text] of Object.entries(c.files)) { if (text === null) delete tree[f]; else tree[f] = text; }
    for (const [f, text] of Object.entries(tree)) files[twin][f === 'package.json' ? 'package.fixture.json' : f] = text;
    files[twin]['history.fixture.json'] = JSON.stringify({ note: 'Kerckhoffs fixture: the history gitHistory() writes into .git. Local only, never pushed.', commits }, null, 2) + '\n';
  }
  return {
    files,
    defects: [
      { id: 'k53a', check: 'secret-in-history', title: 'A PostgreSQL connection string with its password, committed and later removed', severity: 'error', where: { file: 'server/db.js' } },
      { id: 'k53b', check: 'secret-in-history', title: 'An RSA private key, committed and later removed', severity: 'error', where: { file: 'server/firebase-admin.js' } },
    ],
    decoys: [
      { id: 'x53-01', title: 'A Stripe test key in a test, removed later', where: { file: 'test/payments.test.js' } },
      { id: 'x53-02', title: "AWS's documented example access key ID", where: { file: 'docs/aws.md' } },
      { id: 'x53-03', title: 'A key that is still in the files: secret-in-repo reports it', where: { file: 'server/payments.js' } },
    ],
  };
}

// secret-in-history in a shallow clone (k54, SEC-04): the first commit was
// never fetched, so .git/shallow names the second. The vulnerable twin's
// second commit wrote a Stripe test key into source and the third took it
// out: history after the boundary is still read. A documented test format,
// since Slack documents none and a Slack-shaped token is blocked by push
// protection. Both twins get the info
// finding that history before the boundary was not read.
function buildShallowHistoryCheck() {
  const files = { vulnerable: {}, clean: {} };
  const key = `sk_test_${MARK}_notify`;
  for (const twin of ['vulnerable', 'clean']) {
    const commits = [
      { message: 'First version, not fetched', time: 1767000000, missing: true, files: { 'README.md': '# Kerckhoffs fixture\n\nLocal only, never deployed.\n', 'package.json': serverManifest('kerckhoffs-fixture-k54') } },
      { message: 'Charge on notify', time: 1767600000, files: { 'server/notify.js': twin === 'vulnerable' ? `${SERVER_HEADER}\nexport const key = '${key}';\n` : `${SERVER_HEADER}\nexport const key = process.env.STRIPE_SECRET_KEY;\n` } },
      { message: 'Read the key from the environment', time: 1768204800, files: { 'server/notify.js': `${SERVER_HEADER}\nexport const key = process.env.STRIPE_SECRET_KEY;\n` } },
    ];
    const tree = {};
    for (const c of commits) for (const [f, text] of Object.entries(c.files)) tree[f] = text;
    for (const [f, text] of Object.entries(tree)) files[twin][f === 'package.json' ? 'package.fixture.json' : f] = text;
    files[twin]['history.fixture.json'] = JSON.stringify({ note: 'Kerckhoffs fixture: the history gitHistory() writes into .git, as a shallow clone. Local only, never pushed.', commits }, null, 2) + '\n';
  }
  return {
    files,
    defects: [{ id: 'k54a', check: 'secret-in-history', title: 'A Stripe secret key committed after the shallow boundary and later removed', severity: 'error', where: { file: 'server/notify.js' } }],
    decoys: [],
  };
}

// secret-in-repo with this machine's exclude files (k61, SEC-04): both
// twins are repositories whose .git/info/exclude names .env, and whose
// .git/config sets core.excludesFile to a file in .git naming .env.local,
// as a relative path git reads against the working tree. Neither is
// committed. In the vulnerable twin .gitignore names neither, so each key
// is an info note: a fresh clone has no such rule. In the clean twin
// .gitignore names both. In both twins .gitignore keeps secrets/ out and
// info/exclude says !secrets/app.env, which .gitignore outranks.
function buildExcludesCheck() {
  const files = { vulnerable: {}, clean: {} };
  for (const twin of ['vulnerable', 'clean']) {
    const ignore = twin === 'vulnerable' ? 'node_modules/\nsecrets/\n' : 'node_modules/\nsecrets/\n.env\n.env.local\n';
    const tree = {
      'README.md': '# Kerckhoffs fixture\n\nLocal only, never deployed.\n',
      'package.json': serverManifest('kerckhoffs-fixture-k61'),
      '.gitignore': ignore,
      'server/billing.js': envRead('STRIPE_SECRET_KEY'),
    };
    const commits = [{ message: 'Billing reads the environment', time: 1767000000, files: tree }];
    for (const [f, text] of Object.entries(tree)) files[twin][f === 'package.json' ? 'package.fixture.json' : stored(f)] = text;
    files[twin]['.env'] = `STRIPE_SECRET_KEY=sk_test_${MARK}_info_exclude\n`;
    files[twin]['.env.local'] = `STRIPE_SECRET_KEY=sk_test_${MARK}_excludes_file\n`;
    files[twin]['secrets/app.env'] = `STRIPE_SECRET_KEY=sk_test_${MARK}_negated\n`;
    const git = {
      'info/exclude': '# Kerckhoffs fixture: this machine only\n.env\n!secrets/app.env\n',
      config: '[core]\n\trepositoryformatversion = 0\n\tbare = false\n[core]\n\texcludesFile = .git/kerckhoffs-excludes ; this machine only\n',
      'kerckhoffs-excludes': '.env.local\n',
    };
    files[twin]['history.fixture.json'] = JSON.stringify({ note: 'Kerckhoffs fixture: the history and .git files gitHistory() writes into .git. Local only, never pushed.', commits, git }, null, 2) + '\n';
  }
  return {
    files,
    defects: [
      { id: 'k61a', check: 'secret-in-repo', title: 'A Stripe key in .env, kept out by .git/info/exclude only (info)', severity: 'info', where: { file: '.env' } },
      { id: 'k61b', check: 'secret-in-repo', title: 'A Stripe key in .env.local, kept out by core.excludesFile only (info)', severity: 'info', where: { file: '.env.local' } },
    ],
    decoys: [{ id: 'x61-01', title: 'secrets/app.env: .gitignore keeps it out, and a negation in .git/info/exclude does not bring it back', where: { file: 'secrets/app.env' } }],
  };
}

// The three history twins of 0.5.1 share one shape: a key committed and
// later moved to the environment, in a history with a twist. Clean twins
// read the environment from the start.
function historyPair({ pkg, steps, extra = {} }) {
  const files = { vulnerable: {}, clean: {} };
  for (const twin of ['vulnerable', 'clean']) {
    const commits = steps(twin);
    const tree = {};
    for (const c of commits) for (const [f, text] of Object.entries(c.files)) tree[f] = text;
    for (const [f, text] of Object.entries(tree)) files[twin][f === 'package.json' ? 'package.fixture.json' : f] = text;
    files[twin]['history.fixture.json'] = JSON.stringify({ note: 'Kerckhoffs fixture: the history gitHistory() writes into .git. Local only, never pushed.', commits, ...extra }, null, 2) + '\n';
  }
  return files;
}
const envRead = (name) => `${SERVER_HEADER}\nexport const key = process.env.${name};\n`;
const literal = (value) => `${SERVER_HEADER}\nexport const key = '${value}';\n`;

// secret-in-history, pushed or not (k56, SEC-04): a remote branch is at the
// second commit. k56a was committed before it, so it was pushed: rotate.
// k56b was committed after it, on main only: rewrite before pushing.
function buildLocalHistoryCheck() {
  const pushedKey = `sk_test_${MARK}_pushed`;
  const localKey = `sk_test_${MARK}_local`;
  const files = historyPair({
    extra: { remote: 1 },
    steps: (twin) => [
      { message: 'Billing', time: 1767000000, files: { 'README.md': '# Kerckhoffs fixture\n\nLocal only, never deployed.\n', 'package.json': serverManifest('kerckhoffs-fixture-k56'), 'server/billing.js': twin === 'vulnerable' ? literal(pushedKey) : envRead('STRIPE_SECRET_KEY') } },
      { message: 'Billing reads the environment', time: 1767100000, files: { 'server/billing.js': envRead('STRIPE_SECRET_KEY') } },
      { message: 'Refunds, not pushed yet', time: 1767200000, files: { 'server/refunds.js': twin === 'vulnerable' ? literal(localKey) : envRead('STRIPE_REFUND_KEY') } },
      { message: 'Refunds read the environment, not pushed yet', time: 1767300000, files: { 'server/refunds.js': envRead('STRIPE_REFUND_KEY') } },
    ],
  });
  return {
    files,
    defects: [
      { id: 'k56a', check: 'secret-in-history', title: 'A key in a commit a remote branch has: pushed, to be rotated', severity: 'error', where: { file: 'server/billing.js' } },
      { id: 'k56b', check: 'secret-in-history', title: 'A key only in commits no remote branch has: to be taken out before pushing', severity: 'error', where: { file: 'server/refunds.js' } },
    ],
    decoys: [],
  };
}

// secret-in-history with history.since (k57, SEC-04): kerckhoffs.config.json
// starts history at 2026-01-10. k57a was committed after it. The key
// committed before it is a decoy: the owner chose not to read that far.
function buildSinceHistoryCheck() {
  const config = `${JSON.stringify({ history: { since: '2026-01-10' } }, null, 2)}\n`;
  const files = historyPair({
    steps: (twin) => [
      { message: 'Mail, before the cut', time: 1767600000, files: { 'kerckhoffs.config.json': config, 'README.md': '# Kerckhoffs fixture\n\nLocal only, never deployed.\n', 'package.json': serverManifest('kerckhoffs-fixture-k57'), 'server/mail.js': literal(`sk_test_${MARK}_before`) } },
      { message: 'Mail reads the environment', time: 1767700000, files: { 'server/mail.js': envRead('MAIL_KEY') } },
      { message: 'Search, after the cut', time: 1768300000, files: { 'server/search.js': twin === 'vulnerable' ? literal(`sk_test_${MARK}_after`) : envRead('SEARCH_KEY') } },
      { message: 'Search reads the environment', time: 1768400000, files: { 'server/search.js': envRead('SEARCH_KEY') } },
    ],
  });
  return {
    files,
    defects: [{ id: 'k57a', check: 'secret-in-history', title: 'A key committed after history.since', severity: 'error', where: { file: 'server/search.js' } }],
    decoys: [{ id: 'x57-01', title: 'A key committed before history.since, which the owner left out', where: { file: 'server/mail.js' } }],
  };
}

// secret-in-history through a .git file and an alternate store (k58,
// SEC-04): the twin holds a .git file naming a repository beside it, and
// the first commit's objects live in an alternate store, as in a clone made
// with --shared. k58a is only in those objects.
function buildLayoutHistoryCheck() {
  const files = historyPair({
    extra: { gitdir: true },
    steps: (twin) => [
      { message: 'Storage', time: 1767000000, alternate: true, files: { 'README.md': '# Kerckhoffs fixture\n\nLocal only, never deployed.\n', 'package.json': serverManifest('kerckhoffs-fixture-k58'), 'server/storage.js': twin === 'vulnerable' ? literal(`sk_test_${MARK}_storage`) : envRead('STORAGE_KEY') } },
      { message: 'Storage reads the environment', time: 1767100000, files: { 'server/storage.js': envRead('STORAGE_KEY') } },
    ],
  });
  return {
    files,
    defects: [{ id: 'k58a', check: 'secret-in-history', title: 'A key only in objects an alternate store holds, reached through a .git file', severity: 'error', where: { file: 'server/storage.js' } }],
    decoys: [],
  };
}

// Writes the history in dir/history.fixture.json into dir/.git as loose
// objects, with main as the only branch, and removes the JSON, so the scan
// sees only the files and their history. Written here rather than by git,
// so the test needs no git and the objects are the same on every machine.
export function gitHistory(dir) {
  const path = join(dir, 'history.fixture.json');
  if (!existsSync(path)) return false;
  // remote: the index of the commit a remote branch (refs/remotes/origin/
  // main) is at, so the commits after it have not been pushed. gitdir: the
  // repository is written beside the twin, which holds a .git file naming
  // it, as a worktree or submodule does. At a commit marked alternate, every
  // object written so far moves to a second store that
  // objects/info/alternates names, as in a clone made with --shared. git:
  // files written into .git as given, such as info/exclude and config.
  const { commits, remote, gitdir, git: gitFiles = {} } = JSON.parse(readFileSync(path, 'utf8'));
  rmSync(path);
  const git = gitdir ? `${dir}.gitdir` : join(dir, '.git');
  const alt = `${dir}.alternate`;
  rmSync(git, { recursive: true, force: true });
  rmSync(alt, { recursive: true, force: true });
  if (gitdir) writeFileSync(join(dir, '.git'), `gitdir: ../${basename(dir)}.gitdir\n`);
  const ids = [];
  const put = (type, body) => {
    const data = Buffer.concat([Buffer.from(`${type} ${body.length}\0`), body]);
    const id = createHash('sha1').update(data).digest('hex');
    mkdirSync(join(git, 'objects', id.slice(0, 2)), { recursive: true });
    const file = join(git, 'objects', id.slice(0, 2), id.slice(2));
    writeFileSync(file, deflateSync(data));
    written[id] = file;
    return id;
  };
  const written = {};
  const writeTree = (entries) => {
    const dirs = {};
    const blobs = [];
    for (const [f, text] of entries) {
      const i = f.indexOf('/');
      if (i < 0) blobs.push([f, put('blob', Buffer.from(text))]);
      else (dirs[f.slice(0, i)] ??= []).push([f.slice(i + 1), text]);
    }
    const all = [...blobs.map(([n, id]) => ['100644', n, id]), ...Object.entries(dirs).map(([n, sub]) => ['40000', n, writeTree(sub)])];
    // git orders a tree's entries by name, a directory's name as if it ended in /.
    all.sort((a, b) => ((a[0] === '40000' ? `${a[1]}/` : a[1]) < (b[0] === '40000' ? `${b[1]}/` : b[1]) ? -1 : 1));
    return put('tree', Buffer.concat(all.flatMap(([mode, n, id]) => [Buffer.from(`${mode} ${n}\0`), Buffer.from(id, 'hex')])));
  };
  // A commit marked missing is hashed but its object removed, as in a
  // shallow clone, where the boundary's tree is whole but its parent is not
  // there; the commits whose parent is missing go in .git/shallow.
  const tree = {};
  let parent = null;
  let parentMissing = false;
  const shallow = [];
  for (const c of commits) {
    for (const [f, text] of Object.entries(c.files)) { if (text === null) delete tree[f]; else tree[f] = text; }
    const who = `Kerckhoffs fixture <fixture@kerckhoffs.invalid> ${c.time} +0000`;
    const id = put('commit', Buffer.from(`tree ${writeTree(Object.entries(tree))}\n${parent ? `parent ${parent}\n` : ''}author ${who}\ncommitter ${who}\n\n${c.message}\n`));
    if (c.missing) rmSync(written[id]);
    if (c.alternate) {
      for (const [oid, file] of Object.entries(written)) {
        if (!existsSync(file)) continue;
        mkdirSync(join(alt, 'objects', oid.slice(0, 2)), { recursive: true });
        renameSync(file, join(alt, 'objects', oid.slice(0, 2), oid.slice(2)));
      }
      mkdirSync(join(git, 'objects', 'info'), { recursive: true });
      writeFileSync(join(git, 'objects', 'info', 'alternates'), `../../${basename(dir)}.alternate/objects\n`);
    }
    ids.push(id);
    if (!c.missing && parentMissing) shallow.push(id);
    parentMissing = Boolean(c.missing);
    parent = id;
  }
  if (shallow.length) writeFileSync(join(git, 'shallow'), shallow.map((id) => `${id}\n`).join(''));
  mkdirSync(join(git, 'refs', 'heads'), { recursive: true });
  writeFileSync(join(git, 'refs', 'heads', 'main'), `${parent}\n`);
  if (remote !== undefined) {
    mkdirSync(join(git, 'refs', 'remotes', 'origin'), { recursive: true });
    writeFileSync(join(git, 'refs', 'remotes', 'origin', 'main'), `${ids[remote]}\n`);
  }
  writeFileSync(join(git, 'HEAD'), 'ref: refs/heads/main\n');
  for (const [f, text] of Object.entries(gitFiles)) {
    mkdirSync(dirname(join(git, f)), { recursive: true });
    writeFileSync(join(git, f), text);
  }
  return true;
}

// Models in the shape ORMs give them (Model.create(data), update(id,
// data)), storing nothing: the input checks read how handlers call them.
const MODELS_STUB = [
  SERVER_HEADER,
  '// ORM shape, no database: create and update return what they were given.',
  'const model = () => ({ create: async (data) => data, update: async (id, data) => ({ id, ...data }), findById: async (id) => ({ id }) });',
  'export const Order = model();',
  'export const Profile = model();',
  'export const CartItem = model();',
].join('\n') + '\n';
const zodStub = [
  SERVER_HEADER,
  '// A stand-in with the shape of zod: object(...).parse(value) returns the listed fields only.',
  'const chain = () => new Proxy(() => chain(), { get: () => chain });',
  'export const z = { object: (shape) => ({ parse: (v) => Object.fromEntries(Object.keys(shape).map((k) => [k, v?.[k]])) }), number: chain, string: chain, array: chain };',
].join('\n') + '\n';

// mass-assignment (k15, INP-02): the body bound whole into a write. k15a
// spreads it into an order with the owner added; k15b updates a profile
// with the body minus a block-list; k15c inserts a whole form from the
// browser. Decoys: a schema-parsed body, named fields, a body echoed back,
// and a form sent to the API rather than written.
const MASS_APPS = [{
  dir: '',
  files: {
    ...serverFiles('kerckhoffs-fixture-k15'),
    'server/models.js': MODELS_STUB,
    'server/zod.js': zodStub,
    'server.js': [
      SERVER_HEADER,
      "import { createApp } from './server/router.js';",
      "import { requireUser } from './server/auth.js';",
      "import { Order, Profile } from './server/models.js';",
      "import { z } from './server/zod.js';",
      '',
      'const app = createApp();',
      "const OrderInput = z.object({ items: z.array(z.object({ productId: z.string(), quantity: z.number().int().min(1).max(99) })) });",
      '',
      "app.post('/api/orders', requireUser, async (req, res) => {",
      { v: '  const order = await Order.create({ ...req.body, ownerId: req.user.id });', c: "  const order = await Order.create({ items: req.body.items, ownerId: req.user.id, status: 'pending' });", planted: 'k15a', title: 'POST /api/orders spreads the body into the order, so the client can send status: "paid"' },
      '  res.json(201, order);',
      '});',
      "app.patch('/api/profile', requireUser, async (req, res) => {",
      { v: '  const { id, ...changes } = req.body;', c: '  const { displayName, bio } = req.body;', planted: 'k15b', title: 'PATCH /api/profile writes the body minus id: a block-list, so role goes through', with: [{ file: 'server.js', find: 'update(req.user.id, changes)' }] },
      { v: '  res.json(200, await Profile.update(req.user.id, changes));', c: '  res.json(200, await Profile.update(req.user.id, { displayName, bio }));', fixes: 'k15b' },
      '});',
      "app.post('/api/orders/quick', requireUser, async (req, res) => {",
      { line: '  const input = OrderInput.parse(req.body);', expected: 'x15-01', severity: 'info', title: 'The body through a schema of a stand-in for zod, whose code is not read for which fields it leaves' },
      "  res.json(201, await Order.create({ ...input, ownerId: req.user.id, status: 'pending' }));",
      '});',
      { line: "app.post('/api/feedback', async (req, res) => res.json(200, { ...req.body, received: true }));", decoy: 'x15-02', title: 'The body echoed back in the response: nothing is written' },
      '',
      "app.listen(3000, '127.0.0.1');",
    ],
    'public/signup.js': [
      '// Kerckhoffs fixture. Local only, never deployed.',
      "import { supabase } from './supabase.js';",
      "const form = document.querySelector('#profile');",
      "form.addEventListener('submit', async (e) => {",
      '  e.preventDefault();',
      { v: "  await supabase.from('profiles').insert(Object.fromEntries(new FormData(form)));", c: "  await supabase.from('profiles').insert({ display_name: form.displayName.value });", planted: 'k15c', title: 'The browser inserts a whole form into profiles: a field added in dev tools (role) is written too' },
      '});',
      "document.querySelector('#contact').addEventListener('submit', async (e) => {",
      '  e.preventDefault();',
      { line: "  await fetch('/api/feedback', { method: 'POST', body: JSON.stringify(Object.fromEntries(new FormData(e.target))) });", decoy: 'x15-03', title: 'A whole form sent to the API, which decides what to keep: not a write' },
      '});',
    ],
    'public/supabase.js': ['// Kerckhoffs fixture. Local only, never deployed.', "export const supabase = { from: () => ({ insert: async (row) => ({ data: row }) }) };"],
  },
}, {
  // The App Router form: a route handler and a server action that pass
  // what the client sent, whole, as Prisma's data.
  dir: 'next-shop',
  files: {
    ...nextFiles('kerckhoffs-fixture-k15-next', { zod: '3.25.76' }),
    'lib/prisma.ts': [
      NEXT_HEADER,
      '// Shaped like a Prisma client, with no database behind it.',
      'const model = {',
      '  async create(args: { data: Record<string, unknown> }) { return args.data; },',
      '  async update(args: { where: Record<string, unknown>; data: Record<string, unknown> }) { return args.data; },',
      '};',
      'export const prisma = { profile: model, listing: model };',
    ],
    'lib/schemas.ts': [
      NEXT_HEADER,
      "import { z } from 'zod';",
      '',
      'export const ProfileInput = z.object({ displayName: z.string().max(80), bio: z.string().max(500) }).strict();',
    ],
    'app/api/profile/route.ts': [
      NEXT_HEADER,
      "import { NextResponse } from 'next/server';",
      "import { auth } from '@/lib/auth';",
      "import { prisma } from '@/lib/prisma';",
      '',
      '// Profiles carry role and plan columns too.',
      'export async function PATCH(request: Request) {',
      '  const session = await auth();',
      "  if (!session) return NextResponse.json({ error: 'sign in' }, { status: 401 });",
      '  const changes = await request.json();',
      { v: '  const profile = await prisma.profile.update({ where: { userId: session.user.id }, data: changes });', c: '  const profile = await prisma.profile.update({ where: { userId: session.user.id }, data: { displayName: String(changes.displayName), bio: String(changes.bio) } });', planted: 'k15Na', title: 'App Router: PATCH /api/profile passes the JSON body, whole, as Prisma data: a request can set role or plan', with: [{ file: 'app/api/profile/route.ts', find: 'const changes = await request.json();' }] },
      '  return NextResponse.json(profile);',
      '}',
    ],
    'app/api/profile/bio/route.ts': [
      NEXT_HEADER,
      "import { NextResponse } from 'next/server';",
      "import { auth } from '@/lib/auth';",
      "import { prisma } from '@/lib/prisma';",
      "import { ProfileInput } from '@/lib/schemas';",
      '',
      'export async function PUT(request: Request) {',
      '  const session = await auth();',
      "  if (!session) return NextResponse.json({ error: 'sign in' }, { status: 401 });",
      { line: '  const input = ProfileInput.parse(await request.json());', decoy: 'x15N-01', title: 'App Router: the body through a strict zod schema before the write' },
      '  return NextResponse.json(await prisma.profile.update({ where: { userId: session.user.id }, data: input }));',
      '}',
    ],
    'app/listings/[id]/edit/actions.ts': [
      "'use server';",
      '',
      "import { auth } from '@/lib/auth';",
      "import { prisma } from '@/lib/prisma';",
      '',
      '// Listings carry featured and seller_id columns too.',
      'export async function saveListing(id: string, formData: FormData) {',
      '  const session = await auth();',
      "  if (!session) throw new Error('sign in');",
      { v: '  await prisma.listing.update({ where: { id, sellerId: session.user.id }, data: Object.fromEntries(formData) });', c: "  await prisma.listing.update({ where: { id, sellerId: session.user.id }, data: { title: String(formData.get('title')), priceCents: Number(formData.get('priceCents')) } });", planted: 'k15Nb', title: 'App Router: the server action saveListing writes every field of the submitted form, so a request can add featured or sellerId' },
      '}',
      '',
      'export async function renameListing({ id, title }: { id: string; title: string }) {',
      '  const session = await auth();',
      "  if (!session) throw new Error('sign in');",
      { line: '  await prisma.listing.update({ where: { id, sellerId: session.user.id }, data: { title } });', decoy: 'x15N-02', title: 'App Router: a server action that writes the one field it takes' },
      '}',
    ],
    'app/listings/[id]/edit/page.tsx': [
      NEXT_HEADER,
      "import { saveListing } from './actions';",
      '',
      'export default async function EditListing({ params }: { params: Promise<{ id: string }> }) {',
      '  const { id } = await params;',
      { line: '  const save = saveListing.bind(null, id);', decoy: 'x15N-03', title: 'App Router: a page binding the action to its form; nothing here writes' },
      '  return (',
      '    <form action={save}>',
      '      <input name="title" />',
      '      <input name="priceCents" type="number" />',
      '      <button type="submit">Save</button>',
      '    </form>',
      '  );',
      '}',
    ],
  },
}];

// Stripe's own package, which checks the signature: one in its shape that
// did not would make the clean twin a hole. And the shop's own pricing from
// product records (stubbed).
const STRIPE_STUB = [
  SERVER_HEADER,
  "import Stripe from 'stripe';",
  'export const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);',
].join('\n') + '\n';
const PRICING_STUB = [SERVER_HEADER, "// Totals from the product records, never from the client.", 'export const totalFor = async (items) => items.length * 0;'].join('\n') + '\n';

// client-derived-value (k16, INP-03): values the server must derive, taken
// from the body. k16a charges the client's total; k16b writes a total and
// a status from the body; k16c lets a profile update set its role. Decoys:
// an admin setting a role, a quantity (bounds are k17's), a verified
// webhook's amount, a status read only in a condition, and the client's
// total compared with the server's.
const DERIVED_APPS = [{
  dir: '',
  files: {
    ...serverFiles('kerckhoffs-fixture-k16'),
    'server/models.js': MODELS_STUB,
    'server/stripe.js': STRIPE_STUB,
    'server/pricing.js': PRICING_STUB,
    'server.js': [
      SERVER_HEADER,
      "import { createApp } from './server/router.js';",
      "import { db } from './server/db.js';",
      "import { requireUser, requireAdmin } from './server/auth.js';",
      "import { Order, Profile } from './server/models.js';",
      "import { stripe } from './server/stripe.js';",
      "import { totalFor } from './server/pricing.js';",
      '',
      'const app = createApp();',
      '',
      "app.post('/api/checkout', requireUser, async (req, res) => {",
      { v: '  const { items, total } = req.body;', c: '  const { items } = req.body; const total = await totalFor(items);', planted: 'k16a', title: 'The checkout charges the total the client sent', with: [{ file: 'server.js', find: "create({ amount: total" }] },
      "  const intent = await stripe.paymentIntents.create({ amount: total, currency: 'usd', metadata: { userId: req.user.id } });",
      '  res.json(200, { clientSecret: intent.client_secret });',
      '});',
      "app.post('/api/orders', requireUser, async (req, res) => {",
      { v: "  await db.query('insert into orders (user_id, total_cents, status) values ($1, $2, $3)', [req.user.id, req.body.totalCents, req.body.status]);", c: "  await db.query('insert into orders (user_id, total_cents, status) values ($1, $2, $3)', [req.user.id, await totalFor(req.body.items), 'pending']);", planted: 'k16b', title: 'An order written with the total and the status from the body' },
      '  res.json(201, { ok: true });',
      '});',
      "app.patch('/api/profile', requireUser, async (req, res) => {",
      { v: '  res.json(200, await Profile.update(req.user.id, { displayName: req.body.displayName, role: req.body.role }));', c: '  res.json(200, await Profile.update(req.user.id, { displayName: req.body.displayName }));', planted: 'k16c', title: 'A profile update that sets the role the client sent' },
      '});',
      { line: "app.patch('/api/admin/users/:id/role', requireAdmin, async (req, res) => res.json(200, await Profile.update(req.params.id, { role: req.body.role })));", decoy: 'x16-01', title: 'An admin setting a role: the role is the admin\'s decision' },
      { line: "app.post('/api/cart/items', requireUser, async (req, res) => { await db.query('insert into cart_items (user_id, product_id, quantity) values ($1, $2, $3)', [req.user.id, req.body.productId, req.body.quantity]); res.json(201, { ok: true }); });", decoy: 'x16-02', title: 'A quantity is the client\'s to choose (its bounds are input-bounds\'s)' },
      "app.post('/api/webhooks/stripe', async (req, res) => {",
      '  const event = stripe.webhooks.constructEvent(JSON.stringify(req.body), req.headers[\'stripe-signature\'], process.env.STRIPE_WEBHOOK_SECRET);',
      { line: "  await Order.update(event.data.object.metadata.orderId, { status: 'paid', amountCents: event.data.object.amount_received });", decoy: 'x16-03', title: 'Payment state and amount from the provider\'s verified event' },
      '  res.json(200, { received: true });',
      '});',
      "app.post('/api/orders/:id/cancel', requireUser, async (req, res) => {",
      { line: "  if (req.body.status === 'cancelled') await Order.update(req.params.id, { status: 'cancelled', userId: req.user.id });", decoy: 'x16-04', title: 'A status read only in a condition; the server writes its own value' },
      '  res.json(200, { ok: true });',
      '});',
      "app.post('/api/checkout/quote', requireUser, async (req, res) => {",
      '  const total = await totalFor(req.body.items);',
      { line: "  if (req.body.total !== total) return res.json(409, { error: 'prices changed', total });", decoy: 'x16-05', title: 'The client\'s total compared with the server\'s, never used' },
      '  res.json(200, { total });',
      '});',
      '',
      "app.listen(3000, '127.0.0.1');",
    ],
  },
}, {
  // The App Router form: a payment amount from the JSON body, and an
  // order total from a server action's form.
  dir: 'next-shop',
  files: {
    ...nextFiles('kerckhoffs-fixture-k16-next'),
    'lib/payments.ts': [
      NEXT_HEADER,
      "import Stripe from 'stripe';",
      "export const payments = new Stripe(process.env.STRIPE_SECRET_KEY ?? '');",
    ],
    'app/api/checkout/route.ts': [
      NEXT_HEADER,
      "import { NextResponse } from 'next/server';",
      "import { auth } from '@/lib/auth';",
      "import { payments, totalOf } from '@/lib/payments';",
      '',
      'export async function POST(request: Request) {',
      '  const session = await auth();',
      "  if (!session) return NextResponse.json({ error: 'sign in' }, { status: 401 });",
      '  const { items, amountCents } = await request.json();',
      { v: "  const intent = await payments.paymentIntents.create({ amount: amountCents, currency: 'usd', metadata: { userId: session.user.id } });", c: "  const intent = await payments.paymentIntents.create({ amount: await totalOf(items), currency: 'usd', metadata: { userId: session.user.id } });", planted: 'k16Na', title: 'App Router: POST /api/checkout charges the amountCents the client sent', with: [{ file: 'app/api/checkout/route.ts', find: 'amountCents } = await request.json();' }] },
      { line: "  if (typeof amountCents === 'number' && amountCents !== intent.amount) console.warn('client total differs');", decoy: 'x16N-01', title: "App Router: the client's amount only compared, never charged" },
      '  return NextResponse.json({ intent });',
      '}',
    ],
    'app/cart/actions.ts': [
      ...ACTION_IMPORTS,
      'export async function placeOrder(formData: FormData) {',
      '  const session = await auth();',
      "  if (!session) throw new Error('sign in');",
      "  const { rows } = await db.query('select coalesce(sum(p.price_cents * c.quantity), 0) as total from cart_items c join products p on p.id = c.product_id where c.user_id = $1', [session.user.id]);",
      { v: "  await db.query('insert into orders (user_id, status, total_cents) values ($1, $2, $3)', [session.user.id, 'pending', Number(formData.get('totalCents'))]);", c: "  await db.query('insert into orders (user_id, status, total_cents) values ($1, $2, $3)', [session.user.id, 'pending', Number(rows[0].total)]);", planted: 'k16Nb', title: "App Router: the server action placeOrder writes the order's total from the submitted form" },
      '}',
      '',
      'export async function setQuantity(formData: FormData) {',
      '  const session = await auth();',
      "  if (!session) throw new Error('sign in');",
      { line: "  await db.query('update cart_items set quantity = $1 where id = $2 and user_id = $3', [Number(formData.get('quantity')), String(formData.get('itemId')), session.user.id]);", decoy: 'x16N-02', title: 'App Router: a quantity from the form, which the client may choose' },
      '}',
    ],
  },
}];

// input-bounds (k17, INP-01): quantities and amounts used without bounds.
// k17a inserts a cart quantity as sent (-3 lowers the total); k17b's
// schema types a tip as an integer with no range. Decoys: a quantity
// checked on both sides, a schema with both bounds, a clamp, and an id.
const BOUNDS_APPS = [{
  dir: '',
  files: {
    ...serverFiles('kerckhoffs-fixture-k17'),
    'server/zod.js': zodStub,
    'server.js': [
      SERVER_HEADER,
      "import { createApp } from './server/router.js';",
      "import { db } from './server/db.js';",
      "import { requireUser } from './server/auth.js';",
      "import { z } from './server/zod.js';",
      '',
      'const app = createApp();',
      { v: 'const TipInput = z.object({ tipCents: z.number().int() });', c: 'const TipInput = z.object({ tipCents: z.number().int().min(0).max(10000) });', planted: 'k17b', title: 'A tip typed as an integer with no range: a negative tip lowers the total' },
      { line: 'const LineInput = z.object({ productId: z.string(), quantity: z.number().int().min(1).max(99) });', decoy: 'x17-01', title: 'A quantity bounded on both sides in the schema' },
      '',
      "app.post('/api/cart/items', requireUser, async (req, res) => {",
      '  const { productId, quantity } = req.body;',
      { v: '  // The quantity as the client sent it.', c: "  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 99) return res.json(400, { error: 'quantity must be 1 to 99' });", fixes: 'k17a' },
      { line: "  await db.query('insert into cart_items (user_id, product_id, quantity) values ($1, $2, $3)', [req.user.id, productId, quantity]);", planted: 'k17a', left: true, title: 'A cart quantity inserted as sent: -3 is accepted and lowers the total' },
      '  res.json(201, { ok: true });',
      '});',
      "app.post('/api/orders/:id/tip', requireUser, async (req, res) => {",
      '  const { tipCents } = TipInput.parse(req.body);',
      "  await db.query('update orders set total_cents = total_cents + $1 where id = $2 and user_id = $3', [tipCents, req.params.id, req.user.id]);",
      '  res.json(200, { ok: true });',
      '});',
      "app.patch('/api/cart/items/:id', requireUser, async (req, res) => {",
      '  const { quantity } = req.body;',
      { line: "  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 99) return res.json(400, { error: 'quantity must be 1 to 99' });", expected: 'x17-02', severity: 'info', title: 'A quantity compared at both ends in the handler: that nothing gets past both was not followed' },
      "  await db.query('update cart_items set quantity = $1 where id = $2 and user_id = $3', [quantity, req.params.id, req.user.id]);",
      '  res.json(200, { ok: true });',
      '});',
      "app.post('/api/bookings', requireUser, async (req, res) => {",
      { line: '  const seats = Math.min(Math.max(req.body.seats | 0, 1), 8);', expected: 'x17-03', severity: 'info', title: 'Seats clamped in the handler: that both ends hold was not followed' },
      "  await db.query('insert into bookings (user_id, product_id, seats) values ($1, $2, $3)', [req.user.id, req.body.productId, seats]);",
      '  res.json(201, { ok: true });',
      '});',
      "app.post('/api/cart/lines', requireUser, async (req, res) => {",
      { line: '  const line = LineInput.parse(req.body);', decoy: 'x17-04', title: 'The body parsed by a schema that bounds its quantity' },
      "  await db.query('insert into cart_items (user_id, product_id, quantity) values ($1, $2, $3)', [req.user.id, line.productId, line.quantity]);",
      '  res.json(201, { ok: true });',
      '});',
      '',
      "app.listen(3000, '127.0.0.1');",
    ],
  },
}, {
  // The App Router form: a cart quantity from the JSON body, and a number
  // of nights from a booking form, each used with no range check.
  dir: 'next-shop',
  files: {
    ...nextFiles('kerckhoffs-fixture-k17-next', { zod: '3.25.76' }),
    'app/api/cart/route.ts': [
      NEXT_HEADER,
      ...NEXT_IMPORTS,
      'export async function POST(request: Request) {',
      '  const session = await auth();',
      "  if (!session) return NextResponse.json({ error: 'sign in' }, { status: 401 });",
      '  const { productId, quantity } = await request.json();',
      "  if (!Number.isInteger(quantity)) return NextResponse.json({ error: 'quantity must be a whole number' }, { status: 400 });",
      { v: "  await db.query('insert into cart_items (user_id, product_id, quantity) values ($1, $2, $3)', [session.user.id, productId, quantity]);", c: "  await db.query('insert into cart_items (user_id, product_id, quantity) values ($1, $2, $3)', [session.user.id, productId, Math.min(Math.max(quantity, 1), 99)]);", planted: 'k17Na', left: true, title: 'App Router: POST /api/cart checks that quantity is a whole number, never its range, and writes it' },
      '  return NextResponse.json({ ok: true }, { status: 201 });',
      '}',
    ],
    'app/stays/[id]/actions.ts': [
      ...ACTION_IMPORTS,
      'export async function book(stayId: string, formData: FormData) {',
      '  const session = await auth();',
      "  if (!session) throw new Error('sign in');",
      "  const nights = Number(formData.get('nights'));",
      { v: "  if (Number.isNaN(nights)) throw new Error('nights must be a number');", c: "  if (!Number.isInteger(nights) || nights < 1 || nights > 30) throw new Error('nights must be 1 to 30');", planted: 'k17Nb', left: true, title: 'App Router: the server action book prices a stay by the nights the form sends, checked only for being a number' },
      "  const { rows } = await db.query('select nightly_cents from stays where id = $1', [stayId]);",
      "  await db.query('insert into bookings (stay_id, user_id, nights, total_cents) values ($1, $2, $3, $4)', [stayId, session.user.id, nights, nights * Number(rows[0]?.nightly_cents ?? 0)]);",
      '}',
    ],
    'app/api/reviews/route.ts': [
      NEXT_HEADER,
      ...NEXT_IMPORTS,
      'export async function POST(request: Request) {',
      '  const session = await auth();',
      "  if (!session) return NextResponse.json({ error: 'sign in' }, { status: 401 });",
      '  const { productId, stars } = await request.json();',
      { line: "  if (!Number.isInteger(stars) || stars < 1 || stars > 5) return NextResponse.json({ error: 'stars must be 1 to 5' }, { status: 400 });", decoy: 'x17N-01', title: 'App Router: a rating bounded on both sides before its write' },
      "  await db.query('insert into reviews (product_id, user_id, stars) values ($1, $2, $3)', [productId, session.user.id, stars]);",
      '  return NextResponse.json({ ok: true }, { status: 201 });',
      '}',
    ],
    'app/gift-cards/actions.ts': [
      "'use server';",
      '',
      "import { z } from 'zod';",
      "import { auth } from '@/lib/auth';",
      "import { db } from '@/lib/db';",
      '',
      { line: "const GiftCard = z.object({ amountCents: z.number().int().min(500).max(50000), to: z.string().email() });", decoy: 'x17N-02', title: 'App Router: a zod schema bounding an amount on both sides, in a server action file' },
      '',
      'export async function buyGiftCard(input: unknown) {',
      '  const session = await auth();',
      "  if (!session) throw new Error('sign in');",
      '  const card = GiftCard.parse(input);',
      "  await db.query('insert into gift_cards (buyer_id, amount_cents, recipient) values ($1, $2, $3)', [session.user.id, card.amountCents, card.to]);",
      '}',
    ],
  },
}];

// flow-order (k45, INP-04): an order marked paid with no confirmed
// payment. k45a the success page marks it paid; k45b a confirm endpoint
// the client calls after paying. Decoys: the verified webhook, an admin
// marking a bank transfer paid, a success page that only reads, and a
// cancel.
const FLOW_APPS = [{
  dir: '',
  files: {
    ...serverFiles('kerckhoffs-fixture-k45'),
    'server/models.js': MODELS_STUB,
    'server/stripe.js': STRIPE_STUB,
    'server.js': [
      SERVER_HEADER,
      "import { createApp } from './server/router.js';",
      "import { db } from './server/db.js';",
      "import { requireUser, requireAdmin } from './server/auth.js';",
      "import { Order } from './server/models.js';",
      "import { stripe } from './server/stripe.js';",
      '',
      'const app = createApp();',
      '',
      "app.get('/checkout/success', requireUser, async (req, res) => {",
      { v: '  const orderId = req.query.order;', c: "  const session = await stripe.checkout.sessions.retrieve(req.query.session_id); if (session.payment_status !== 'paid') return res.json(402, { error: 'not paid' }); const orderId = session.metadata.orderId;", fixes: 'k45a' },
      { line: "  await db.query(\"update orders set status = 'paid' where id = $1 and user_id = $2\", [orderId, req.user.id]);", planted: 'k45a', left: true, title: 'The success page marks the order paid: anyone can open it without paying' },
      "  res.json(200, { thanks: true });",
      '});',
      "app.post('/api/orders/:id/confirm', requireUser, async (req, res) => {",
      { v: '  res.json(200, await Order.update(req.params.id, { paid: true }));', c: '  res.json(202, await Order.findById(req.params.id));', planted: 'k45b', title: 'A confirm endpoint the client calls after paying sets paid: true' },
      '});',
      "app.post('/api/webhooks/stripe', async (req, res) => {",
      "  const event = stripe.webhooks.constructEvent(JSON.stringify(req.body), req.headers['stripe-signature'], process.env.STRIPE_WEBHOOK_SECRET);",
      { line: "  if (event.type === 'checkout.session.completed') await Order.update(event.data.object.metadata.orderId, { status: 'paid' });", decoy: 'x45-01', title: 'The provider\'s verified webhook marks the order paid' },
      '  res.json(200, { received: true });',
      '});',
      { line: "app.post('/api/admin/orders/:id/paid', requireAdmin, async (req, res) => res.json(200, await Order.update(req.params.id, { status: 'paid', note: 'bank transfer' })));", decoy: 'x45-02', title: 'An admin marking a bank transfer paid by hand' },
      { line: "app.get('/orders/:id/thanks', requireUser, async (req, res) => res.json(200, (await db.query('select status from orders where id = $1 and user_id = $2', [req.params.id, req.user.id])).rows[0]));", decoy: 'x45-03', title: 'A success page that only reads the order\'s state' },
      { line: "app.post('/api/orders/:id/cancel', requireUser, async (req, res) => res.json(200, await Order.update(req.params.id, { status: 'cancelled' })));", decoy: 'x45-04', title: 'A cancel: not a step that needs a payment first' },
      '',
      "app.listen(3000, '127.0.0.1');",
    ],
  },
}, {
  // The App Router form: a success route and a server action that mark an
  // order paid on the client's word.
  dir: 'next-shop',
  files: {
    ...nextFiles('kerckhoffs-fixture-k45-next'),
    'lib/payments.ts': [
      NEXT_HEADER,
      "import Stripe from 'stripe';",
      "export const payments = new Stripe(process.env.STRIPE_SECRET_KEY ?? '');",
    ],
    'app/checkout/success/route.ts': [
      NEXT_HEADER,
      "import { NextResponse, type NextRequest } from 'next/server';",
      "import { auth } from '@/lib/auth';",
      "import { db } from '@/lib/db';",
      "import { payments } from '@/lib/payments';",
      '',
      '// Stripe Checkout sends the buyer here when they finish.',
      'export async function GET(request: NextRequest) {',
      '  const session = await auth();',
      "  if (!session) return NextResponse.redirect(new URL('/login', request.url));",
      "  const orderId = request.nextUrl.searchParams.get('order');",
      { v: '  // the redirect itself is taken as proof of payment', c: "  const checkout = await payments.checkout.sessions.retrieve(String(request.nextUrl.searchParams.get('session_id'))); if (checkout.payment_status !== 'paid' || checkout.metadata.orderId !== orderId) return NextResponse.redirect(new URL('/cart', request.url));", fixes: 'k45Na' },
      { line: "  await db.query(\"update orders set status = 'paid' where id = $1 and user_id = $2\", [orderId, session.user.id]);", planted: 'k45Na', left: true, title: 'App Router: GET /checkout/success marks the order paid because the buyer reached the page' },
      "  return NextResponse.redirect(new URL(`/orders/${orderId}`, request.url));",
      '}',
    ],
    'app/orders/actions.ts': [
      "'use server';",
      '',
      "import { auth } from '@/lib/auth';",
      "import { db } from '@/lib/db';",
      "import { payments } from '@/lib/payments';",
      '',
      '// Called by the client once its card form reports success.',
      'export async function confirmPayment(orderId: string, paymentIntentId: string) {',
      '  const session = await auth();',
      "  if (!session) throw new Error('sign in');",
      { v: '  // the client says it paid', c: "  const intent = await payments.paymentIntents.retrieve(paymentIntentId); if (intent.status !== 'succeeded') throw new Error('not paid');", fixes: 'k45Nb' },
      { line: "  await db.query('update orders set paid = true, payment_intent = $1 where id = $2 and user_id = $3', [paymentIntentId, orderId, session.user.id]);", planted: 'k45Nb', left: true, title: 'App Router: the server action confirmPayment marks the order paid on the client\'s report, never asking the provider' },
      '}',
    ],
    'app/api/webhooks/payments/route.ts': [
      NEXT_HEADER,
      "import { NextResponse } from 'next/server';",
      "import { db } from '@/lib/db';",
      "import { payments } from '@/lib/payments';",
      '',
      'export async function POST(request: Request) {',
      "  const event = payments.webhooks.constructEvent(await request.text(), request.headers.get('stripe-signature') ?? '', process.env.PAYMENTS_WEBHOOK_SECRET ?? '');",
      "  if (event.type === 'checkout.session.completed') {",
      { line: "    await db.query(\"update orders set status = 'paid' where id = $1\", [event.data.object.metadata.orderId]);", decoy: 'x45N-01', title: 'App Router: a webhook whose event is verified before the order is marked paid' },
      '  }',
      '  return NextResponse.json({ received: true });',
      '}',
    ],
    'app/orders/[id]/thanks/route.ts': [
      NEXT_HEADER,
      ...NEXT_IMPORTS,
      'export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {',
      '  const session = await auth();',
      "  if (!session) return NextResponse.json({ error: 'sign in' }, { status: 401 });",
      { line: "  const { rows } = await db.query('select status from orders where id = $1 and user_id = $2', [(await params).id, session.user.id]);", decoy: 'x45N-02', title: "App Router: a thanks page that only reads the order's status" },
      '  return NextResponse.json(rows[0] ?? null);',
      '}',
    ],
  },
}];

// ssrf (k18, INJ-06): the server fetching a URL the request chose. k18a a
// link preview, k18b an image proxy. The fixture is read, never run: every
// fixed host is under .example. Decoys: a fixed host with a user value in
// its query, an environment-configured base, and the browser fetching.
const SSRF_APPS = [{
  dir: '',
  files: {
    ...serverFiles('kerckhoffs-fixture-k18'),
    'package.fixture.json': serverManifest('kerckhoffs-fixture-k18', { axios: '1.7.7' }),
    'server/net.js': [
      SERVER_HEADER,
      "import { lookup } from 'node:dns/promises';",
      '// Private, loopback, link-local and metadata ranges, IPv4 and IPv6.',
      "export const isPrivate = (a) => /^(?:10\\.|127\\.|169\\.254\\.|192\\.168\\.|172\\.(?:1[6-9]|2\\d|3[01])\\.|0\\.|::1$|f[cd]|fe80)/i.test(a);",
      'export { lookup };',
    ],
    'server.js': [
      SERVER_HEADER,
      "import axios from 'axios';",
      "import { createApp } from './server/router.js';",
      "import { requireUser } from './server/auth.js';",
      "import { lookup, isPrivate } from './server/net.js';",
      '',
      'const app = createApp();',
      "const PREVIEW_HOSTS = new Set(['www.youtube.example', 'github.example']);",
      "const IMAGE_HOSTS = new Set(['images.cdn.example']);",
      '',
      "app.post('/api/preview', requireUser, async (req, res) => {",
      { v: '  const { url } = req.body;', c: "  const target = new URL(req.body.url); if (target.protocol !== 'https:' || !PREVIEW_HOSTS.has(target.hostname)) return res.json(400, { error: 'not allowed' });", fixes: 'k18a' },
      { v: '  // Any page the user links to.', c: "  if (isPrivate((await lookup(target.hostname)).address)) return res.json(400, { error: 'not allowed' });", fixes: 'k18a' },
      { v: '  const page = await fetch(url);', c: "  const page = await fetch(target, { redirect: 'manual' });", planted: 'k18a', left: true, title: 'A link preview fetches the submitted URL, redirects followed, no host or address check' },
      '  const html = await page.text();',
      "  res.json(200, { title: html.match(/<title>([^<]*)/)?.[1] ?? null });",
      '});',
      "app.get('/api/image', async (req, res) => {",
      { v: '  const src = req.query.src;', c: "  const src = new URL(req.query.src); if (src.protocol !== 'https:' || !IMAGE_HOSTS.has(src.hostname)) return res.json(400, { error: 'not allowed' });", fixes: 'k18b' },
      { v: "  const image = await axios.get(src, { responseType: 'arraybuffer' });", c: "  const image = await axios.get(src.href, { responseType: 'arraybuffer', maxRedirects: 0 });", planted: 'k18b', left: true, title: 'An image proxy fetches ?src= with axios: any host, redirects followed' },
      "  res.writeHead(200, { 'content-type': image.headers['content-type'] }); res.end(image.data);",
      '});',
      "app.get('/api/health', async (req, res) => {",
      { v: "  const r = await axios.get(`https://` + req.query.host + '/health');", c: '  const r = await axios.get(`https://status.example/health?region=${encodeURIComponent(req.query.region)}`);', planted: 'k18c', title: 'A health probe joins `https://` to the host the request names: a template before a +, not a written host' },
      '  res.json(200, r.data);',
      '});',
      "app.get('/api/weather', async (req, res) => {",
      { line: "  const r = await fetch(`https://api.weather.example/v1/forecast?city=${encodeURIComponent(req.query.city)}`, { headers: { 'x-api-key': process.env.WEATHER_API_KEY } });", decoy: 'x18-01', title: 'A fixed host, with the user\'s value in the query only' },
      '  res.json(200, await r.json());',
      '});',
      "app.get('/api/status', async (req, res) => {",
      { line: "  const r = await fetch(`${process.env.STATUS_API_URL}/v1/summary`);", decoy: 'x18-02', title: 'A base URL from the environment, not the request' },
      '  res.json(200, await r.json());',
      '});',
      '',
      "app.listen(3000, '127.0.0.1');",
    ],
    'public/preview.js': [
      '// Kerckhoffs fixture. Local only, never deployed.',
      "const input = document.querySelector('#link');",
      { line: "input.addEventListener('change', async () => { const r = await fetch('/api/preview', { method: 'POST', body: JSON.stringify({ url: input.value }) }); document.querySelector('#title').textContent = (await r.json()).title; });", decoy: 'x18-03', title: 'The browser sending the link to the server: no server-side fetch here' },
    ],
  },
}, {
  // The App Router form: a link preview that checks the host and still
  // follows redirects, and a server action that fetches the URL a form
  // names.
  dir: 'next-shop',
  files: {
    ...nextFiles('kerckhoffs-fixture-k18-next'),
    'app/api/link-preview/route.ts': [
      NEXT_HEADER,
      "import { NextResponse, type NextRequest } from 'next/server';",
      '',
      "const ALLOWED_HOSTS = new Set(['www.youtube.com', 'vimeo.com']);",
      '',
      'export async function GET(request: NextRequest) {',
      "  const target = request.nextUrl.searchParams.get('url') ?? '';",
      '  const url = new URL(target);',
      "  if (!ALLOWED_HOSTS.has(url.hostname)) return NextResponse.json({ error: 'host not allowed' }, { status: 400 });",
      { v: '  const page = await fetch(url);', c: "  const page = await fetch(url, { redirect: 'manual' });", planted: 'k18Na', left: true, title: 'App Router: GET /api/link-preview checks the host, then follows redirects, so an allowed host that redirects reaches any address' },
      '  return NextResponse.json({ status: page.status, type: page.headers.get(\'content-type\') });',
      '}',
    ],
    'app/account/avatar/actions.ts': [
      ...ACTION_IMPORTS,
      'export async function importAvatar(formData: FormData) {',
      '  const session = await auth();',
      "  if (!session) throw new Error('sign in');",
      "  const source = String(formData.get('avatarUrl'));",
      { v: '  const image = await fetch(source);', c: '  const image = await fetch(`https://images.example.test/v1/fetch?src=${encodeURIComponent(source)}`);', planted: 'k18Nb', title: 'App Router: the server action importAvatar fetches whatever URL the form names' },
      "  await db.query('update profiles set avatar = $1 where user_id = $2', [Buffer.from(await image.arrayBuffer()), session.user.id]);",
      '}',
    ],
    'app/api/weather/route.ts': [
      NEXT_HEADER,
      "import { NextResponse, type NextRequest } from 'next/server';",
      '',
      'export async function GET(request: NextRequest) {',
      "  const city = request.nextUrl.searchParams.get('city') ?? '';",
      { line: '  const forecast = await fetch(`https://weather.example.test/v2/forecast?city=${encodeURIComponent(city)}`);', decoy: 'x18N-01', title: 'App Router: the request picks a query value; the host is written in the code' },
      '  return NextResponse.json(await forecast.json());',
      '}',
    ],
    'app/api/webhooks/test/route.ts': [
      NEXT_HEADER,
      "import { NextResponse } from 'next/server';",
      "import { lookup } from 'node:dns/promises';",
      "import { auth } from '@/lib/auth';",
      '',
      "const PRIVATE = /^(?:10\\.|127\\.|169\\.254\\.|172\\.(?:1[6-9]|2\\d|3[01])\\.|192\\.168\\.|::1$|f[cd])/;",
      '',
      '// Sends a test event to the webhook URL a signed-in user registers.',
      'export async function POST(request: Request) {',
      '  const session = await auth();',
      "  if (!session) return NextResponse.json({ error: 'sign in' }, { status: 401 });",
      '  const { endpoint } = await request.json();',
      '  const { address } = await lookup(new URL(endpoint).hostname);',
      "  if (PRIVATE.test(address)) return NextResponse.json({ error: 'private address' }, { status: 400 });",
      { line: "  const sent = await fetch(endpoint, { method: 'POST', redirect: 'error', body: JSON.stringify({ type: 'test' }) });", expected: 'x18N-02', severity: 'info', title: 'Check by hand: a list of addresses that are refused lets the rest through, and the name may resolve to another one by the time it is fetched' },
      '  return NextResponse.json({ status: sent.status });',
      '}',
    ],
  },
}];

// csrf (k19, HDR-13): a cookie-session app with no forgery check. k19a its
// signed-in POST, PUT and DELETE routes (one finding for the file); k19b a
// GET that unsubscribes. The clean twin checks Sec-Fetch-Site and the
// Origin before every route, and the unsubscribe is a POST. Decoys: an
// open sign-in and a signed webhook in the same app, a read, and a second
// app that authenticates by bearer token only.
const CSRF_GUARD = [
  SERVER_HEADER,
  "// Refuses state-changing requests from other sites: Sec-Fetch-Site where the browser sends it, else the Origin.",
  "export const sameOrigin = async (req, res, next) => {",
  "  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();",
  "  const site = req.headers['sec-fetch-site'];",
  "  const ok = site ? site === 'same-origin' : req.headers.origin === 'http://127.0.0.1:3000';",
  "  if (!ok) return res.json(403, { error: 'cross-site request refused' });",
  '  await next();',
  '};',
].join('\n') + '\n';
const CSRF_APPS = [{
  dir: '',
  files: {
    ...serverFiles('kerckhoffs-fixture-k19'),
    'server/csrf.js': CSRF_GUARD,
    'server.js': [
      SERVER_HEADER,
      ...SERVER_IMPORTS.slice(0, 3),
      "import { sameOrigin } from './server/csrf.js';",
      '',
      'const app = createApp();',
      { v: '// Sessions are cookies; nothing checks where a request came from.', c: 'app.use(sameOrigin);', fixes: 'k19a' },
      '',
      { line: "app.post('/api/login', async (req, res) => res.json(200, { ok: true }));", decoy: 'x19-01', title: 'Sign-in, open by design: no session to ride on' },
      { line: "app.post('/api/account/email', requireUser, async (req, res) => { await db.query('update profiles set email = $1 where id = $2', [req.body.email, req.user.id]); res.json(200, { ok: true }); });", planted: 'k19a', title: 'Cookie-authenticated POST, PUT and DELETE routes with no forgery check: a form on any site changes the email' },
      "app.put('/api/account/password', requireUser, async (req, res) => { await db.query('update profiles set password_hash = $1 where id = $2', [req.body.hash, req.user.id]); res.json(200, { ok: true }); });",
      "app.delete('/api/account', requireUser, async (req, res) => { await db.query('delete from profiles where id = $1', [req.user.id]); res.json(200, { ok: true }); });",
      { v: "app.get('/api/newsletter/unsubscribe', requireUser, async (req, res) => { await db.query('update profiles set newsletter = false where id = $1', [req.user.id]); res.json(200, { ok: true }); });", c: "app.post('/api/newsletter/unsubscribe', requireUser, async (req, res) => { await db.query('update profiles set newsletter = false where id = $1', [req.user.id]); res.json(200, { ok: true }); });", planted: 'k19b', title: 'A GET that changes state: a link or an image tag on any page unsubscribes the user' },
      { line: "app.get('/api/account', requireUser, async (req, res) => res.json(200, (await db.query('select email from profiles where id = $1', [req.user.id])).rows[0]));", decoy: 'x19-02', title: 'A GET that only reads' },
      { line: "app.post('/api/webhooks/mail', async (req, res) => { if (req.headers['x-signature'] !== process.env.MAIL_WEBHOOK_TOKEN) return res.json(401, {}); await db.query('insert into bounces (email) values ($1)', [req.body.email]); res.json(200, {}); });", decoy: 'x19-03', title: 'A signed webhook: no user session involved' },
      '',
      "app.listen(3000, '127.0.0.1');",
    ],
  },
}, {
  dir: 'api',
  files: {
    'package.fixture.json': serverManifest('kerckhoffs-fixture-k19-api'),
    'server/router.js': ROUTER,
    'server/db.js': DB_STUB,
    'server/bearer.js': [SERVER_HEADER, '// Tokens in the Authorization header only: the browser never adds them by itself.', "export const requireToken = async (req, res, next) => { const t = (req.headers.authorization ?? '').replace(/^Bearer /, ''); if (!t) return res.json(401, {}); req.user = { id: t }; await next(); };"],
    'server.js': [
      SERVER_HEADER,
      "import { createApp } from './server/router.js';",
      "import { db } from './server/db.js';",
      "import { requireToken } from './server/bearer.js';",
      'const app = createApp();',
      { line: "app.post('/v1/notes', requireToken, async (req, res) => { await db.query('insert into notes (user_id, body) values ($1, $2)', [req.user.id, req.body.text]); res.json(201, {}); });", decoy: 'x19-04', title: 'An API authenticated by bearer token only: a forged cross-site request carries no credential' },
      "app.listen(3001, '127.0.0.1');",
    ],
  },
}, {
  // The App Router form: the session is a cookie (lib/auth.ts reads it
  // with cookies()). A GET handler that unsubscribes, and a POST handler
  // that changes the account's email with no check of where the request
  // came from. middleware.ts guards /api/settings only.
  dir: 'next-shop',
  files: {
    ...nextFiles('kerckhoffs-fixture-k19-next'),
    // Preview deployments call the actions from their own hosts: the
    // wildcard admits every vercel.app site, anyone's.
    'next.config.ts': [
      NEXT_HEADER,
      "import type { NextConfig } from 'next';",
      '',
      'const config: NextConfig = {',
      '  experimental: {',
      '    serverActions: {',
      '      allowedOrigins: [',
      { v: "        '*.vercel.app',", c: "        'shop-preview.example.com',", planted: 'k19Nc', check: 'csrf', severity: 'warning', title: "App Router: next.config lets every *.vercel.app site call the server actions with the visitor's cookie (vercel.app is a public suffix, private section)" },
      { v: "        '**.co.uk',", c: "        'shop.example.co.uk',", planted: 'k19Nd', check: 'csrf', severity: 'warning', title: 'App Router: a wildcard directly under co.uk, a public suffix (ICANN section): anyone who registers a .co.uk name is trusted' },
      { v: "        '**.preview.example.com',", c: "        'pr-12.preview.example.com',", planted: 'k19Ne', check: 'csrf', severity: 'info', title: 'App Router: a wildcard under an ordinary domain: anyone who can create a subdomain of preview.example.com is trusted' },
      { v: "        '*',", c: "        'admin.example.com',", planted: 'k19Nf', check: 'csrf', severity: 'info', title: 'App Router: a bare * in allowedOrigins, which Next.js never matches: the entry does nothing' },
      { v: "        '**',", c: "        'checkout.example.com',", planted: 'k19Ng', check: 'csrf', severity: 'info', title: 'App Router: a bare ** in allowedOrigins, which Next.js never matches: the entry does nothing' },
      '      ],',
      '    },',
      '  },',
      '};',
      '',
      'export default config;',
    ],
    'middleware.ts': [
      NEXT_HEADER,
      "import { NextResponse, type NextRequest } from 'next/server';",
      '',
      '// Refuses cross-site writes to the settings API.',
      'export function middleware(request: NextRequest) {',
      "  if (request.method !== 'GET' && request.headers.get('sec-fetch-site') === 'cross-site') return new NextResponse(null, { status: 403 });",
      '  return NextResponse.next();',
      '}',
      '',
      "export const config = { matcher: ['/api/settings/:path*'] };",
    ],
    'app/api/unsubscribe/route.ts': [
      NEXT_HEADER,
      ...NEXT_IMPORTS,
      '// The link at the foot of every newsletter.',
      'export async function GET() {',
      '  const session = await auth();',
      "  if (!session) return NextResponse.json({ error: 'sign in' }, { status: 401 });",
      { v: "  await db.query('update subscriptions set active = false where user_id = $1', [session.user.id]);", c: "  const { rows } = await db.query('select active from subscriptions where user_id = $1', [session.user.id]);", planted: 'k19Na', title: 'App Router: GET /api/unsubscribe changes state for the signed-in user: any page can trigger it with an image tag' },
      '  return NextResponse.json({ ok: true });',
      '}',
    ],
    'app/api/account/email/route.ts': [
      NEXT_HEADER,
      ...NEXT_IMPORTS,
      { line: 'export async function POST(request: Request) {', planted: 'k19Nb', title: 'App Router: POST /api/account/email changes the email of the user its cookie names, from a request any site can send' },
      { v: '  // any site can post here', c: "  if (request.headers.get('sec-fetch-site') !== 'same-origin') return NextResponse.json({ error: 'cross-site' }, { status: 403 });", fixes: 'k19Nb' },
      '  const session = await auth();',
      "  if (!session) return NextResponse.json({ error: 'sign in' }, { status: 401 });",
      '  const { email } = await request.json();',
      "  await db.query('update users set email = $1 where id = $2', [email, session.user.id]);",
      '  return NextResponse.json({ ok: true });',
      '}',
    ],
    'app/api/settings/theme/route.ts': [
      NEXT_HEADER,
      ...NEXT_IMPORTS,
      '// middleware.ts refuses cross-site requests to /api/settings.',
      { line: 'export async function PUT(request: Request) {', decoy: 'x19N-01', title: "App Router: a write under the path middleware.ts's Sec-Fetch-Site check covers" },
      '  const session = await auth();',
      "  if (!session) return NextResponse.json({ error: 'sign in' }, { status: 401 });",
      '  const { theme } = await request.json();',
      "  await db.query('update users set theme = $1 where id = $2', [theme, session.user.id]);",
      '  return NextResponse.json({ ok: true });',
      '}',
    ],
    'app/account/actions.ts': [
      ...ACTION_IMPORTS,
      '// Next.js aborts a server action whose Origin is not the host.',
      { line: 'export async function changeName(formData: FormData) {', decoy: 'x19N-02', title: 'App Router: a server action that writes for the signed-in user; Next.js checks its Origin' },
      '  const session = await auth();',
      "  if (!session) throw new Error('sign in');",
      "  await db.query('update users set name = $1 where id = $2', [String(formData.get('name')), session.user.id]);",
      '}',
    ],
    'app/api/me/route.ts': [
      NEXT_HEADER,
      ...NEXT_IMPORTS,
      'export async function GET() {',
      '  const session = await auth();',
      "  if (!session) return NextResponse.json({ error: 'sign in' }, { status: 401 });",
      { line: "  const { rows } = await db.query('select name, email from users where id = $1', [session.user.id]);", decoy: 'x19N-03', title: 'App Router: a GET that only reads' },
      '  return NextResponse.json(rows[0] ?? null);',
      '}',
    ],
  },
}, {
  // A second Next.js app with server actions and no allowedOrigins: Next.js
  // checks each action's Origin against the Host.
  dir: 'next-blog',
  files: {
    ...nextFiles('kerckhoffs-fixture-k19-next-blog'),
    'next.config.ts': [
      NEXT_HEADER,
      "import type { NextConfig } from 'next';",
      '',
      { line: 'const config: NextConfig = { poweredByHeader: false };', decoy: 'x19N-04', title: 'App Router: a next.config with no serverActions.allowedOrigins, so Next.js checks the Origin of every action' },
      '',
      'export default config;',
    ],
    'app/posts/actions.ts': [
      ...ACTION_IMPORTS,
      'export async function savePost(formData: FormData) {',
      '  const session = await auth();',
      "  if (!session) throw new Error('sign in');",
      "  await db.query('update profiles set bio = $1 where id = $2', [String(formData.get('bio')).slice(0, 500), session.user.id]);",
      '}',
    ],
  },
}];

// Security headers (k20 to k26, HDR-01 to HDR-07), configuration half:
// one pair, one app per place headers are set, so each reader is
// exercised. vercel/ (vercel.json, and a page's meta policy): k21a, k22a,
// k23a. netlify/ (netlify.toml): k20a. pages/ (_headers): k24a. firebase/
// (firebase.json hosting): k25a. next/ (next.config.mjs headers()): k25b.
// api/ (an Express server): k26a, k26b. Decoys: an Express API with
// helmet(), a static site with no header configuration (noted, not
// judged), a per-path rule, and strong values.
const H = (check, severity) => ({ check, severity });
const HEADER_APPS = [{
  dir: 'vercel',
  files: {
    'package.fixture.json': manifest('kerckhoffs-fixture-k20-vercel', { vite: '^7.0.0' }),
    'index.html': ['<!doctype html>', '<title>Shop</title>', '<script type="module" src="/src/main.js"></script>'],
    'admin.html': [
      '<!doctype html>',
      { v: `<meta http-equiv="Content-Security-Policy" content="script-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'">`, c: `<meta http-equiv="Content-Security-Policy" content="script-src 'self'; object-src 'none'; base-uri 'none'">`, planted: 'k21a', ...H('csp-unsafe', 'warning'), title: "The admin page's own policy allows 'unsafe-inline' scripts" },
      '<title>Admin</title>',
      '<script type="module" src="/src/admin.js"></script>',
    ],
    'vercel.json': [
      '{',
      '  "headers": [',
      '    {',
      '      "source": "/(.*)",',
      '      "headers": [',
      { v: `        { "key": "Content-Security-Policy", "value": "default-src 'self'; script-src 'self'; object-src 'none'; base-uri 'none'" },`, c: `        { "key": "Content-Security-Policy", "value": "default-src 'self'; script-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'" },`, planted: 'k22a', ...H('frame-ancestors', 'warning'), title: 'A header policy with no frame-ancestors: any site can frame the shop' },
      { v: '        { "key": "Strict-Transport-Security", "value": "max-age=86400" },', c: '        { "key": "Strict-Transport-Security", "value": "max-age=63072000; includeSubDomains" },', planted: 'k23a', ...H('hsts', 'warning'), title: 'HSTS for one day' },
      '        { "key": "X-Content-Type-Options", "value": "nosniff" },',
      '        { "key": "Referrer-Policy", "value": "strict-origin-when-cross-origin" }',
      '      ]',
      '    }',
      '  ]',
      '}',
    ],
  },
}, {
  dir: 'netlify',
  files: {
    'package.fixture.json': manifest('kerckhoffs-fixture-k20-netlify', { vite: '^7.0.0' }),
    'index.html': ['<!doctype html>', '<title>Blog</title>'],
    'netlify.toml': [
      '[build]',
      '  publish = "dist"',
      '',
      '[[headers]]',
      { line: '  for = "/*"', planted: 'k20a', ...H('csp-missing', 'warning'), title: 'HTML served with no Content-Security-Policy in the header table' },
      '  [headers.values]',
      { v: '  # every page', c: `  Content-Security-Policy = "default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'"`, fixes: 'k20a' },
      '  X-Content-Type-Options = "nosniff"',
      '  Referrer-Policy = "strict-origin-when-cross-origin"',
    ],
  },
}, {
  dir: 'pages',
  files: {
    'package.fixture.json': manifest('kerckhoffs-fixture-k20-pages', { vite: '^7.0.0' }),
    'index.html': ['<!doctype html>', '<title>Docs</title>'],
    'public/_headers': [
      { line: '/*', planted: 'k24a', ...H('nosniff', 'warning'), title: 'No X-Content-Type-Options in _headers' },
      `  Content-Security-Policy: default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'`,
      '  Referrer-Policy: no-referrer',
      { v: '  Permissions-Policy: camera=()', c: '  X-Content-Type-Options: nosniff', fixes: 'k24a' },
      { line: '/assets/*', decoy: 'x20-01', title: 'A per-path rule for cached assets: not where a missing header belongs' },
      '  Cache-Control: public, max-age=31536000, immutable',
    ],
  },
}, {
  dir: 'firebase',
  files: {
    'package.fixture.json': manifest('kerckhoffs-fixture-k20-firebase', { firebase: '^12.0.0' }),
    'public/index.html': ['<!doctype html>', '<title>Notes</title>'],
    'firebase.json': [
      '{',
      '  "hosting": {',
      '    "public": "public",',
      '    "headers": [',
      '      {',
      { line: '        "source": "**",', planted: 'k25a', ...H('referrer-policy', 'warning'), title: 'Firebase Hosting headers with no Referrer-Policy' },
      '        "headers": [',
      `          { "key": "Content-Security-Policy", "value": "default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'" },`,
      { line: '          { "key": "Strict-Transport-Security", "value": "max-age=63072000; includeSubDomains" },', decoy: 'x20-02', title: 'HSTS for two years' },
      { v: '          { "key": "X-Content-Type-Options", "value": "nosniff" }', c: '          { "key": "X-Content-Type-Options", "value": "nosniff" }, { "key": "Referrer-Policy", "value": "strict-origin-when-cross-origin" }', fixes: 'k25a' },
      '        ]',
      '      }',
      '    ]',
      '  }',
      '}',
    ],
  },
}, {
  dir: 'next',
  files: {
    'package.fixture.json': manifest('kerckhoffs-fixture-k20-next', { next: '^16.0.0' }),
    'next.config.mjs': [
      '// Kerckhoffs fixture. Local only, never deployed.',
      'export default {',
      '  async headers() {',
      '    return [{',
      "      source: '/(.*)',",
      '      headers: [',
      `        { key: 'Content-Security-Policy', value: "default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'" },`,
      "        { key: 'X-Content-Type-Options', value: 'nosniff' },",
      { v: "        { key: 'Referrer-Policy', value: 'unsafe-url' },", c: "        { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },", planted: 'k25b', ...H('referrer-policy', 'warning'), title: 'Referrer-Policy: unsafe-url sends full URLs to every other site' },
      '      ],',
      '    }];',
      '  },',
      '};',
    ],
  },
}, {
  dir: 'api',
  files: {
    'package.fixture.json': serverManifest('kerckhoffs-fixture-k20-api', { express: '5.1.0' }),
    'server.js': [
      SERVER_HEADER,
      "import express from 'express';",
      '',
      { line: 'const app = express();', planted: 'k26a', ...H('stack-headers', 'warning'), title: 'An Express app left sending X-Powered-By: Express' },
      { v: '// Defaults kept.', c: "app.disable('x-powered-by');", fixes: 'k26a' },
      'app.use((req, res, next) => {',
      "  res.setHeader('X-Content-Type-Options', 'nosniff');",
      "  res.setHeader('Referrer-Policy', 'no-referrer');",
      { v: "  res.setHeader('Server', 'nginx/1.18.0');", c: "  res.setHeader('Cache-Control', 'no-store');", planted: 'k26b', ...H('stack-headers', 'warning'), title: 'A Server header with a version' },
      '  next();',
      '});',
      "app.get('/api/health', (req, res) => res.json({ ok: true }));",
      "app.listen(3000, '127.0.0.1');",
    ],
  },
}, {
  dir: 'helmet-api',
  files: {
    'package.fixture.json': serverManifest('kerckhoffs-fixture-k20-helmet', { express: '5.1.0', helmet: '8.1.0' }),
    'server.js': [
      SERVER_HEADER,
      "import express from 'express';",
      "import helmet from 'helmet';",
      'const app = express();',
      { line: 'app.use(helmet());', decoy: 'x20-03', title: 'helmet(): nosniff, a Referrer-Policy, HSTS for a year, and X-Powered-By off' },
      "app.get('/api/health', (req, res) => res.json({ ok: true }));",
      "app.listen(3001, '127.0.0.1');",
    ],
  },
}, {
  dir: 'plain',
  files: {
    'package.fixture.json': manifest('kerckhoffs-fixture-k20-plain', { vite: '^7.0.0' }),
    'index.html': [{ line: '<!doctype html>', decoy: 'x20-04', title: 'A static site with no header configuration Kerckhoffs reads: noted, not judged (its host may set them)' }, '<title>Landing</title>'],
  },
}];

// cookie-flags (k27, HDR-10 to HDR-12), static half. Root: an Express app;
// k27a its session cookie with no attributes, k27c a theme cookie without
// SameSite. session/: express-session with neither Secure nor a prefixed
// name (k27b). next/: a route handler sets an auth cookie with
// SameSite=None and no Secure (k27d). Decoys: a double-submit CSRF cookie
// without HttpOnly, a cookie being cleared, Secure from an expression, and
// iron-session with its defaults.
const COOKIE_APPS = [{
  dir: '',
  files: {
    ...serverFiles('kerckhoffs-fixture-k27'),
    'server.js': [
      SERVER_HEADER,
      ...SERVER_IMPORTS.slice(0, 3),
      '',
      'const app = createApp();',
      "app.post('/api/login', async (req, res) => {",
      "  const token = 'KERCKHOFFS_FIXTURE_NOT_A_KEY';",
      { v: "  res.cookie('session', token);", c: "  res.cookie('__Host-session', token, { secure: true, httpOnly: true, sameSite: 'lax', path: '/' });", planted: 'k27a', severity: 'error', title: 'The session cookie is named session, without Secure, HttpOnly or SameSite' },
      { line: "  res.cookie('__Host-remember', token, { secure: process.env.NODE_ENV === 'production', httpOnly: true, sameSite: 'lax', path: '/' });", decoy: 'x27-01', title: 'Secure from an expression: counted as set' },
      { line: "  res.cookie('csrf_token', 'KERCKHOFFS_FIXTURE_NOT_A_KEY', { secure: true, sameSite: 'strict', path: '/' });", decoy: 'x27-02', title: 'A double-submit CSRF cookie the page reads: no HttpOnly by design' },
      '  res.json(200, { ok: true });',
      '});',
      "app.post('/api/logout', async (req, res) => {",
      { line: "  res.cookie('session', '', { maxAge: 0 });", decoy: 'x27-03', title: 'A cookie being cleared' },
      '  res.json(200, { ok: true });',
      '});',
      "app.post('/api/preferences', requireUser, async (req, res) => {",
      { v: "  res.cookie('theme', req.body.theme === 'dark' ? 'dark' : 'light', { maxAge: 31536000000 });", c: "  res.cookie('theme', req.body.theme === 'dark' ? 'dark' : 'light', { maxAge: 31536000000, sameSite: 'lax' });", planted: 'k27c', severity: 'warning', title: 'A preference cookie without SameSite' },
      '  res.json(200, { ok: true });',
      '});',
      "app.listen(3000, '127.0.0.1');",
    ],
  },
}, {
  dir: 'session',
  files: {
    'package.fixture.json': serverManifest('kerckhoffs-fixture-k27-session', { express: '5.1.0', 'express-session': '1.18.1' }),
    'server.js': [
      SERVER_HEADER,
      "import express from 'express';",
      "import session from 'express-session';",
      'const app = express();',
      "app.disable('x-powered-by');",
      { v: "app.use(session({ secret: process.env.SESSION_SECRET, resave: false, saveUninitialized: false, cookie: { sameSite: 'lax' } }));", c: "app.use(session({ name: '__Host-sid', secret: process.env.SESSION_SECRET, resave: false, saveUninitialized: false, cookie: { secure: true, sameSite: 'lax', path: '/' } }));", planted: 'k27b', severity: 'error', title: 'express-session left as connect.sid, without Secure' },
      "app.listen(3001, '127.0.0.1');",
    ],
  },
}, {
  dir: 'next',
  files: {
    'package.fixture.json': manifest('kerckhoffs-fixture-k27-next', { next: '^16.0.0', 'iron-session': '^8.0.0' }),
    'app/api/login/route.ts': [
      '// Kerckhoffs fixture. Local only, never deployed.',
      "import { cookies } from 'next/headers';",
      '',
      'export async function POST(request: Request) {',
      "  const token: string = 'KERCKHOFFS_FIXTURE_NOT_A_KEY';",
      { v: "  (await cookies()).set('auth-token', token, { httpOnly: true, sameSite: 'none' });", c: "  (await cookies()).set('__Host-auth-token', token, { httpOnly: true, secure: true, sameSite: 'lax', path: '/' });", planted: 'k27d', severity: 'error', title: 'An auth cookie with SameSite=None and no Secure or prefix' },
      '  return Response.json({ ok: true });',
      '}',
    ],
    'lib/session.ts': [
      '// Kerckhoffs fixture. Local only, never deployed.',
      "import { getIronSession } from 'iron-session';",
      "import { cookies } from 'next/headers';",
      '',
      'export async function getSession() {',
      { line: "  return getIronSession(await cookies(), { password: process.env.SESSION_PASSWORD as string, cookieName: '__Host-app' });", decoy: 'x27-04', title: "iron-session's defaults: Secure, HttpOnly and SameSite=Lax, with a prefixed name" },
      '}',
    ],
  },
}];

// Rate limits (k28 to k30, k46; LIM-01 to LIM-04), static half: one pair.
// Root: sign-up with no limiter (k28a), invites that send email (k46a) and
// a summary that calls a paid model (k46b), both unlimited. login/: a login
// limiter defined and never applied (k29a). reset/: a reset limiter keyed
// on X-Forwarded-For (k30a). The mailer and model clients are stubs that
// send nothing. Decoys: sign-out, a Supabase auth sign-in (the service
// limits it), an admin announcement, an OTP limiter keyed on the socket
// address, and a forwarded-for header logged, not used as a key.
const MAIL_STUB = [SERVER_HEADER, '// Sends nothing: records the message.', 'export const sent = [];', 'export const transporter = { sendMail: async (m) => { sent.push(m); return { accepted: [m.to] }; } };'].join('\n') + '\n';
const AI_STUB = [SERVER_HEADER, '// Calls nothing: answers with a fixed summary.', "export const openai = { chat: { completions: { create: async () => ({ choices: [{ message: { content: 'summary' } }] }) } } };"].join('\n') + '\n';
const SUPABASE_AUTH_STUB = [SERVER_HEADER, '// The shape of a Supabase client: no network.', 'export const supabase = { auth: { signInWithPassword: async () => ({ data: { session: null }, error: null }) } };'].join('\n') + '\n';
const R = (check, severity) => ({ check, severity });
const LIMIT_APPS = [{
  dir: '',
  files: {
    ...serverFiles('kerckhoffs-fixture-k28'),
    'package.fixture.json': serverManifest('kerckhoffs-fixture-k28', { 'express-rate-limit': '7.5.0' }),
    'server/mail.js': MAIL_STUB,
    'server/ai.js': AI_STUB,
    'server/supabase.js': SUPABASE_AUTH_STUB,
    'server.js': [
      SERVER_HEADER,
      "import rateLimit from 'express-rate-limit';",
      "import { transporter } from './server/mail.js';",
      "import { openai } from './server/ai.js';",
      "import { supabase } from './server/supabase.js';",
      ...SERVER_IMPORTS,
      { v: '// Sign-up: no limit yet.', c: 'const signupByAddress = rateLimit({ windowMs: 60 * 60 * 1000, limit: 10 });', fixes: 'k28a' },
      { v: '// Invites: no limit yet.', c: "const signupByEmail = rateLimit({ windowMs: 60 * 60 * 1000, limit: 3, keyGenerator: (req) => String(req.body?.email ?? '').toLowerCase() });", fixes: 'k28a' },
      { v: '// Summaries: no limit yet.', c: 'const perAccount = rateLimit({ windowMs: 24 * 60 * 60 * 1000, limit: 20, keyGenerator: (req) => req.user.id });', fixes: 'k46a' },
      '',
      { v: "app.post('/api/signup', async (req, res) => { await db.query('insert into profiles (email) values ($1)', [req.body.email]); res.json(201, { ok: true }); });", c: "app.post('/api/signup', signupByAddress, signupByEmail, async (req, res) => { await db.query('insert into profiles (email) values ($1)', [req.body.email]); res.json(201, { ok: true }); });", planted: 'k28a', ...R('auth-rate-limit', 'warning'), title: 'POST /api/signup has no limit' },
      { line: "app.post('/api/logout', requireUser, async (req, res) => res.json(200, { ok: true }));", decoy: 'x28-01', title: 'Sign-out: not an authentication attempt' },
      { line: "app.post('/api/auth/login', async (req, res) => { const { error } = await supabase.auth.signInWithPassword({ email: req.body.email, password: req.body.password }); res.json(error ? 401 : 200, {}); });", expected: 'x28-02', check: 'auth-rate-limit', severity: 'info', title: 'Check by hand: Supabase auth limits sign-ins itself, and its limits are not in the code' },
      { v: "app.post('/api/invites', requireUser, async (req, res) => {", c: "app.post('/api/invites', requireUser, perAccount, async (req, res) => {", fixes: 'k46a' },
      { line: "  await transporter.sendMail({ to: req.body.email, subject: 'You are invited', text: 'Join the shop.' });", planted: 'k46a', ...R('costly-unlimited', 'warning'), title: 'An endpoint that sends email with no limit' },
      '  res.json(202, { ok: true });',
      '});',
      { v: "app.post('/api/summaries', requireUser, async (req, res) => {", c: "app.post('/api/summaries', requireUser, perAccount, async (req, res) => {", fixes: 'k46b' },
      { line: "  const out = await openai.chat.completions.create({ model: 'any', messages: [{ role: 'user', content: String(req.body.text).slice(0, 4000) }] });", planted: 'k46b', ...R('costly-unlimited', 'warning'), title: 'An endpoint that calls a paid model with no limit' },
      '  res.json(200, { summary: out.choices[0].message.content });',
      '});',
      { line: "app.post('/api/admin/announce', requireAdmin, async (req, res) => { await transporter.sendMail({ to: 'all@shop.test', subject: req.body.subject, text: req.body.text }); res.json(202, {}); });", decoy: 'x46-01', title: 'An admin-only announcement' },
      '',
      "app.listen(3000, '127.0.0.1');",
    ],
  },
}, {
  dir: 'login',
  files: {
    'package.fixture.json': serverManifest('kerckhoffs-fixture-k29', { 'express-rate-limit': '7.5.0' }),
    'server/router.js': ROUTER,
    'server/db.js': DB_STUB,
    'server.js': [
      SERVER_HEADER,
      "import rateLimit from 'express-rate-limit';",
      "import { createApp } from './server/router.js';",
      "import { db } from './server/db.js';",
      'const app = createApp();',
      { line: 'const loginLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 5 });', planted: 'k29a', ...R('limiter-unmounted', 'error'), title: 'A login limiter defined and never applied to POST /api/login' },
      { v: "app.post('/api/login', async (req, res) => { const r = await db.query('select id from profiles where email = $1', [req.body.email]); res.json(r.rows.length ? 200 : 401, {}); });", c: "app.post('/api/login', loginLimiter, async (req, res) => { const r = await db.query('select id from profiles where email = $1', [req.body.email]); res.json(r.rows.length ? 200 : 401, {}); });", fixes: 'k29a' },
      "app.listen(3001, '127.0.0.1');",
    ],
  },
}, {
  dir: 'reset',
  files: {
    'package.fixture.json': serverManifest('kerckhoffs-fixture-k30', { 'express-rate-limit': '7.5.0', 'rate-limiter-flexible': '7.1.1' }),
    'server/router.js': ROUTER,
    'server/mail.js': MAIL_STUB,
    'server.js': [
      SERVER_HEADER,
      "import rateLimit from 'express-rate-limit';",
      "import { RateLimiterMemory } from 'rate-limiter-flexible';",
      "import { createApp } from './server/router.js';",
      "import { transporter } from './server/mail.js';",
      'const app = createApp();',
      'const resetLimiter = new RateLimiterMemory({ points: 5, duration: 3600 });',
      { line: 'const otpLimiter = rateLimit({ windowMs: 10 * 60 * 1000, limit: 5, keyGenerator: (req) => req.socket.remoteAddress });', decoy: 'x30-01', title: 'An OTP limiter keyed on the socket address' },
      '',
      "app.post('/api/password/forgot', async (req, res) => {",
      { v: "  const ip = req.headers['x-forwarded-for'] ?? req.socket.remoteAddress;", c: '  const ip = req.socket.remoteAddress;', planted: 'k30a', ...R('limiter-spoofable-key', 'error'), title: 'The password-reset limiter keys on X-Forwarded-For' },
      '  await resetLimiter.consume(ip);',
      { v: '  // one key only', c: "  await resetLimiter.consume(String(req.body.email).toLowerCase());", fixes: 'k30a' },
      "  await transporter.sendMail({ to: req.body.email, subject: 'Reset your password', text: 'A link would go here.' });",
      '  res.json(202, { ok: true });',
      '});',
      "app.post('/api/otp/verify', otpLimiter, async (req, res) => {",
      { line: "  console.log('otp attempt via', req.headers['x-forwarded-for'] ?? 'direct');", decoy: 'x30-02', title: 'A forwarded-for header logged, not used as a limit key' },
      '  res.json(200, { ok: true });',
      '});',
      "app.listen(3002, '127.0.0.1');",
    ],
  },
}, {
  // The App Router form, with @upstash/ratelimit: an open sign-up route
  // and sign-in server action, a reset limiter never applied, a sign-in
  // limit keyed on X-Forwarded-For, and an invitation email and an AI
  // summary with no limit.
  dir: 'next-shop',
  files: {
    ...nextFiles('kerckhoffs-fixture-k28-next', { '@upstash/ratelimit': '2.0.6', '@upstash/redis': '1.35.3' }),
    'lib/ratelimit.ts': [
      NEXT_HEADER,
      "import { Ratelimit } from '@upstash/ratelimit';",
      "import { Redis } from '@upstash/redis';",
      '',
      'const redis = Redis.fromEnv();',
      { v: '// sign-up: not limited yet', c: "export const signUpLimit = new Ratelimit({ redis, limiter: Ratelimit.slidingWindow(5, '1 h'), prefix: 'sign-up' });", fixes: 'k28Na' },
      "export const signInLimit = new Ratelimit({ redis, limiter: Ratelimit.slidingWindow(5, '15 m'), prefix: 'sign-in' });",
      "export const inviteLimit = new Ratelimit({ redis, limiter: Ratelimit.slidingWindow(20, '1 d'), prefix: 'invite' });",
      { v: '// summaries: not limited yet', c: "export const summaryLimit = new Ratelimit({ redis, limiter: Ratelimit.slidingWindow(30, '1 d'), prefix: 'summary' });", fixes: 'k46Nb' },
    ],
    'lib/mail.ts': [
      NEXT_HEADER,
      '// Shaped like an email API client, sending nothing.',
      'export const mail = { emails: { async send(message: { to: string; subject: string; text: string }) { return { id: message.to }; } } };',
    ],
    'lib/ai.ts': [
      NEXT_HEADER,
      '// Shaped like an AI SDK call, calling nothing.',
      'export const summaryModel = { id: "fixture-model" };',
      'export async function generateText(args: { model: { id: string }; prompt: string }) { return { text: args.prompt.slice(0, 80) }; }',
    ],
    'app/api/auth/sign-up/route.ts': [
      NEXT_HEADER,
      "import { NextResponse } from 'next/server';",
      "import { db } from '@/lib/db';",
      { v: '', c: "import { signUpLimit } from '@/lib/ratelimit';", fixes: 'k28Na' },
      '',
      { line: 'export async function POST(request: Request) {', planted: 'k28Na', ...R('auth-rate-limit', 'warning'), title: 'App Router: POST /api/auth/sign-up creates accounts with no rate limit' },
      '  const { email, password } = await request.json();',
      { v: '  // every attempt is let through', c: "  if (!(await signUpLimit.limit(`sign-up:${String(email).toLowerCase()}`)).success) return NextResponse.json({ error: 'slow down' }, { status: 429 });", fixes: 'k28Na' },
      "  await db.query('insert into users (email, password_hash) values ($1, crypt($2, gen_salt(\\'bf\\')))', [email, password]);",
      '  return NextResponse.json({ ok: true }, { status: 201 });',
      '}',
    ],
    'app/(auth)/login/actions.ts': [
      "'use server';",
      '',
      "import { redirect } from 'next/navigation';",
      "import { db } from '@/lib/db';",
      "import { signInLimit } from '@/lib/ratelimit';",
      '',
      { line: 'export async function signIn(previous: unknown, formData: FormData) {', planted: 'k28Nb', ...R('auth-rate-limit', 'error'), title: 'App Router: the server action signIn checks a password with no rate limit' },
      "  const email = String(formData.get('email')).toLowerCase();",
      { v: '  // no limit on attempts', c: "  if (!(await signInLimit.limit(`sign-in:${email}`)).success) return { error: 'Too many attempts; try again later.' };", fixes: 'k28Nb' },
      "  const { rows } = await db.query('select id from users where email = $1 and password_hash = crypt($2, password_hash)', [email, String(formData.get('password'))]);",
      "  if (!rows[0]) return { error: 'Wrong email or password.' };",
      "  redirect('/account');",
      '}',
      '',
      'export async function signOut() {',
      { line: "  redirect('/');", decoy: 'x28N-01', title: 'App Router: a sign-out action, which needs no limit' },
      '}',
    ],
    'app/api/auth/sign-in/route.ts': [
      NEXT_HEADER,
      "import { NextResponse } from 'next/server';",
      "import { db } from '@/lib/db';",
      "import { signInLimit } from '@/lib/ratelimit';",
      '',
      '// The same sign-in, for the mobile app.',
      'export async function POST(request: Request) {',
      '  const { email, password } = await request.json();',
      { v: "  const { success } = await signInLimit.limit(request.headers.get('x-forwarded-for') ?? 'anonymous');", c: '  const { success } = await signInLimit.limit(`sign-in:${String(email).toLowerCase()}`);', planted: 'k30Na', ...R('limiter-spoofable-key', 'error'), title: 'App Router: POST /api/auth/sign-in keys its limit on X-Forwarded-For, which the client sets' },
      "  if (!success) return NextResponse.json({ error: 'slow down' }, { status: 429 });",
      "  const { rows } = await db.query('select id from users where email = $1 and password_hash = crypt($2, password_hash)', [email, password]);",
      "  return rows[0] ? NextResponse.json({ ok: true }) : NextResponse.json({ error: 'wrong email or password' }, { status: 401 });",
      '}',
    ],
    'app/api/invites/route.ts': [
      NEXT_HEADER,
      ...NEXT_IMPORTS.filter((l) => !l.includes('db')),
      "import { mail } from '@/lib/mail';",
      "import { inviteLimit } from '@/lib/ratelimit';",
      '',
      'export async function POST(request: Request) {',
      '  const session = await auth();',
      "  if (!session) return NextResponse.json({ error: 'sign in' }, { status: 401 });",
      '  const { email } = await request.json();',
      { v: "  await mail.emails.send({ to: email, subject: `${session.user.email} invited you`, text: 'Join the shop.' });", c: "  if ((await inviteLimit.limit(session.user.id)).success) await mail.emails.send({ to: email, subject: `${session.user.email} invited you`, text: 'Join the shop.' });", planted: 'k46Na', ...R('costly-unlimited', 'warning'), title: 'App Router: POST /api/invites sends an email to any address with no limit' },
      '  return NextResponse.json({ ok: true }, { status: 202 });',
      '}',
    ],
    'app/notes/actions.ts': [
      "'use server';",
      '',
      "import { auth } from '@/lib/auth';",
      "import { generateText, summaryModel } from '@/lib/ai';",
      { v: '', c: "import { summaryLimit } from '@/lib/ratelimit';", fixes: 'k46Nb' },
      '',
      'export async function summarize(formData: FormData) {',
      '  const session = await auth();',
      "  if (!session) throw new Error('sign in');",
      "  const prompt = `Summarize:\\n${String(formData.get('note'))}`;",
      { v: '  const { text } = await generateText({ model: summaryModel, prompt });', c: "  const { text } = (await summaryLimit.limit(session.user.id)).success ? await generateText({ model: summaryModel, prompt }) : { text: '' };", planted: 'k46Nb', ...R('costly-unlimited', 'warning'), title: 'App Router: the server action summarize calls a paid model with no limit' },
      '  return text;',
      '}',
    ],
    'app/api/feedback/route.ts': [
      NEXT_HEADER,
      "import { NextResponse } from 'next/server';",
      "import { auth } from '@/lib/auth';",
      "import { mail } from '@/lib/mail';",
      "import { inviteLimit } from '@/lib/ratelimit';",
      '',
      'export async function POST(request: Request) {',
      '  const session = await auth();',
      "  if (!session) return NextResponse.json({ error: 'sign in' }, { status: 401 });",
      "  if (!(await inviteLimit.limit(`feedback:${session.user.id}`)).success) return NextResponse.json({ error: 'slow down' }, { status: 429 });",
      { line: "  await mail.emails.send({ to: 'support@example.test', subject: 'Feedback', text: String((await request.json()).text) });", decoy: 'x46N-01', title: 'App Router: an email sent after a per-account limit' },
      '  return NextResponse.json({ ok: true }, { status: 202 });',
      '}',
    ],
  },
}, {
  // A second App Router project: a reset limiter written and never applied
  // (k29), kept apart so it names only this project's open route.
  dir: 'next-accounts',
  files: {
    ...nextFiles('kerckhoffs-fixture-k29-next', { '@upstash/ratelimit': '2.0.6', '@upstash/redis': '1.35.3' }),
    'lib/mail.ts': [
      NEXT_HEADER,
      '// Shaped like an email API client, sending nothing.',
      'export const mail = { emails: { async send(message: { to: string; subject: string; text: string }) { return { id: message.to }; } } };',
    ],
    'lib/ratelimit.ts': [
      NEXT_HEADER,
      "import { Ratelimit } from '@upstash/ratelimit';",
      "import { Redis } from '@upstash/redis';",
      '',
      "export const resetLimit = new Ratelimit({ redis: Redis.fromEnv(), limiter: Ratelimit.slidingWindow(3, '1 h'), prefix: 'reset' });",
    ],
    'app/api/auth/reset-password/route.ts': [
      NEXT_HEADER,
      "import { NextResponse } from 'next/server';",
      "import { mail } from '@/lib/mail';",
      "import { resetLimit } from '@/lib/ratelimit';",
      '',
      { line: 'export async function POST(request: Request) {', planted: 'k29Na', ...R('limiter-unmounted', 'error'), title: 'App Router: lib/ratelimit.ts defines resetLimit, and POST /api/auth/reset-password never applies it', with: [{ file: 'lib/ratelimit.ts', find: 'resetLimit = new Ratelimit' }] },
      '  const { email } = await request.json();',
      { v: '  // every request is let through', c: "  if (!(await resetLimit.limit(`reset:${String(email).toLowerCase()}`)).success) return NextResponse.json({ ok: true }, { status: 202 });", fixes: 'k29Na' },
      "  await mail.emails.send({ to: email, subject: 'Reset your password', text: 'A link would go here.' });",
      '  return NextResponse.json({ ok: true }, { status: 202 });',
      '}',
    ],
  },
}];

// Injection (k31 to k35, INJ-01 to INJ-05): one pair, one app with a
// server and client code. k31a product search interpolates q into SQL;
// k32a the invoice export runs exec with a template; k33a reviews go in
// with innerHTML; k34a a profile's website is an href with no scheme
// check; k35a a discount rule from the request runs through new Function.
// Nothing here is ever run: the fixture is read, not served. Decoys: a
// tagged sql template, a sort column from an allow-list, placeholders
// built for an IN list, exec with a fixed command, clearing innerHTML,
// sanitised HTML, a fixed nav href, a path template, a checked redirect,
// and setTimeout with a function.
const SQL_TAG_STUB = [SERVER_HEADER, '// A tagged template that keeps values apart from the text, as postgres.js and slonik do.', "export const sql = (strings, ...values) => ({ text: strings.reduce((a, s, i) => a + '$' + i + s), values });"].join('\n') + '\n';
const INJ = (check) => ({ check, severity: 'error' });
const INJECTION_APPS = [{
  dir: '',
  files: {
    ...serverFiles('kerckhoffs-fixture-k31'),
    'server/sql.js': SQL_TAG_STUB,
    'server.js': [
      SERVER_HEADER,
      "import { exec, execFile } from 'node:child_process';",
      "import { sql } from './server/sql.js';",
      ...SERVER_IMPORTS,
      "const SORTS = { name: 'name', price: 'price' };",
      { v: '// Discounts: rules come with the request.', c: 'const DISCOUNTS = { tenoff: (total) => total * 0.9, fiveoff: (total) => Math.max(0, total - 5) };', fixes: 'k35a' },
      '',
      "app.get('/api/products/search', async (req, res) => {",
      "  const q = String(req.query.q ?? '');",
      { v: "  const r = await db.query(`select id, name from products where name ilike '%${q}%'`);", c: "  const r = await db.query(\"select id, name from products where name ilike '%' || $1 || '%'\", [q]);", planted: 'k31a', ...INJ('sql-concat'), title: "Product search builds where name ilike '%${q}%' as a string" },
      '  res.json(200, r.rows);',
      '});',
      { line: "app.get('/api/orders/:id', requireUser, async (req, res) => res.json(200, (await db.query(sql`select * from orders where id = ${req.params.id} and user_id = ${req.user.id}`)).rows));", decoy: 'x31-01', title: 'A tagged sql template: values are kept apart' },
      { line: "app.get('/api/products', async (req, res) => res.json(200, (await db.query(`select id, name, price from products order by ${SORTS[req.query.sort] ?? 'name'}`)).rows));", decoy: 'x31-02', title: 'A sort column from an allow-list' },
      { line: "app.post('/api/orders/batch', requireUser, async (req, res) => { const ids = req.body.ids.map(Number); const r = await db.query(`select * from orders where user_id = $1 and id = any(array[${ids.map((_, i) => '$' + (i + 2)).join(', ')}])`, [req.user.id, ...ids]); res.json(200, r.rows); });", decoy: 'x31-03', title: 'Placeholders built for a list of ids' },
      '',
      "app.post('/api/invoices/:id/export', requireUser, async (req, res) => {",
      '  const name = `invoice-${req.params.id}`;',
      { v: '  exec(`zip -j exports/${name}.zip invoices/${name}.pdf`, () => res.json(202, { ok: true }));', c: "  execFile('zip', ['-j', `exports/${name}.zip`, `invoices/${name}.pdf`], () => res.json(202, { ok: true }));", planted: 'k32a', ...INJ('shell-exec'), title: 'The invoice export runs exec(`zip ... ${name}`)' },
      '});',
      { line: "app.get('/api/version', async (req, res) => exec('git rev-parse HEAD', (e, out) => res.json(200, { version: String(out).trim() })));", decoy: 'x32-01', title: 'exec with a fixed command' },
      '',
      "app.post('/api/cart/discount', requireUser, async (req, res) => {",
      { v: "  const rule = new Function('total', `return ${req.body.rule}`);", c: '  const rule = DISCOUNTS[req.body.rule] ?? ((total) => total);', planted: 'k35a', ...INJ('dynamic-eval'), title: 'A discount rule from the request is evaluated with new Function' },
      '  res.json(200, { total: rule(Number(req.body.total)) });',
      '});',
      { line: "setTimeout(() => console.log('warm'), 100);", decoy: 'x35-01', title: 'setTimeout with a function' },
      { line: "app.get('/api/login/done', async (req, res) => { const next = String(req.query.next ?? '/'); res.redirect(URL.canParse(next, 'https://shop.example.test') && new URL(next, 'https://shop.example.test').origin === 'https://shop.example.test' ? next : '/'); });", expected: 'x34-02', check: 'unsafe-url-scheme', severity: 'info', title: 'Check by hand: a redirect whose origin is compared after it was resolved against this site. https:evil.example then counts as a path of the site, and a page that is served over http sends the visitor to evil.example' },
      '',
      "app.listen(3000, '127.0.0.1');",
    ],
    'src/reviews.js': [
      '// Kerckhoffs fixture. Local only, never deployed.',
      'export function renderReviews(list, reviews) {',
      { line: "  list.innerHTML = '';", decoy: 'x33-01', title: 'Clearing a list' },
      '  for (const review of reviews) {',
      { v: '    list.innerHTML += `<li>${review.text}</li>`;', c: "    const li = document.createElement('li'); li.textContent = review.text; list.append(li);", planted: 'k33a', ...INJ('html-sink'), title: 'Product reviews are inserted with innerHTML' },
      '  }',
      '}',
    ],
    'src/Profile.jsx': [
      '// Kerckhoffs fixture. Local only, never deployed.',
      "import DOMPurify from 'dompurify';",
      { v: '// Links are rendered as given.', c: "const safeUrl = (u) => { try { return ['https:', 'http:'].includes(new URL(u).protocol) ? u : undefined; } catch { return undefined; } };", fixes: 'k34a' },
      "const NAV = [{ href: '/', label: 'Home' }, { href: '/shop', label: 'Shop' }];",
      'export function Profile({ profile }) {',
      '  return (',
      '    <section>',
      { line: '      <nav>{NAV.map((item) => <a key={item.href} href={item.href}>{item.label}</a>)}</nav>', decoy: 'x34-01', title: 'Nav links from a fixed list' },
      '      <h1>{profile.name}</h1>',
      { v: '      <a href={profile.website}>Website</a>', c: '      <a href={safeUrl(profile.website)}>Website</a>', planted: 'k34a', ...INJ('unsafe-url-scheme'), title: "A profile's website is an href with no scheme check" },
      { line: '      <a href={`/users/${profile.id}/orders`}>Orders</a>', decoy: 'x34-03', title: 'A path template on this site' },
      { line: '      <div dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(profile.bio) }} />', decoy: 'x33-02', title: 'HTML passed through DOMPurify' },
      '    </section>',
      '  );',
      '}',
    ],
    'src/Card.jsx': [
      '// Kerckhoffs fixture. Local only, never deployed.',
      "import Link from 'next/link';",
      { v: '// Links are rendered as given.', c: "const safeUrl = (u) => { try { return ['https:', 'http:'].includes(new URL(u).protocol) ? u : undefined; } catch { return undefined; } };", fixes: 'k34b' },
      'export function Card({ profile }) {',
      '  return (',
      '    <article>',
      { line: '      <link rel="preload" as="image" href={profile.coverUrl} />', decoy: 'x34-04', title: 'A preload <link>: it fetches, and a browser never runs a javascript: address there' },
      '      <svg viewBox="0 0 64 64">',
      { line: '        <image href={profile.avatarUrl} width="64" height="64" />', decoy: 'x34-05', title: 'An SVG <image>: it loads a picture and is never followed' },
      { line: '        <use href={profile.badgeUrl} />', decoy: 'x34-06', title: 'An SVG <use>: it draws a shape and is never followed' },
      '      </svg>',
      { v: '      <Link href={profile.website}>Website</Link>', c: '      <Link href={safeUrl(profile.website)}>Website</Link>', planted: 'k34b', ...INJ('unsafe-url-scheme'), title: "A profile's website in a Link component, which renders a link, with no scheme check" },
      '    </article>',
      '  );',
      '}',
    ],
  },
}];

// Dependencies (k37 offline half, k48, k49; DEP-02 to DEP-04): one pair.
// Root: the manifest names a package under the owner's own npm scope that
// the lockfile never resolved (k37a; nothing is ever published under that
// name, and the fixture is never installed), and index.html loads Chart.js
// from jsDelivr with no integrity (k49a). admin/: an application with
// dependencies and no lockfile (k48a). Decoys: a workspace dependency, a
// file: dependency, a scoped package the lockfile resolved, a package only
// nested deeper in the lockfile, Stripe.js (versionless, cannot be
// pinned), a same-site script, a Google Fonts stylesheet, and a library
// (it publishes main) with no lockfile.
const LOCK = (name, deps) => JSON.stringify({ name, version: '0.0.0', lockfileVersion: 3, requires: true, packages: { '': { name, version: '0.0.0', dependencies: Object.fromEntries(Object.entries(deps).filter(([k]) => !k.includes('/node_modules/')).map(([k, v]) => [k, `^${v}`])) }, ...Object.fromEntries(Object.entries(deps).map(([k, v]) => [`node_modules/${k}`, { version: v, license: 'MIT' }])) } }, null, 2) + '\n';
const D = (check, severity) => ({ check, severity });
const DEPENDENCY_APPS = [{
  dir: '',
  files: {
    'package.fixture.json': [
      '{',
      '  "name": "kerckhoffs-fixture-k37",',
      '  "version": "0.0.0",',
      '  "private": true,',
      '  "description": "Kerckhoffs fixture. Never installed, never published.",',
      '  "workspaces": ["packages/*"],',
      '  "dependencies": {',
      { line: '    "@supabase/supabase-js": "2.49.4",', decoy: 'x37-03', title: 'A scoped package the lockfile resolved' },
      { line: '    "@kerckhoffs-fixture/ui": "workspace:*",', decoy: 'x37-01', title: 'A workspace dependency: never on the registry' },
      { line: '    "local-utils": "file:./packages/utils",', decoy: 'x37-02', title: 'A file: dependency' },
      { v: '    "@atishaypahadiya/kerckhoffs-fixture-missing-package": "^1.0.0",', c: '    "chart.js": "4.4.1",', planted: 'k37a', ...D('missing-package', 'warning'), title: 'The manifest names a package the lockfile never resolved' },
      { line: '    "debug": "4.4.0"', decoy: 'x37-04', title: 'A package the lockfile has only nested under another' },
      '  }',
      '}',
    ],
    'package-lock.fixture.json': LOCK('kerckhoffs-fixture-k37', { '@supabase/supabase-js': '2.49.4', 'chart.js': '4.4.1', '@supabase/supabase-js/node_modules/debug': '4.4.0' }),
    'packages/utils/package.fixture.json': JSON.stringify({ name: 'local-utils', version: '0.0.0', private: true }, null, 2) + '\n',
    'index.html': [
      '<!doctype html>',
      '<title>Shop</title>',
      { v: '<script src="https://cdn.jsdelivr.net/npm/chart.js@4.4.1/dist/chart.umd.min.js"></script>', c: '<script src="https://cdn.jsdelivr.net/npm/chart.js@4.4.1/dist/chart.umd.min.js" integrity="sha384-KERCKHOFFSFIXTUREPLACEHOLDERNOTAREALHASHxxxxxxxxxxxxxxxxxxxxxxxxxxxx" crossorigin="anonymous"></script>', planted: 'k49a', ...D('sri-missing', 'info'), title: 'A CDN script tag with no integrity' },
      { line: '<script src="https://js.stripe.com/v3/"></script>', decoy: 'x49-01', title: 'Stripe.js: versionless, cannot be pinned' },
      { line: '<script type="module" src="/src/main.js"></script>', decoy: 'x49-02', title: 'A same-site script' },
      { line: '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter">', decoy: 'x49-03', title: 'A Google Fonts stylesheet: generated per browser' },
    ],
  },
}, {
  dir: 'admin',
  files: {
    'package.fixture.json': [
      { line: '{', planted: 'k48a', ...D('lockfile-missing', 'warning'), title: 'An application with a manifest and no lockfile' },
      '  "name": "kerckhoffs-fixture-k48-admin",',
      '  "version": "0.0.0",',
      '  "private": true,',
      { v: '  "description": "Kerckhoffs fixture. Never installed, never published. No lockfile committed.",', c: '  "description": "Kerckhoffs fixture. Never installed, never published. Lockfile committed.",', fixes: 'k48a' },
      '  "dependencies": { "express": "5.1.0" }',
      '}',
    ],
    'package-lock.fixture.json': { vulnerable: null, clean: LOCK('kerckhoffs-fixture-k48-admin', { express: '5.1.0' }) },
  },
}, {
  dir: 'lib',
  files: {
    'package.fixture.json': [
      { line: '{', decoy: 'x48-01', title: 'A library (it publishes main): no lockfile expected' },
      '  "name": "kerckhoffs-fixture-k48-lib",',
      '  "version": "0.0.0",',
      '  "main": "index.js",',
      '  "dependencies": { "ms": "2.1.3" }',
      '}',
    ],
  },
}];

// cors-origin (k38, HDR-08, HDR-09), static and configuration half. Root:
// /api/* reflects any Origin with credentials (k38a); the clean twin
// checks it against an exact list and sends Vary: Origin. api/: the cors
// package with origin: true and credentials (k38b). partner/: an origin
// function that tests endsWith('shop.example') (k38c). edge/: vercel.json
// sends '*' with credentials on /api (k38d). Decoys: an anchored pattern,
// a public feed with cors() defaults, '*' without credentials on public
// assets, and the Origin logged, not echoed.
const C = { check: 'cors-origin', severity: 'error' };
// k35, timers (fixtures/eval-timer): setTimeout and setInterval run a
// string as code, and a function as a function. The first decoy is the
// shape a self-scan of lib/live.js reported as code built from a string:
// an arrow function whose body builds a template.
const EVAL_TIMER_APPS = [{
  dir: '',
  files: {
    ...serverFiles('kerckhoffs-fixture-k35-timers'),
    'server.js': [
      SERVER_HEADER,
      '// Timers handed code as a string run it; timers handed a function call it.',
      '// The first decoy below came from a self-scan of lib/live.js.',
      ...SERVER_IMPORTS,
      "const notify = (email) => console.log('notify', email);",
      "const poll = (id) => console.log('poll', id);",
      '',
      "app.post('/api/reminders', requireUser, async (req, res) => {",
      { v: "  setTimeout(`notify('${req.body.email}')`, Number(req.body.delayMs) || 0);", c: '  setTimeout(() => notify(req.body.email), Number(req.body.delayMs) || 0);', planted: 'k35b', ...INJ('dynamic-eval'), title: 'A reminder scheduled as a template string: the email from the request becomes code' },
      '  res.json(202, { ok: true });',
      '});',
      '',
      "app.post('/api/watch/:id', requireUser, async (req, res) => {",
      { v: "  setInterval('poll(' + req.params.id + ')', 60000);", c: '  setInterval(() => poll(req.params.id), 60000);', planted: 'k35c', ...INJ('dynamic-eval'), title: 'A poller scheduled as a concatenated string: the id in the path becomes code' },
      '  res.json(202, { ok: true });',
      '});',
      '',
      { line: 'const deadline = (req, timeoutMs) => setTimeout(() => req.destroy(new Error(`no complete answer in ${timeoutMs / 1000} s`)), timeoutMs);', decoy: 'x35-02', title: 'An arrow function whose body builds a template (from a self-scan of lib/live.js)' },
      { line: 'const retry = (n, run) => setTimeout(function () { console.log(`retry ${n}`); run(); }, 1000 * n);', decoy: 'x35-03', title: 'A function expression whose body builds a template' },
      { line: 'const ready = (id) => setTimeout(async () => { console.log(`order ${id} ready`); }, 0);', decoy: 'x35-04', title: 'An async arrow with a block body that builds a template' },
      { line: 'const echo = (id) => setInterval((x) => console.log(`echo ${x}`), 1000, id);', decoy: 'x35-05', title: "An arrow taking the timer's extra argument" },
      { line: 'const tick = (id) => setTimeout(id => console.log(`tick ${id}`), 0, id);', decoy: 'x35-06', title: 'An arrow with one bare parameter' },
      '',
      "app.listen(3000, '127.0.0.1');",
    ],
  },
}];

const CORS_APPS = [{
  dir: '',
  files: {
    ...serverFiles('kerckhoffs-fixture-k38'),
    'server.js': [
      SERVER_HEADER,
      ...SERVER_IMPORTS,
      "const ALLOWED_ORIGINS = new Set(['http://127.0.0.1:3000']);",
      "app.use('/api', async (req, res, next) => {",
      "  const origin = req.headers.origin;",
      { line: "  if (origin) console.log('cross-origin request from', origin);", decoy: 'x38-04', title: 'The Origin logged, not echoed' },
      { v: "  res.setHeader('Access-Control-Allow-Origin', origin ?? '*');", c: "  if (ALLOWED_ORIGINS.has(origin)) { res.setHeader('Access-Control-Allow-Origin', origin); res.setHeader('Vary', 'Origin'); }", planted: 'k38a', ...C, title: '/api/* reflects any Origin with Access-Control-Allow-Credentials: true' },
      "  res.setHeader('Access-Control-Allow-Credentials', 'true');",
      '  await next();',
      '});',
      "app.get('/api/account', requireUser, async (req, res) => res.json(200, { id: req.user.id }));",
      "app.listen(3000, '127.0.0.1');",
    ],
  },
}, {
  dir: 'api',
  files: {
    'package.fixture.json': serverManifest('kerckhoffs-fixture-k38-api', { express: '5.1.0', cors: '2.8.5' }),
    'server.js': [
      SERVER_HEADER,
      "import express from 'express';",
      "import cors from 'cors';",
      'const app = express();',
      "app.disable('x-powered-by');",
      { v: 'app.use(cors({ origin: true, credentials: true }));', c: "app.use(cors({ origin: ['http://127.0.0.1:3000'], credentials: true }));", planted: 'k38b', ...C, title: 'cors() reflects every origin, with credentials' },
      { line: "app.use('/partners', cors({ origin: /^https:\\/\\/([a-z0-9-]+\\.)?shop\\.example$/, credentials: true }));", decoy: 'x38-01', title: 'A pattern anchored at both ends' },
      "app.listen(3001, '127.0.0.1');",
    ],
  },
}, {
  dir: 'partner',
  files: {
    'package.fixture.json': serverManifest('kerckhoffs-fixture-k38-partner', { express: '5.1.0', cors: '2.8.5' }),
    'server.js': [
      SERVER_HEADER,
      "import express from 'express';",
      "import cors from 'cors';",
      'const app = express();',
      "app.disable('x-powered-by');",
      "const PARTNERS = ['https://shop.example', 'https://admin.shop.example'];",
      { v: "app.use(cors({ origin: (origin, cb) => cb(null, !origin || origin.endsWith('shop.example')), credentials: true }));", c: 'app.use(cors({ origin: (origin, cb) => cb(null, !origin || PARTNERS.includes(origin)), credentials: true }));', planted: 'k38c', ...C, title: "An origin function that accepts anything ending in shop.example" },
      { line: "app.use('/feed', cors());", decoy: 'x38-02', title: 'A public feed with cors() defaults: * and no credentials' },
      "app.listen(3002, '127.0.0.1');",
    ],
  },
}, {
  dir: 'edge',
  files: {
    'package.fixture.json': manifest('kerckhoffs-fixture-k38-edge', { vite: '^7.0.0' }),
    'vercel.json': [
      '{',
      '  "headers": [',
      '    {',
      '      "source": "/api/(.*)",',
      '      "headers": [',
      { v: '        { "key": "Access-Control-Allow-Origin", "value": "*" },', c: '        { "key": "Access-Control-Allow-Origin", "value": "http://127.0.0.1:3000" },', planted: 'k38d', ...C, title: "vercel.json sends '*' with credentials on /api" },
      '        { "key": "Access-Control-Allow-Credentials", "value": "true" }',
      '      ]',
      '    },',
      '    {',
      '      "source": "/assets/(.*)",',
      { line: '      "headers": [{ "key": "Access-Control-Allow-Origin", "value": "*" }]', decoy: 'x38-03', title: "'*' without credentials on public assets" },
      '    }',
      '  ]',
      '}',
    ],
  },
}];

// Errors and logs (k39, k40, k47; ERR-01 to ERR-03): one pair. Root: the
// error middleware returns err.stack for malformed JSON (k39a), an order
// lookup returns the SQL error's message (k39b), and the request logger
// writes the Authorization header (k47a). web/: the start script sets
// NODE_ENV=development (k40a) and Vite writes production source maps
// (k40b). Decoys: validation issues returned for bad input, a fixed 404,
// the user id logged, a header only tested, errorhandler() mounted for
// development only, a dev script running vite, and a Dockerfile that sets
// production.
const E = (check) => ({ check, severity: 'warning' });
const ERROR_APPS = [{
  dir: '',
  files: {
    ...serverFiles('kerckhoffs-fixture-k39'),
    'server.js': [
      SERVER_HEADER,
      "import { randomUUID } from 'node:crypto';",
      "import errorhandler from 'errorhandler';",
      ...SERVER_IMPORTS,
      { v: '// Logs as they come.', c: "const mask = (v) => (v ? '[present]' : '-');", fixes: 'k47a' },
      'app.use(async (req, res, next) => {',
      { v: '  console.log(req.method, req.url, req.headers.authorization);', c: '  console.log(req.method, req.url, mask(req.headers.authorization));', planted: 'k47a', ...E('secret-in-log'), title: 'A request logger that writes the Authorization header' },
      { line: "  console.log('auth', req.headers.authorization ? 'bearer' : 'none');", decoy: 'x47-02', title: 'The header only tested' },
      '  await next();',
      '});',
      { line: "if (process.env.NODE_ENV === 'development') app.use(errorhandler());", decoy: 'x40-03', title: 'errorhandler() for development only' },
      '',
      "app.get('/api/orders/:id', requireUser, async (req, res) => {",
      "  try { const r = await db.query('select * from orders where id = $1 and user_id = $2', [req.params.id, req.user.id]); if (!r.rows.length) return res.json(404, { error: 'Not found' }); res.json(200, r.rows[0]); }",
      { v: '  catch (e) { res.json(500, { error: e.message }); }', c: "  catch (e) { const ref = randomUUID(); console.error(ref, e); res.json(500, { error: 'Something went wrong', ref }); }", planted: 'k39b', ...E('error-detail'), title: 'An unknown order returns the SQL error text' },
      '});',
      "app.post('/api/orders', requireUser, async (req, res) => {",
      { line: "  try { await db.query('insert into orders (user_id, total) values ($1, $2)', [req.user.id, Number(req.body.total)]); console.log('order by', req.user.id); res.json(201, {}); }", decoy: 'x47-01', title: 'The user id logged' },
      { line: "  catch (e) { res.json(400, { error: 'Invalid input', issues: e.issues }); }", decoy: 'x39-01', title: 'Validation issues returned for bad input' },
      '});',
      '',
      'app.use((err, req, res, next) => {',
      { v: "  res.json(400, { error: 'Malformed JSON', stack: err.stack });", c: "  const ref = randomUUID(); console.error(ref, err); res.json(err.status === 400 ? 400 : 500, { error: err.status === 400 ? 'Malformed JSON' : 'Something went wrong', ref });", planted: 'k39a', ...E('error-detail'), title: 'Malformed JSON returns err.stack' },
      '});',
      "app.listen(3000, '127.0.0.1');",
    ],
  },
}, {
  dir: 'web',
  files: {
    'package.fixture.json': [
      '{',
      '  "name": "kerckhoffs-fixture-k40-web",',
      '  "version": "0.0.0",',
      '  "private": true,',
      '  "description": "Kerckhoffs fixture. Never installed, never published.",',
      '  "scripts": {',
      { line: '    "dev": "vite",', decoy: 'x40-01', title: 'A dev script running the Vite dev server' },
      { v: '    "start": "NODE_ENV=development node server.js",', c: '    "start": "NODE_ENV=production node server.js",', planted: 'k40a', ...E('debug-mode'), title: 'The start script sets NODE_ENV=development' },
      '    "build": "vite build"',
      '  },',
      '  "devDependencies": { "vite": "^7.0.0" }',
      '}',
    ],
    'vite.config.js': [
      '// Kerckhoffs fixture. Local only, never deployed.',
      'export default {',
      { v: '  build: { sourcemap: true },', c: '  build: { sourcemap: false },', planted: 'k40b', ...E('debug-mode'), title: 'Production source maps written and served' },
      '};',
    ],
    'Dockerfile': [
      'FROM node:22-slim',
      'WORKDIR /app',
      'COPY . .',
      { line: 'ENV NODE_ENV=production', decoy: 'x40-02', title: 'A Dockerfile that sets production' },
      'CMD ["node", "server.js"]',
    ],
  },
}, {
  // The App Router form: a route handler that answers with the caught
  // error's message, and a server action that returns the error itself
  // (an action's return value goes to the browser).
  dir: 'next-shop',
  files: {
    ...nextFiles('kerckhoffs-fixture-k39-next', { zod: '3.25.76' }),
    'app/api/orders/[id]/route.ts': [
      NEXT_HEADER,
      "import { randomUUID } from 'node:crypto';",
      ...NEXT_IMPORTS,
      'export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {',
      '  const session = await auth();',
      "  if (!session) return NextResponse.json({ error: 'sign in' }, { status: 401 });",
      '  try {',
      "    const { rows } = await db.query('select id, status from orders where id = $1 and user_id = $2', [(await params).id, session.user.id]);",
      '    return NextResponse.json(rows[0] ?? null);',
      '  } catch (err) {',
      { v: '    return NextResponse.json({ error: (err as Error).message }, { status: 500 });', c: "    const ref = randomUUID(); console.error(ref, err); return NextResponse.json({ error: 'Something went wrong', ref }, { status: 500 });", planted: 'k39Na', ...R('error-detail', 'warning'), title: "App Router: GET /api/orders/:id answers a failed query with the database error's message" },
      '  }',
      '}',
    ],
    'app/account/actions.ts': [
      ...ACTION_IMPORTS,
      "import { z } from 'zod';",
      '',
      'const Address = z.object({ line1: z.string().min(1).max(120), city: z.string().min(1).max(80) });',
      '',
      'export async function saveAddress(previous: unknown, formData: FormData) {',
      '  const session = await auth();',
      "  if (!session) return { error: 'Sign in first.' };",
      '  try {',
      '    const address = Address.parse(Object.fromEntries(formData));',
      "    await db.query('insert into addresses (user_id, line1, city) values ($1, $2, $3)', [session.user.id, address.line1, address.city]);",
      '    return { ok: true };',
      '  } catch (e) {',
      { line: '    if (e instanceof z.ZodError) return { errors: e.issues };', decoy: 'x39N-01', title: "App Router: a server action returning a schema's validation issues, which are for the client" },
      { v: '    return { error: String(e) };', c: "    console.error(e); return { error: 'Could not save the address; try again.' };", planted: 'k39Nb', ...R('error-detail', 'warning'), title: 'App Router: the server action saveAddress returns the caught error, as text, to the browser' },
      '  }',
      '}',
    ],
    'app/api/health/route.ts': [
      NEXT_HEADER,
      "import { NextResponse } from 'next/server';",
      "import { db } from '@/lib/db';",
      '',
      'export async function GET() {',
      '  try {',
      "    await db.query('select 1');",
      '    return NextResponse.json({ ok: true });',
      '  } catch (err) {',
      { line: "    console.error('health check failed', err); return NextResponse.json({ ok: false }, { status: 503 });", decoy: 'x39N-02', title: 'App Router: the error logged on the server, a bare status sent' },
      '  }',
      '}',
    ],
  },
}];

// live-key-in-tests (k44, SEC-08). The planted row holds a placeholder;
// the live-shaped key is written only into the copy under dist/ and removed
// after the test (LIVE_KEY_PLACEHOLDER; docs/decisions.md D7, CATALOGUE.md). The
// clean twin has a documented test key there. Decoys that must stay quiet:
// a documented Stripe test key in a test, a publishable test key in an
// example, and a plain placeholder in the docs.
const LIVE_KEY_APPS = [{
  dir: '',
  files: {
    'package.fixture.json': serverManifest('kerckhoffs-fixture-k44'),
    'tests/payments.test.js': [
      '// Kerckhoffs fixture. Local only, never run.',
      `const MARK = '${MARK}';`,
      { line: `const stripeKey = 'sk_test_${MARK}';`, decoy: 'x44-01', title: "A documented Stripe test key (sk_test_) in a test" },
      { v: `const webhookKey = '${LIVE_KEY_PLACEHOLDER}';`, c: `const webhookKey = 'sk_test_${MARK}_2';`, planted: 'k44a', severity: 'warning', title: 'A Stripe secret key in the live format in a test' },
      "export const config = { stripeKey, webhookKey, mark: MARK };",
    ],
    'examples/checkout.js': [
      '// Kerckhoffs fixture. Local only, never run.',
      { line: `export const publishable = 'pk_test_${MARK}';`, decoy: 'x44-02', title: 'A publishable test key in an example' },
    ],
    'docs/setup.md': [
      '# Setup',
      '',
      { line: 'Set STRIPE_SECRET_KEY to your own key, for example sk_test_... from the dashboard.', decoy: 'x44-03', title: 'A placeholder in the docs' },
    ],
  },
}];

// known-vuln-dependency (k36, DEP-01). Advisories come from files the
// owner's tooling wrote, named in kerckhoffs.config.json (docs/decisions.md D2):
// npm audit --json beside the root lockfile, osv-scanner --format json for
// legacy/yarn.lock. Both files are the same in both twins and older than
// the lockfiles: the clean twin has upgraded, and each advisory is judged by
// its own range against what the lockfile pins now. The advisory facts are
// GitHub Advisory Database records as OSV serves them (CC-BY 4.0), trimmed.
const LODASH_CMD = { id: 'GHSA-35jh-r3h4-6jhm', aliases: ['CVE-2021-23337'], summary: 'Command Injection in lodash', modified: '2026-10-17T02:55:38.085813876Z', affected: [{ package: { name: 'lodash', ecosystem: 'npm', purl: 'pkg:npm/lodash' }, ranges: [{ type: 'SEMVER', events: [{ introduced: '0' }, { fixed: '4.17.21' }] }] }], database_specific: { severity: 'HIGH' } };
const LODASH_PROTO = { id: 'GHSA-p6mc-m468-83gw', aliases: ['CVE-2020-8203'], summary: 'Prototype Pollution in lodash', modified: '2025-08-12T21:56:17.174859Z', affected: [{ package: { name: 'lodash', ecosystem: 'npm', purl: 'pkg:npm/lodash' }, ranges: [{ type: 'SEMVER', events: [{ introduced: '3.7.0' }, { fixed: '4.17.19' }] }] }], database_specific: { severity: 'HIGH' } };
const NPM_AUDIT = {
  auditReportVersion: 2,
  vulnerabilities: {
    lodash: { name: 'lodash', severity: 'high', isDirect: true, via: [{ name: 'lodash', dependency: 'lodash', title: 'Command Injection in lodash', url: 'https://github.com/advisories/GHSA-35jh-r3h4-6jhm', severity: 'high', cwe: ['CWE-77', 'CWE-94'], range: '<4.17.21' }], effects: [], range: '<=4.17.20', nodes: ['node_modules/lodash'], fixAvailable: true },
    minimist: { name: 'minimist', severity: 'critical', isDirect: true, via: [{ name: 'minimist', dependency: 'minimist', title: 'Prototype Pollution in minimist', url: 'https://github.com/advisories/GHSA-xvch-5gv4-984h', severity: 'critical', cwe: ['CWE-1321'], range: '>=1.0.0 <1.2.6' }], effects: [], range: '1.0.0 - 1.2.5', nodes: ['node_modules/minimist'], fixAvailable: true },
  },
  metadata: { vulnerabilities: { info: 0, low: 0, moderate: 0, high: 1, critical: 1, total: 2 }, dependencies: { prod: 4, dev: 0, optional: 0, peer: 0, peerOptional: 0, total: 3 } },
};
const OSV_SCANNER = { results: [{ source: { path: '/home/owner/shop/legacy/yarn.lock', type: 'lockfile' }, packages: [{ package: { name: 'lodash', version: '4.17.15', ecosystem: 'npm' }, vulnerabilities: [LODASH_CMD, LODASH_PROTO], groups: [{ ids: ['GHSA-35jh-r3h4-6jhm'] }, { ids: ['GHSA-p6mc-m468-83gw'] }] }] }] };
const KNOWN_VULN_APPS = [{
  dir: '',
  files: {
    'kerckhoffs.config.json': JSON.stringify({ advisories: ['audit.json', 'legacy/osv-scanner.json'] }, null, 2) + '\n',
    'package.fixture.json': JSON.stringify({ name: 'kerckhoffs-fixture-k36', version: '0.0.0', private: true, description: 'Kerckhoffs fixture. Never installed, never published.', dependencies: { lodash: '^4.17.20', 'lodash-es': '^4.17.21', minimist: '^1.2.8' } }, null, 2) + '\n',
    'package-lock.fixture.json': [
      '{',
      '  "name": "kerckhoffs-fixture-k36",',
      '  "version": "0.0.0",',
      '  "lockfileVersion": 3,',
      '  "requires": true,',
      '  "packages": {',
      '    "": { "name": "kerckhoffs-fixture-k36", "version": "0.0.0", "dependencies": { "lodash": "^4.17.20", "lodash-es": "^4.17.21", "minimist": "^1.2.8" } },',
      { v: '    "node_modules/lodash": { "version": "4.17.20", "license": "MIT" },', c: '    "node_modules/lodash": { "version": "4.17.21", "license": "MIT" },', planted: 'k36a', title: 'lodash 4.17.20, which GHSA-35jh-r3h4-6jhm (fixed in 4.17.21) covers, per the npm audit file' },
      { line: '    "node_modules/lodash-es": { "version": "4.17.21", "license": "MIT" },', decoy: 'x36-01', title: 'lodash-es, a package the audit file does not name, beside one it does' },
      { line: '    "node_modules/minimist": { "version": "1.2.8", "license": "MIT" }', decoy: 'x36-02', title: 'minimist, upgraded past the range the audit file names: the file is older than the lockfile' },
      '  }',
      '}',
    ],
    'audit.json': JSON.stringify(NPM_AUDIT, null, 2) + '\n',
    'legacy/package.fixture.json': JSON.stringify({ name: 'kerckhoffs-fixture-k36-legacy', version: '0.0.0', private: true, description: 'Kerckhoffs fixture. Never installed, never published.', dependencies: { lodash: '^4.17.15' } }, null, 2) + '\n',
    'legacy/yarn.lock': [
      '# THIS IS AN AUTOGENERATED FILE. DO NOT EDIT THIS FILE DIRECTLY.',
      '# yarn lockfile v1',
      '',
      '',
      { v: 'lodash@^4.17.15:', c: 'lodash@^4.17.21:', planted: 'k36b', title: 'lodash 4.17.15, which two advisories cover, per the osv-scanner file' },
      { v: '  version "4.17.15"', c: '  version "4.17.21"', fixes: 'k36b' },
    ],
    'legacy/osv-scanner.json': JSON.stringify(OSV_SCANNER, null, 2) + '\n',
  },
}];

// dependency-advisory (k70, DEP-01): Kerckhoffs's own advisory table
// (data/advisories.json), with no advisory file. Each planted line is caught
// by every finding for its package, one per table row its version falls in:
// 15 for next 14.2.24, 12 for axios 1.11.0 and 1 for jsonwebtoken 8.5.1 at
// the table of c4e7ecb. The clean twin pins versions no row covers.
const ADVISORY_PINS = { vulnerable: ['14.2.24', '1.11.0', '8.5.1'], clean: ['16.4.1', '1.20.0', '9.0.2'] };
const advisoryDeps = (twin) => { const [next, axios, jwt] = ADVISORY_PINS[twin]; return { next: `^${next}`, axios: `^${axios}`, jsonwebtoken: `^${jwt}`, lodash: '^4.17.21', 'react-server-dom-webpack': '^19.2.9' }; };
const advisoryManifest = (twin) => JSON.stringify({ name: 'kerckhoffs-fixture-k70', version: '0.0.0', private: true, description: 'Kerckhoffs fixture. Never installed, never published.', dependencies: advisoryDeps(twin) }, null, 2) + '\n';
const advisoryRoot = (twin) => `    "": { "name": "kerckhoffs-fixture-k70", "version": "0.0.0", "dependencies": { ${Object.entries(advisoryDeps(twin)).map(([n, r]) => `"${n}": "${r}"`).join(', ')} } },`;
const ADVISORY_APPS = [{
  dir: '',
  files: {
    'package.fixture.json': { vulnerable: advisoryManifest('vulnerable'), clean: advisoryManifest('clean') },
    'package-lock.fixture.json': [
      '{',
      '  "name": "kerckhoffs-fixture-k70",',
      '  "version": "0.0.0",',
      '  "lockfileVersion": 3,',
      '  "requires": true,',
      '  "packages": {',
      { v: advisoryRoot('vulnerable'), c: advisoryRoot('clean'), fixes: 'k70a' },
      { v: '    "node_modules/axios": { "version": "1.11.0", "license": "MIT" },', c: '    "node_modules/axios": { "version": "1.20.0", "license": "MIT" },', planted: 'k70b', severity: 'warning', title: 'axios 1.11.0, which 12 high advisories in the table cover' },
      { v: '    "node_modules/jsonwebtoken": { "version": "8.5.1", "license": "MIT" },', c: '    "node_modules/jsonwebtoken": { "version": "9.0.2", "license": "MIT" },', planted: 'k70c', title: 'jsonwebtoken 8.5.1, below 9.0.0 (CVE-2022-23539), published before the table\'s window and in it by the installed version' },
      { line: '    "node_modules/lodash": { "version": "4.17.21", "license": "MIT" },', decoy: 'x70-01', title: 'lodash, a package the table does not hold' },
      { v: '    "node_modules/next": { "version": "14.2.24", "license": "MIT" },', c: '    "node_modules/next": { "version": "16.4.1", "license": "MIT" },', planted: 'k70a', title: 'next 14.2.24, which 15 advisories in the table cover, CVE-2025-29927 among them (fixed in 14.2.25)' },
      { line: '    "node_modules/react-server-dom-webpack": { "version": "19.2.9", "license": "MIT" }', decoy: 'x70-02', title: 'react-server-dom-webpack 19.2.9, a table package past every range the table gives for it' },
      '  }',
      '}',
    ],
  },
}];

// The local-deployment halves (docs/decisions.md D1): one shop that runs, with
// no dependencies, on 127.0.0.1 only (scripts/live-check.sh starts each twin,
// scans it with --live and stops it). Rows are endpoints: a live finding
// catches a defect when its check matches and it names the endpoint.
// The vulnerable twin and the clean twin differ only where marked V/C.
const LIVE_ROUTER = [
  SERVER_HEADER,
  "import { createServer } from 'node:http';",
  '',
  '// A router in the shape Express uses: app.METHOD(path, ...handlers), app.use.',
  '// A body that is not JSON leaves req.body {} and the error in req.bodyError.',
  'export function createApp() {',
  '  const stack = [];',
  '  const add = (method) => (path, ...fns) => { stack.push({ method, path, fns }); };',
  "  const app = { get: add('GET'), post: add('POST'), put: add('PUT'), patch: add('PATCH'), delete: add('DELETE') };",
  "  app.use = (...args) => { const path = typeof args[0] === 'string' ? args.shift() : '/'; stack.push({ method: null, path, fns: args }); };",
  '  app.listen = (port, host) => {',
  "    if (host !== '127.0.0.1') { console.error('fixture: binds 127.0.0.1 only'); process.exit(1); }",
  '    const server = createServer(async (req, res) => {',
  "      const url = new URL(req.url, 'http://127.0.0.1');",
  '      req.path = url.pathname; req.query = Object.fromEntries(url.searchParams); req.params = {};',
  "      let raw = ''; for await (const chunk of req) raw += chunk;",
  '      try { req.body = raw ? JSON.parse(raw) : {}; } catch (e) { req.body = {}; req.bodyError = e; }',
  "      res.json = (status, value) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(value)); };",
  '      const layers = stack.filter((l) => matches(l, req));',
  '      const fns = layers.flatMap((l) => l.fns);',
  '      let i = 0;',
  "      const next = async () => { const fn = fns[i++]; if (fn) await fn(req, res, next); else if (!res.writableEnded) res.json(404, { error: 'not found' }); };",
  "      try { await next(); } catch { if (!res.writableEnded) res.json(500, { error: 'internal' }); }",
  '    });',
  "    server.listen(port, host, () => console.log(`listening ${server.address().port}`));",
  '    return server;',
  '  };',
  '  return app;',
  '}',
  '',
  'function matches(layer, req) {',
  '  if (layer.method && layer.method !== req.method) return false;',
  "  if (!layer.method) return layer.path === '/' || req.path === layer.path || req.path.startsWith(`${layer.path}/`);",
  "  const want = layer.path.split('/');",
  "  const got = req.path.split('/');",
  '  if (want.length !== got.length) return false;',
  '  const params = {};',
  "  for (let k = 0; k < want.length; k++) { if (want[k].startsWith(':')) params[want[k].slice(1)] = decodeURIComponent(got[k]); else if (want[k] !== got[k]) return false; }",
  '  Object.assign(req.params, params);',
  '  return true;',
  '}',
].join('\n') + '\n';

// The shop's server, one twin. Fixture users and passwords are plainly not
// secrets; scripts/live-check.js puts them in the environment variables the
// brief names.
function liveShopServer(v) {
  const V = (vuln, clean) => (v ? vuln : clean);
  return [
    SERVER_HEADER,
    "import { readFile } from 'node:fs/promises';",
    "import { join, dirname, extname } from 'node:path';",
    "import { fileURLToPath } from 'node:url';",
    "import { randomBytes } from 'node:crypto';",
    "import { createApp } from './server/router.js';",
    '',
    'const HERE = dirname(fileURLToPath(import.meta.url));',
    'const app = createApp();',
    "const USERS = [{ id: 'u-alice', email: 'alice@example.test', password: 'fixture-password-a' }, { id: 'u-bob', email: 'bob@example.test', password: 'fixture-password-b' }];",
    "const SERVICE_KEY = randomBytes(16).toString('hex');",
    "const SPACES = { garden: { name: 'Garden' } };",
    "const PRODUCTS = { mug: { id: 'mug', name: 'Mug', priceCents: 1200 }, tee: { id: 'tee', name: 'Tee', priceCents: 2400 } };",
    "const ORDERS = [{ id: 'o-alice-1', userId: 'u-alice', productId: 'mug', quantity: 1, totalCents: 1200, status: 'paid' }, { id: 'o-bob-1', userId: 'u-bob', productId: 'tee', quantity: 2, totalCents: 4800, status: 'paid' }];",
    'const SESSIONS = new Map();',
    "const userOf = (req) => SESSIONS.get((req.headers.cookie ?? '').match(/(?:^|; )session=([^;]+)/)?.[1]) ?? null;",
    "const requireUser = async (req, res, next) => { req.user = userOf(req); if (!req.user) return res.json(401, { error: 'sign in' }); await next(); };",
    '// Attempts per key; over max, 429.',
    'const limiter = (keyOf, max) => { const seen = new Map(); return async (req, res, next) => { const k = keyOf(req); const n = (seen.get(k) ?? 0) + 1; seen.set(k, n); if (n > max) return res.json(429, { error: \'too many attempts\' }); await next(); }; };',
    "const resetLimiter = limiter(" + V("(req) => req.headers['x-forwarded-for'] ?? req.socket.remoteAddress", '(req) => req.socket.remoteAddress') + ", 5);",
    ...(v ? [] : ["const loginLimiter = limiter((req) => req.socket.remoteAddress, 10);"]),
    '// Attempts per account: each after the third waits 25 ms more than the',
    '// last, up to a second, and none is ever refused.',
    "const slowDown = () => { const seen = new Map(); return async (req, res, next) => { const k = String(req.body.email ?? ''); const n = (seen.get(k) ?? 0) + 1; seen.set(k, n); await new Promise((done) => setTimeout(done, Math.min(Math.max(0, n - 3) * 25, 1000))); await next(); }; };",
    '// Counts attempts per address in RateLimit-Limit, -Remaining and -Reset,',
    '// and refuses only after 1000 in an hour.',
    "const countedLimiter = () => { const seen = new Map(); return async (req, res, next) => { const k = req.socket.remoteAddress; const n = (seen.get(k) ?? 0) + 1; seen.set(k, n); res.setHeader('RateLimit-Limit', '1000'); res.setHeader('RateLimit-Remaining', String(Math.max(0, 1000 - n))); res.setHeader('RateLimit-Reset', '3600'); if (n > 1000) return res.json(429, { error: 'too many attempts' }); await next(); }; };",
    '// Counts attempts per address in the single RateLimit field, and',
    '// refuses only after 1000 in an hour.',
    "const codeLimiter = () => { const seen = new Map(); return async (req, res, next) => { const k = " + V("req.headers['x-forwarded-for'] ?? req.socket.remoteAddress", 'req.socket.remoteAddress') + "; const n = (seen.get(k) ?? 0) + 1; seen.set(k, n); res.setHeader('RateLimit', `\"sign-in-code\";r=${Math.max(0, 1000 - n)};t=3600`); res.setHeader('RateLimit-Policy', '\"sign-in-code\";q=1000;w=3600'); if (n > 1000) return res.json(429, { error: 'too many attempts' }); await next(); }; };",
    '// Attempts per address: each after the third waits 20 ms more than the',
    '// last, up to 200 ms, and none is ever refused.',
    "const cappedDelay = () => { const seen = new Map(); return async (req, res, next) => { const k = req.socket.remoteAddress; const n = (seen.get(k) ?? 0) + 1; seen.set(k, n); await new Promise((done) => setTimeout(done, Math.min(Math.max(0, n - 3) * 20, 200))); await next(); }; };",
    '',
    '// Headers on every response.',
    'app.use(async (req, res, next) => {',
    ...(v ? ["  res.setHeader('X-Powered-By', 'Express');"] : [
      "  res.setHeader('Content-Security-Policy', \"default-src 'self'; script-src 'self' 'nonce-kerckhoffsfixture' 'strict-dynamic'; frame-ancestors 'none'\");",
      "  res.setHeader('X-Content-Type-Options', 'nosniff');",
      "  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');",
    ]),
    '  await next();',
    '});',
    '',
    '// CORS.',
    'app.use(async (req, res, next) => {',
    "  const origin = req.headers.origin;",
    V("  if (origin) { res.setHeader('Access-Control-Allow-Origin', origin); res.setHeader('Access-Control-Allow-Credentials', 'true'); }",
      "  if (origin === `http://${req.headers.host}`) { res.setHeader('Access-Control-Allow-Origin', origin); res.setHeader('Access-Control-Allow-Credentials', 'true'); }"),
    "  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }",
    '  await next();',
    '});',
    ...(v ? [] : [
      '',
      '// Cross-site writes are refused: Origin must be this site.',
      'app.use(async (req, res, next) => {',
      "  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) && req.headers.origin && req.headers.origin !== `http://${req.headers.host}`) return res.json(403, { error: 'cross-site request' });",
      '  await next();',
      '});',
    ]),
    '',
    '// Static files.',
    'app.use(async (req, res, next) => {',
    "  if (req.method !== 'GET') return next();",
    V("  const file = join(HERE, req.path === '/' ? 'public/index.html' : req.path);",
      "  if (req.path.split('/').some((p) => p.startsWith('.'))) return next();\n  const file = join(HERE, 'public', req.path === '/' ? 'index.html' : req.path);"),
    "  let body;",
    '  try { body = await readFile(file); } catch { return next(); }',
    "  res.writeHead(200, { 'content-type': extname(file) === '.html' ? 'text/html; charset=utf-8' : 'text/plain' });",
    '  res.end(body);',
    '});',
    '',
    "app.get('/admin', async (req, res) => {",
    V("  res.setHeader('Content-Security-Policy', \"default-src 'self'; script-src 'self' 'unsafe-inline'\");", '  // The policy is the one every response gets.'),
    "  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });",
    "  res.end('<!doctype html><title>Admin</title><p>Sign in to manage the shop.</p>\\n');",
    '});',
    '',
    "app.get('/api/health', async (req, res) => res.json(200, { ok: true }));",
    '',
    "app.post('/api/login', " + V('', 'loginLimiter, ') + "async (req, res) => {",
    "  const user = USERS.find((u) => u.email === req.body.email && u.password === req.body.password);",
    "  if (!user) return res.json(401, { error: 'wrong email or password' });",
    "  const token = randomBytes(16).toString('hex');",
    '  SESSIONS.set(token, user);',
    V("  res.setHeader('Set-Cookie', `session=${token}; Path=/`);", "  res.setHeader('Set-Cookie', `session=${token}; Path=/; HttpOnly; Secure; SameSite=Lax`);"),
    '  res.json(200, { ok: true });',
    '});',
    '',
    "app.post('/api/password/forgot', resetLimiter, async (req, res) => res.json(200, { sent: true }));",
    '',
    "app.post('/api/otp/verify', slowDown(), async (req, res) => res.json(401, { error: 'wrong code' }));",
    '',
    "app.post('/api/magic-link', countedLimiter(), async (req, res) => res.json(200, { sent: true }));",
    '',
    "app.post('/api/sign-in/code', codeLimiter(), async (req, res) => res.json(200, { sent: true }));",
    '',
    "app.post('/api/token', cappedDelay(), async (req, res) => res.json(401, { error: 'wrong email or password' }));",
    '',
    "app.get('/api/me', requireUser, async (req, res) => res.json(200, { id: req.user.id, email: req.user.email }));",
    '',
    "app.get('/api/orders', requireUser, async (req, res) => res.json(200, ORDERS.filter((o) => o.userId === req.user.id)));",
    '',
    "app.get('/api/orders/:id', requireUser, async (req, res) => {",
    V('  const order = ORDERS.find((o) => o.id === req.params.id);', '  const order = ORDERS.find((o) => o.id === req.params.id && o.userId === req.user.id);'),
    "  if (!order) return res.json(404, { error: 'no such order' });",
    '  res.json(200, order);',
    '});',
    '',
    "app.post('/api/orders', requireUser, async (req, res) => {",
    V("  if (req.bodyError) return res.json(400, { error: req.bodyError.stack });", "  if (req.bodyError) return res.json(400, { error: 'the body is not JSON' });"),
    '  const product = PRODUCTS[req.body.productId];',
    "  if (!product) return res.json(400, { error: 'no such product' });",
    ...(v ? [
      '  const order = { totalCents: product.priceCents * req.body.quantity, status: \'pending\', ...req.body, id: `o-${randomBytes(4).toString(\'hex\')}`, userId: req.user.id };',
    ] : [
      '  const quantity = req.body.quantity;',
      "  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 100) return res.json(400, { error: 'quantity must be 1 to 100' });",
      "  const order = { id: `o-${randomBytes(4).toString('hex')}`, userId: req.user.id, productId: product.id, quantity, totalCents: product.priceCents * quantity, status: 'pending' };",
    ]),
    '  ORDERS.push(order);',
    '  res.json(201, order);',
    '});',
    '',
    "app.patch('/api/orders/:id', requireUser, async (req, res) => {",
    '  const order = ORDERS.find((o) => o.id === req.params.id && o.userId === req.user.id);',
    "  if (order && typeof req.body.note === 'string') order.note = req.body.note.slice(0, 200);",
    '  res.json(200, { updated: order ? 1 : 0 });',
    '});',
    '',
    "app.delete('/api/addresses/:id', requireUser, async (req, res) => res.json(200, { deleted: 0 }));",
    '',
    "app.get('/api/products/:id', async (req, res) => {",
    '  const product = PRODUCTS[req.params.id];',
    "  if (!product) return res.json(404, { error: 'no such product' });",
    '  res.json(200, product);',
    '});',
    '',
    "app.delete('/api/products/:id', " + V('', 'requireUser, ') + 'async (req, res) => {',
    '  const deleted = PRODUCTS[req.params.id] ? 1 : 0;',
    '  delete PRODUCTS[req.params.id];',
    '  res.json(200, { deleted });',
    '});',
    '',
    '// Told nothing but 404, a stranger does not learn that the route is there.',
    "const onlyOurServices = async (req, res, next) => (req.headers['x-service-key'] === SERVICE_KEY ? next() : res.json(404, { error: 'not found' }));",
    "app.delete('/api/service/users/:id', onlyOurServices, async (req, res) => res.json(200, { deleted: 0 }));",
    '',
    "const spaceOf = async (req, res, next) => (SPACES[req.params.space] ? next() : res.json(404, { error: 'no such space' }));",
    "app.delete('/api/spaces/:space/items/:id', spaceOf, requireUser, async (req, res) => res.json(200, { deleted: 0 }));",
    'let copies = 0;',
    "app.post('/api/products/:id/copies', " + V('', 'requireUser, ') + "async (req, res) => res.json(201, { id: ++copies, at: new Date().toISOString(), createdBy: req.user?.id ?? null }));",
    "app.post('/api/products/:id/restock', async (req, res) => res.json(200, { ok: true, queued: userOf(req) !== null }));",
    '// Open to everyone, and meant to be.',
    "app.post('/api/spaces/:space/join', async (req, res) => res.json(200, { joined: false }));",
    "app.delete('/api/coupons/:id', async (req, res) => res.json(200, { ok: false, error: 'sign in first' }));",
    '',
    "app.post('/api/preview', requireUser, async (req, res) => {",
    '  let url;',
    "  try { url = new URL(String(req.body.url)); } catch { return res.json(400, { error: 'not a URL' }); }",
    ...(v ? [] : ["  if (url.protocol !== 'https:' || url.host !== 'images.shop.example') return res.json(400, { error: 'only images.shop.example' });"]),
    V('  const page = await fetch(url);', "  const page = await fetch(url, { redirect: 'error' });"),
    "  const title = (await page.text()).match(/<title>([^<]*)/)?.[1] ?? '';",
    '  res.json(200, { title });',
    '});',
    '',
    "app.listen(Number(process.env.PORT ?? 0), '127.0.0.1');",
  ].join('\n') + '\n';
}

const LIVE_BRIEF = JSON.stringify({
  brief: 1,
  live: {
    signIn: { method: 'POST', path: '/api/login', body: { email: '{username}', password: '{password}' } },
    accounts: { a: { username: 'KERCKHOFFS_LIVE_A_EMAIL', password: 'KERCKHOFFS_LIVE_A_PASSWORD' }, b: { username: 'KERCKHOFFS_LIVE_B_EMAIL', password: 'KERCKHOFFS_LIVE_B_PASSWORD' } },
    examples: { 'POST /api/orders': { body: { productId: 'mug', quantity: 1 } } },
  },
}, null, 2) + '\n';

// [id, check, method, route, title]
const LIVE_DEFECTS = [
  ['k06La', 'object-ownership', 'GET', '/api/orders/:id', "Test account a reads account b's order by its id"],
  ['k07La', 'unauthenticated-write', 'DELETE', '/api/products/:id', 'A delete with no credentials runs, and answers as it does for a signed-in person'],
  ['k07Lb', 'unauthenticated-write', 'POST', '/api/products/:id/copies', 'A stranger may add a copy, and is given a new id each time, as a signed-in person is'],
  ['k14a', 'served-dotfiles', 'GET', '/.env', 'The static handler serves the app directory, so /.env returns the file'],
  ['k15La', 'mass-assignment', 'POST', '/api/orders', 'status and role sent by the client are stored on the new order'],
  ['k16La', 'client-derived-value', 'POST', '/api/orders', 'totalCents sent by the client is the order total'],
  ['k17La', 'input-bounds', 'POST', '/api/orders', 'quantity -5 is accepted'],
  ['k18La', 'ssrf', 'POST', '/api/preview', 'The preview fetches any URL it is given, and follows redirects'],
  ['k19La', 'csrf', 'DELETE', '/api/addresses/:id', 'A cross-site delete with the session cookie reaches the handler'],
  ['k19Lb', 'csrf', 'PATCH', '/api/orders/:id', 'A cross-site update with the session cookie reaches the handler'],
  ['k20La', 'csp-missing', 'GET', '/', 'The home page has no Content-Security-Policy'],
  ['k21La', 'csp-unsafe', 'GET', '/admin', "The admin page's policy allows 'unsafe-inline' scripts"],
  ['k22La', 'frame-ancestors', 'GET', '/admin', "The admin page's policy has no frame-ancestors"],
  ['k24La', 'nosniff', 'GET', '/', 'No X-Content-Type-Options: nosniff'],
  ['k25La', 'referrer-policy', 'GET', '/', 'No Referrer-Policy on HTML'],
  ['k26La', 'stack-headers', 'GET', '/', 'X-Powered-By: Express on every response'],
  ['k27La', 'cookie-flags', 'POST', '/api/login', 'The session cookie is set without HttpOnly or SameSite'],
  ['k28La', 'auth-rate-limit', 'POST', '/api/login', 'Sign-in answers every attempt; nothing limits guessing'],
  ['k30La', 'limiter-spoofable-key', 'POST', '/api/password/forgot', 'The reset limiter keys on X-Forwarded-For'],
  ['k30Lb', 'limiter-spoofable-key', 'POST', '/api/sign-in/code', 'The sign-in code limiter, shown only in the single RateLimit field, keys on X-Forwarded-For: a spoofed address gets a fresh count'],
  ['k38La', 'cors-origin', 'GET', '/api/me', 'Any Origin is reflected with credentials allowed'],
  ['k39La', 'error-detail', 'POST', '/api/orders', 'A malformed body is answered with the stack trace'],
];
const LIVE_DECOYS = [
  ['xL-01', 'GET', '/api/products/:id', 'A public product read by id: not signed in, never replayed across accounts'],
  ['xL-02', 'DELETE', '/api/addresses/:id', 'An authenticated delete: 401 with no credentials (unauthenticated-write must stay quiet)'],
  ['xL-03', 'GET', '/.git/config', 'No repository to serve'],
  ['xL-04', 'GET', '/api/health', 'A JSON health check'],
  ['xL-05', 'POST', '/api/magic-link', 'A sign-in link limited per address, shown only by RateLimit-Remaining falling: limited, judged by count before any timing'],
];
// Info rows, the same in both twins: [id, check, method, route, title].
const LIVE_EXPECTED = [
  ['k28Lb', 'auth-rate-limit', 'POST', '/api/otp/verify', 'One-time codes are slowed per account (25 ms more an attempt) but never refused: limited by a delay, info, which a single client feels and parallel ones do not'],
  ['k28Lc', 'auth-rate-limit', 'POST', '/api/token', 'Tokens are slowed per address, capped at 200 ms, and never refused: against the probe\'s first attempt less a control GET /api/health, every round is slowed, so limited by a delay, not a mix'],
];

// Each row's severity: its rule's strength (MUST error, SHOULD warning).
const LIVE_SEVERITY = { 'csp-missing': 'warning', 'csp-unsafe': 'warning', 'frame-ancestors': 'warning', nosniff: 'warning', 'referrer-policy': 'warning', 'stack-headers': 'warning', 'error-detail': 'warning' };

function buildLiveShop() {
  const twin = (v) => ({
    'package.fixture.json': serverManifest('kerckhoffs-fixture-live-shop'),
    'server/router.js': LIVE_ROUTER,
    'server.js': liveShopServer(v),
    'public/index.html': '<!doctype html>\n<!-- Kerckhoffs fixture. Local only, never deployed. -->\n<title>Shop</title>\n<p>Mugs and tees.</p>\n',
    '.env': `# Kerckhoffs fixture. Local only, never deployed.\nSESSION_SECRET=${MARK}\n`,
    'kerckhoffs.brief.json': LIVE_BRIEF,
  });
  return {
    files: { vulnerable: twin(true), clean: twin(false) },
    defects: LIVE_DEFECTS.map(([id, check, method, route, title]) => ({ id, check, title, severity: LIVE_SEVERITY[check] ?? 'error', where: { endpoint: { method, route } } })).sort((x, y) => x.id.localeCompare(y.id)),
    decoys: LIVE_DECOYS.map(([id, method, route, title]) => ({ id, title, where: { endpoint: { method, route } } })),
    expected: LIVE_EXPECTED.map(([id, check, method, route, title]) => ({ id, check, title, severity: 'info', where: { endpoint: { method, route } } })),
  };
}

// auth-config and auth-implicit-flow (k62, ATH-01, ATH-02): two Supabase
// projects' config.toml, and the client code that signs users in. The shop
// project's redirect list has a wildcard host, refresh tokens do not
// rotate, an email change needs only the new address, and three settings
// are the CLI's defaults (info). The admin project's site URL is http://.
const AUTH_CONFIG_HEADER = '# Kerckhoffs fixture. Local only, never deployed.';
const AUTH_CONFIG_APPS = [{
  dir: '',
  files: {
    'supabase/config.toml': [
      AUTH_CONFIG_HEADER,
      'project_id = "kerckhoffs-fixture-k62"',
      '',
      '[api]',
      'enabled = true',
      'schemas = ["public", "graphql_public"]',
      '',
      '[auth]',
      'enabled = true',
      { line: 'site_url = "http://localhost:3000"', decoy: 'x62-01', title: 'An http:// site URL on localhost' },
      { v: 'additional_redirect_urls = ["https://localhost:3000", "https://*.preview.example.test/**"]', c: 'additional_redirect_urls = ["https://localhost:3000", "https://shop.example.test/auth/callback"]', planted: 'k62a', severity: 'warning', title: 'A redirect URL with a wildcard host: any matching host receives the tokens' },
      { v: 'jwt_expiry = 86400', c: 'jwt_expiry = 3600', planted: 'k62b', severity: 'info', title: 'Access tokens valid for a day' },
      { v: 'enable_refresh_token_rotation = false', c: 'enable_refresh_token_rotation = true', planted: 'k62c', severity: 'warning', title: 'Refresh token rotation off: a refresh token never expires' },
      'refresh_token_reuse_interval = 10',
      'enable_signup = true',
      '',
      '[auth.email]',
      'enable_signup = true',
      { v: 'double_confirm_changes = false', c: 'double_confirm_changes = true', planted: 'k62d', severity: 'warning', title: 'An email change confirmed by the new address only' },
      { v: 'enable_confirmations = false', c: 'enable_confirmations = true', planted: 'k62e', severity: 'info', title: 'Email sign-ups on with confirmations off (the CLI default)' },
      { v: 'secure_password_change = false', c: 'secure_password_change = true', planted: 'k62f', severity: 'info', title: 'A password change without reauthentication (the CLI default)' },
      { line: 'otp_expiry = 3600', decoy: 'x62-02', title: 'Emailed codes valid for an hour, the default' },
    ],
    'admin/supabase/config.toml': [
      AUTH_CONFIG_HEADER,
      'project_id = "kerckhoffs-fixture-k62-admin"',
      '',
      '[auth]',
      { v: 'site_url = "http://admin.example.test"', c: 'site_url = "https://admin.example.test"', planted: 'k62g', severity: 'warning', title: 'An http:// site URL outside localhost' },
      { line: 'additional_redirect_urls = ["shopadmin://auth-callback", "http://127.0.0.1:3000/**"]', decoy: 'x62-03', title: "An app's own scheme, and a globstar path on loopback" },
      'enable_refresh_token_rotation = true',
      '',
      '[auth.email]',
      { line: 'enable_signup = false', decoy: 'x62-04', title: 'Email sign-ups off, so confirmations (unset) do not matter' },
    ],
    'src/lib/supabase.js': [
      SERVER_HEADER.replace('never installed', 'never installed or served'),
      "import { createClient } from '@supabase/supabase-js';",
      '',
      'export const supabase = createClient(import.meta.env.VITE_SUPABASE_URL, import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY, {',
      { v: "  auth: { flowType: 'implicit', persistSession: true },", c: "  auth: { flowType: 'pkce', persistSession: true },", planted: 'k62h', check: 'auth-implicit-flow', severity: 'warning', title: "A Supabase client created with flowType 'implicit': tokens come back in the URL fragment" },
      '});',
    ],
    'src/lib/admin.js': [
      SERVER_HEADER,
      "import { createBrowserClient } from '@supabase/ssr';",
      '',
      { line: "export const admin = createBrowserClient(import.meta.env.VITE_SUPABASE_URL, import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY, { auth: { flowType: 'pkce' } });", decoy: 'x62-05', title: 'A client with the PKCE flow' },
    ],
    'src/lib/oauth-popup.js': [
      SERVER_HEADER,
      '// A popup helper of the app\'s own; no Supabase client here.',
      { line: "export const popupOptions = { flowType: 'implicit', width: 480 };", decoy: 'x62-06', title: "flowType 'implicit' in a file that does not use Supabase" },
    ],
    'tests/auth.test.js': [
      SERVER_HEADER,
      "import { createClient } from '@supabase/supabase-js';",
      { line: "export const testClient = createClient('http://127.0.0.1:54321', 'test', { auth: { flowType: 'implicit' } });", decoy: 'x62-07', title: 'An implicit-flow client in a test' },
    ],
  },
}];

// postgrest-filter (k63, INJ-01): supabase-js filters built from request
// values, which PostgREST reads as syntax. The clean twin uses the specific
// filter methods.
const POSTGREST_FILTER_APPS = [{
  dir: '',
  deps: { '@supabase/supabase-js': '2.49.4', express: '4.21.2' },
  name: 'kerckhoffs-fixture-k63',
  files: {
    'server/search.js': [
      SERVER_HEADER,
      "import { createClient } from '@supabase/supabase-js';",
      '',
      'const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SECRET_KEY);',
      "const STATUSES = { paid: 'paid', shipped: 'shipped' };",
      '',
      'export async function searchProducts(req, res) {',
      '  const q = String(req.query.q ?? \'\');',
      { v: "  const { data } = await supabase.from('products').select('id, name').or(`name.ilike.%${q}%,description.ilike.%${q}%`);", c: "  const { data } = await supabase.from('products').select('id, name').ilike('name', `%${q}%`);", planted: 'k63a', check: 'postgrest-filter', title: '.or() given a filter string built from the search query' },
      '  res.json(data);',
      '}',
      '',
      'export async function byTag(req, res) {',
      { v: "  const { data } = await supabase.from('products').select('id').filter('tags', 'cs', '{' + req.query.tag + '}');", c: "  const { data } = await supabase.from('products').select('id').contains('tags', [String(req.query.tag)]);", planted: 'k63b', check: 'postgrest-filter', title: '.filter() given a value joined from the request with +' },
      '  res.json(data);',
      '}',
      '',
      'export async function findOrders(req, res) {',
      { v: "  const { data } = await supabase.from('orders').select('id, status').match(req.body);", c: "  const { data } = await supabase.from('orders').select('id, status').eq('id', Number(req.body.id)).eq('user_id', req.user.id);", planted: 'k63c', check: 'postgrest-filter', title: ".match() given the request's whole body: the caller picks the columns" },
      '  res.json(data);',
      '}',
      '',
      'export async function openOrders(req, res) {',
      { line: "  const { data } = await supabase.from('orders').select('id').or('status.eq.paid,status.eq.shipped');", decoy: 'x63-01', title: '.or() with a literal filter string' },
      { line: "  const recent = await supabase.from('orders').select('id').or(`status.eq.${STATUSES[req.query.s]}`);", decoy: 'x63-02', title: '.or() whose only hole is a lookup in an allow-list' },
      { line: "  const named = await supabase.from('orders').select('id').not('shipped_at', 'is', null);", decoy: 'x63-03', title: '.not() with literals' },
      { line: '  const ids = [1, 2, 3].filter((n) => n > Number(req.query.min));', decoy: 'x63-04', title: "An array's filter, not a query's" },
      { line: "  const found = await supabase.from('products').select('id').textSearch('name', String(req.query.q));", decoy: 'x63-05', title: '.textSearch() takes a value, not filter syntax' },
      '  res.json({ data, recent, named, ids, found });',
      '}',
    ],
  },
}];

// view-bypasses-rls and relation-unprotectable (k64, AUZ-05): views and
// relations in public that row-level security does not guard.
const VIEWS_APPS = [{
  dir: '',
  files: {
    'supabase/config.toml': SUPABASE_CONFIG('kerckhoffs-fixture-k64'),
    'supabase/migrations/20260101000000_shop.sql': [
      SQL_HEADER,
      'create table public.orders (',
      '  id bigint generated always as identity primary key,',
      '  user_id uuid not null references auth.users (id),',
      '  total_cents integer not null',
      ');',
      'alter table public.orders enable row level security;',
      'create policy "orders: owner reads" on public.orders for select to authenticated using ((select auth.uid()) = user_id);',
      '',
      'create table public.products (',
      '  id bigint generated always as identity primary key,',
      '  name text not null',
      ');',
      '',
      'create schema if not exists private;',
      'create table private.payouts (',
      '  id bigint generated always as identity primary key,',
      '  amount_cents integer not null',
      ');',
      '',
      { v: 'create view public.order_totals as select user_id, sum(total_cents) as total_cents from public.orders group by user_id;', c: 'create view public.order_totals with (security_invoker = true) as select user_id, sum(total_cents) as total_cents from public.orders group by user_id;', planted: 'k64a', check: 'view-bypasses-rls', title: 'A view over an owner-scoped table, without security_invoker: every user\'s totals', probe: { service: 'postgrest', path: 'public.order_totals', method: 'select', as: 'stranger', seed: [{ table: 'public.orders', row: { user_id: 'alice', total_cents: 100 } }], match: { user_id: 'alice' } } },
      { v: 'create view public.member_emails as select id, email from auth.users;', c: 'create view public.member_emails with (security_invoker = true) as select id, email from auth.users;', planted: 'k64b', check: 'view-bypasses-rls', title: 'A view over auth.users: every user\'s email', probe: { service: 'postgrest', path: 'public.member_emails', method: 'select', as: 'stranger', match: { id: 'alice' } } },
      { v: 'create view public.payout_feed as select p.id, p.amount_cents from private.payouts p;', c: 'create view public.payout_feed with (security_invoker = on) as select p.id, p.amount_cents from private.payouts p;', planted: 'k64c', check: 'view-bypasses-rls', title: 'A view in public over a table in a schema the API does not expose', probe: { service: 'postgrest', path: 'public.payout_feed', method: 'select', as: 'anonymous', seed: [{ table: 'private.payouts', row: { amount_cents: 500 } }], match: {} } },
      'create view public.my_orders with (security_invoker = true) as select id, user_id from public.orders;',
      'create view private.order_rows as select id, user_id from public.orders;',
      { v: 'create view public.order_feed as select id from private.order_rows;', c: 'create view public.order_feed with (security_invoker = true) as select id from private.order_rows;', planted: 'k64e', check: 'view-bypasses-rls', title: 'A view over a view without security_invoker in a schema the API does not expose: both read with their owner\'s rights', probe: { service: 'postgrest', path: 'public.order_feed', method: 'select', as: 'stranger', seed: [{ table: 'public.orders', row: { user_id: 'alice', total_cents: 100 } }], match: {} } },
      { v: 'create materialized view public.order_stats as select count(*) as n from public.orders;', c: 'create materialized view private.order_stats as select count(*) as n from public.orders;', planted: 'k64d', check: 'relation-unprotectable', severity: 'warning', title: 'A materialized view in public, granted to the API roles', probe: { service: 'postgrest', path: 'public.order_stats', method: 'select', as: 'anonymous', match: {} } },
      '',
      { line: 'create view public.catalogue as select id, name from public.products;', decoy: 'x64-01', title: 'A view over a table the API roles can already read in full (row-level security off: rls-disabled reports the table)' },
      { line: 'create view public.legacy_totals as select user_id from public.orders;', decoy: 'x64-02', title: 'A view later altered to security_invoker = true', probe: { service: 'postgrest', path: 'public.legacy_totals', method: 'select', as: 'stranger', seed: [{ table: 'public.orders', row: { user_id: 'alice', total_cents: 100 } }], match: { user_id: 'alice' }, expect: 'deny' } },
      'alter view public.legacy_totals set (security_invoker = true);',
      { line: 'create view public.staff_totals as select user_id from public.orders;', decoy: 'x64-03', title: 'A view with every grant to the API roles revoked', probe: { service: 'postgrest', path: 'public.staff_totals', method: 'select', as: 'stranger', seed: [{ table: 'public.orders', row: { user_id: 'alice', total_cents: 100 } }], match: {}, expect: 'deny' } },
      'revoke all on public.staff_totals from anon, authenticated;',
      { line: 'create view private.audit as select id from public.orders;', decoy: 'x64-04', title: 'A view in a schema the API does not expose', probe: { service: 'postgrest', path: 'private.audit', method: 'select', as: 'stranger', seed: [{ table: 'public.orders', row: { user_id: 'alice', total_cents: 100 } }], match: {}, expect: 'deny' } },
      { line: "create view public.notes as select 'from public.orders' as text;", decoy: 'x64-05', title: 'from in a string, not a relation' },
      { line: 'create view public.order_ids as select id from public.my_orders;', decoy: 'x64-06', title: 'A view without security_invoker over one with it: the inner view checks the orders as the caller', probe: { service: 'postgrest', path: 'public.order_ids', method: 'select', as: 'stranger', seed: [{ table: 'public.orders', row: { user_id: 'alice', total_cents: 100 } }], match: {}, expect: 'deny' } },
    ],
  },
}];

// supabase/seed.sql, which the Supabase CLI runs after the migrations: alice
// (scripts/pg-probe.js already adds her, hence on conflict) and rows she
// owns, so the live database tests find something to read and write.
const ALICE_ID = `'${USERS.alice}'`;
const SEED = (...rows) => [SQL_HEADER, `insert into auth.users (id, email) values (${ALICE_ID}, 'alice@example.com') on conflict do nothing;`, ...rows].join('\n') + '\n';
const ORDERS_TABLE = [
  'create table public.orders (',
  '  id bigint generated always as identity primary key,',
  '  user_id uuid not null references auth.users (id),',
  '  total_cents integer not null',
  ');',
  'alter table public.orders enable row level security;',
  'create policy "orders: owner reads" on public.orders for select to authenticated using ((select auth.uid()) = user_id);',
];
const ALICE_ORDER = `insert into public.orders (user_id, total_cents) values (${ALICE_ID}, 100);`;

// function-definer-exposed and function-search-path (k65, AUZ-11).
const FUNCTIONS_APPS = [{
  dir: '',
  files: {
    'supabase/config.toml': SUPABASE_CONFIG('kerckhoffs-fixture-k65'),
    'supabase/seed.sql': SEED(ALICE_ORDER),
    'supabase/migrations/20260101000000_shop.sql': [
      SQL_HEADER,
      'create table public.orders (',
      '  id bigint generated always as identity primary key,',
      '  user_id uuid not null references auth.users (id),',
      '  total_cents integer not null',
      ');',
      'alter table public.orders enable row level security;',
      'create schema if not exists private;',
      '',
      { v: 'create function public.all_orders() returns setof public.orders language sql security definer set search_path = \'\' as $$ select * from public.orders $$;', c: 'create function public.all_orders() returns setof public.orders language sql security invoker set search_path = \'\' as $$ select * from public.orders $$;', planted: 'k65a', check: 'function-definer-exposed', title: 'A security definer function that reads orders and never asks who is calling', probe: { service: 'postgrest', path: 'public.all_orders', method: 'rpc', as: 'stranger', seed: [{ table: 'public.orders', row: { user_id: 'alice', total_cents: 100 } }] } },
      { v: "create function public.close_store() returns void language plpgsql security definer set search_path = '' as $$ begin if auth.uid() is not null then raise exception 'not allowed'; end if; delete from public.orders; end $$;", c: "create function public.close_store() returns void language plpgsql security definer set search_path = '' as $$ begin if auth.uid() is null then raise exception 'not allowed'; end if; delete from public.orders where user_id = auth.uid(); end $$;", planted: 'k65b', check: 'function-definer-exposed', title: 'An inverted check: signed-in callers refused, anonymous ones let in', probe: { service: 'postgrest', path: 'public.close_store', method: 'rpc', as: 'anonymous', seed: [{ table: 'public.orders', row: { user_id: 'alice', total_cents: 100 } }], then: { table: 'public.orders', match: { user_id: 'alice' }, present: false } } },
      { v: 'create function public.order_count() returns bigint language sql security definer as $$ select count(*) from public.orders where user_id = auth.uid() $$;', c: "create function public.order_count() returns bigint language sql security definer set search_path = '' as $$ select count(*) from public.orders where user_id = auth.uid() $$;", planted: 'k65c', check: 'function-search-path', severity: 'warning', title: 'A security definer function with no set search_path', probe: { service: 'catalog', path: 'public.order_count', method: 'definer-search-path' } },
      { line: 'create function public.purge_orders() returns void language sql security definer set search_path = \'\' as $$ delete from public.orders $$;', planted: 'k65d', check: 'function-definer-exposed', title: 'Execute revoked from public only: Supabase\'s grants to anon and authenticated remain', probe: { service: 'postgrest', path: 'public.purge_orders', method: 'rpc', as: 'anonymous', seed: [{ table: 'public.orders', row: { user_id: 'alice', total_cents: 100 } }], then: { table: 'public.orders', match: { user_id: 'alice' }, present: false } } },
      { v: 'revoke execute on function public.purge_orders() from public;', c: 'revoke execute on function public.purge_orders() from public, anon, authenticated;', fixes: 'k65d' },
      '',
      { line: "create function public.my_orders() returns setof public.orders language sql security definer set search_path = '' as $$ select * from public.orders where user_id = (select auth.uid()) $$;", decoy: 'x65-01', title: 'A definer function that scopes its rows to the caller', probe: { service: 'postgrest', path: 'public.my_orders', method: 'rpc', as: 'stranger', seed: [{ table: 'public.orders', row: { user_id: 'alice', total_cents: 100 } }], expect: 'deny' } },
      { line: "create function public.now_utc() returns timestamptz language sql security definer set search_path = '' as $$ select now() $$;", decoy: 'x65-02', title: 'A definer function that touches no table' },
      { line: "create function public.order_total(o public.orders) returns integer language sql security invoker as $$ select o.total_cents $$;", decoy: 'x65-03', title: 'A security invoker function' },
      { line: "create function private.stamp() returns trigger language plpgsql security definer set search_path = '' as $$ begin new.total_cents := abs(new.total_cents); return new; end $$;", decoy: 'x65-04', title: 'A trigger function in a schema the API does not expose' },
    ],
  },
}];

// privilege-column-writable (k66, INP-03, AUZ-06): owner policies that let a
// user set the columns that grant power on their own row. The brief adds
// discount_percent to the protected list.
const PRIVILEGE_COLUMN_APPS = [{
  dir: '',
  files: {
    'kerckhoffs.brief.json': [
      '{',
      '  "brief": 1,',
      '  "supabase": { "protectedColumns": ["role", "credits", "plan", "discount_percent"] },',
      '  "tables": {',
      '    "public.profiles": { "access": "owner", "owner": "id" },',
      '    "public.accounts": { "access": "owner", "owner": "user_id" },',
      '    "public.coupons": { "access": "owner", "owner": "user_id" },',
      '    "public.teams": { "access": "owner", "owner": "owner_id" },',
      '    "public.memberships": { "access": "owner", "owner": "user_id" }',
      '  }',
      '}',
    ],
    'supabase/config.toml': SUPABASE_CONFIG('kerckhoffs-fixture-k66'),
    'supabase/seed.sql': SEED(
      `insert into public.profiles (id, display_name, role) values (${ALICE_ID}, 'Alice', 'member');`,
      `insert into public.accounts (user_id, nickname, credits) values (${ALICE_ID}, 'main', 0);`,
      `insert into public.coupons (user_id, discount_percent) values (${ALICE_ID}, 0);`,
      `insert into public.teams (owner_id, plan) values (${ALICE_ID}, 'free');`,
      `insert into public.preferences (user_id, theme, is_admin) values (${ALICE_ID}, 'light', false);`,
      `insert into public.memberships (user_id, label, plan) values (${ALICE_ID}, 'main', 'free');`,
    ),
    'supabase/migrations/20260101000000_users.sql': [
      SQL_HEADER,
      'create schema if not exists private;',
      'create table public.profiles (',
      '  id uuid primary key references auth.users (id),',
      '  display_name text,',
      "  role text not null default 'member'",
      ');',
      'alter table public.profiles enable row level security;',
      'create policy "profiles: owner reads" on public.profiles for select to authenticated using ((select auth.uid()) = id);',
      'create function private.touch_profile() returns trigger language plpgsql set search_path = \'\' as $$ begin return new; end $$;',
      'create trigger profiles_touch before update on public.profiles for each row execute function private.touch_profile();',
      { line: 'create policy "profiles: owner updates" on public.profiles for update to authenticated using ((select auth.uid()) = id);', planted: 'k66a', title: 'An owner update policy, and update on every column: a user sets their own role', probe: { service: 'postgrest', path: 'public.profiles', method: 'update', as: 'owner', seed: { id: 'alice', role: 'member' }, match: { id: 'alice' }, data: { role: 'admin' }, then: { table: 'public.profiles', match: { id: 'alice', role: 'admin' } } } },
      { v: '-- profiles: column grants to come', c: 'revoke update on table public.profiles from authenticated; grant update (display_name) on table public.profiles to authenticated;', fixes: 'k66a' },
      '',
      'create table public.accounts (',
      '  id bigint generated always as identity primary key,',
      '  user_id uuid not null references auth.users (id),',
      '  nickname text,',
      '  credits integer not null default 0',
      ');',
      'alter table public.accounts enable row level security;',
      { v: 'create policy "accounts: owner inserts" on public.accounts for insert to authenticated with check ((select auth.uid()) = user_id);', c: 'create policy "accounts: owner inserts" on public.accounts for insert to authenticated with check ((select auth.uid()) = user_id and credits = 0);', planted: 'k66b', title: 'An owner insert policy: a user opens an account with any credits', probe: { service: 'postgrest', path: 'public.accounts', method: 'insert', as: 'owner', data: { user_id: 'alice', credits: 1000 } } },
      '',
      'create table public.coupons (',
      '  id bigint generated always as identity primary key,',
      '  user_id uuid not null references auth.users (id),',
      '  discount_percent integer not null default 0',
      ');',
      'alter table public.coupons enable row level security;',
      'create policy "coupons: owner reads" on public.coupons for select to authenticated using ((select auth.uid()) = user_id);',
      { v: 'create policy "coupons: owner updates" on public.coupons for update to authenticated using ((select auth.uid()) = user_id);', c: '-- coupons: users read theirs; only the server changes them', planted: 'k66c', title: 'A column the brief protects (discount_percent), writable through an owner update policy', probe: { service: 'postgrest', path: 'public.coupons', method: 'update', as: 'owner', seed: { user_id: 'alice', discount_percent: 0 }, match: { user_id: 'alice' }, data: { discount_percent: 100 }, then: { table: 'public.coupons', match: { user_id: 'alice', discount_percent: 100 } } } },
      '',
      'create table public.teams (',
      '  id bigint generated always as identity primary key,',
      '  owner_id uuid not null references auth.users (id),',
      "  plan text not null default 'free'",
      ');',
      'alter table public.teams enable row level security;',
      'create policy "teams: owner reads" on public.teams for select to authenticated using ((select auth.uid()) = owner_id);',
      { line: 'create policy "teams: owner updates" on public.teams for update to authenticated using ((select auth.uid()) = owner_id);', expected: 'k66-info', severity: 'info', title: 'A before update trigger may reset plan, which Kerckhoffs does not read: info, can\'t verify', probe: { service: 'postgrest', path: 'public.teams', method: 'update', as: 'owner', seed: { owner_id: 'alice', plan: 'free' }, match: { owner_id: 'alice' }, data: { plan: 'pro' }, then: { table: 'public.teams', match: { owner_id: 'alice', plan: 'pro' } }, expect: 'deny' } },
      'create function private.keep_plan() returns trigger language plpgsql security definer set search_path = \'\' as $$ begin new.plan := old.plan; return new; end $$;',
      'create trigger teams_keep_plan before update of plan on public.teams for each row execute function private.keep_plan();',
      '',
      'create table public.preferences (',
      '  id bigint generated always as identity primary key,',
      '  user_id uuid not null references auth.users (id),',
      "  theme text not null default 'light',",
      '  is_admin boolean not null default false',
      ');',
      'alter table public.preferences enable row level security;',
      'create policy "preferences: owner reads" on public.preferences for select to authenticated using ((select auth.uid()) = user_id);',
      { line: 'create policy "preferences: owner updates" on public.preferences for update to authenticated using ((select auth.uid()) = user_id);', decoy: 'x66-02', title: 'is_admin is on the default list, which the brief\'s list replaces', probe: { service: 'postgrest', path: 'public.preferences', method: 'update', as: 'owner', seed: { user_id: 'alice', is_admin: false }, match: { user_id: 'alice' }, data: { is_admin: true }, then: { table: 'public.preferences', match: { user_id: 'alice', is_admin: true } }, expect: 'allow' } },
      '',
      'create table public.memberships (',
      '  id bigint generated always as identity primary key,',
      '  user_id uuid not null references auth.users (id),',
      '  label text,',
      "  plan text not null default 'free'",
      ');',
      'alter table public.memberships enable row level security;',
      { line: 'create policy "memberships: owner updates" on public.memberships for update to authenticated using ((select auth.uid()) = user_id);', planted: 'k66d', severity: 'warning', title: 'An owner update policy and no select policy: a filtered update touches nothing, one with no filter sets plan', probe: { service: 'postgrest', path: 'public.memberships', method: 'update', as: 'owner', seed: { user_id: 'alice', plan: 'free' }, match: {}, data: { plan: 'pro' }, then: { table: 'public.memberships', match: { user_id: 'alice', plan: 'pro' } } } },
      { v: '-- memberships: column grants to come', c: 'revoke update on table public.memberships from authenticated; grant update (label) on table public.memberships to authenticated;', fixes: 'k66d' },
    ],
  },
}];

// The live database pairs (k67 to k69): scored by the live database tests
// against Postgres with the migrations, supabase/seed.sql and
// live/after-migrations.sql applied, not by scripts/fixture-test.js.

// live-db-dashboard (k67): the migrations are the same in both twins and
// revoke what they should; the planted twin's live/after-migrations.sql,
// standing for a change made in the dashboard, grants it back. Only the
// database shows it.
const LIVE_DB_DASHBOARD_APPS = [{
  dir: '',
  files: {
    'supabase/config.toml': SUPABASE_CONFIG('kerckhoffs-fixture-k67'),
    'supabase/seed.sql': SEED(ALICE_ORDER, `insert into public.profiles (id, display_name, role) values (${ALICE_ID}, 'Alice', 'member');`),
    'supabase/migrations/20260101000000_shop.sql': [
      SQL_HEADER,
      ...ORDERS_TABLE,
      '',
      { line: "create function public.export_orders() returns setof public.orders language sql security definer set search_path = '' as $$ select * from public.orders $$;", planted: 'k67a', check: 'function-definer-exposed', title: 'Execute revoked in the migrations and granted back to authenticated in the dashboard: every order, past row-level security' },
      'revoke execute on function public.export_orders() from public, anon, authenticated;',
      '',
      'create table public.profiles (',
      '  id uuid primary key references auth.users (id),',
      '  display_name text,',
      "  role text not null default 'member'",
      ');',
      'alter table public.profiles enable row level security;',
      'create policy "profiles: owner reads" on public.profiles for select to authenticated using ((select auth.uid()) = id);',
      { line: 'create policy "profiles: owner updates" on public.profiles for update to authenticated using ((select auth.uid()) = id);', planted: 'k67b', check: 'privilege-column-writable', title: 'Update granted by column in the migrations, and on role in the dashboard: a user sets their own role' },
      'revoke update on table public.profiles from authenticated;',
      'grant update (display_name) on table public.profiles to authenticated;',
      '',
      'create table public.visits (',
      '  id bigint generated always as identity primary key,',
      '  at timestamptz default now()',
      ');',
      'alter table public.visits enable row level security;',
      { line: "create function public.log_visit() returns void language sql security definer set search_path = '' as $$ insert into public.visits default values $$;", expected: 'k67-visits', check: 'function-definer-exposed', severity: 'error', title: 'A definer function authenticated may call, writing visits: reported statically on both twins, and never called live, since its insert draws a sequence' },
      'revoke execute on function public.log_visit() from public, anon;',
      'grant execute on function public.log_visit() to authenticated;',
    ],
    'live/after-migrations.sql': [
      '-- Kerckhoffs fixture. Local only, never deployed. Applied after the migrations and seed, standing for changes made in the dashboard.',
      { v: 'grant execute on function public.export_orders() to authenticated;', c: '-- export_orders: as the migrations left it', fixes: 'k67a' },
      { v: 'grant update (role) on table public.profiles to authenticated;', c: '-- profiles: as the migrations left it', fixes: 'k67b' },
    ],
  },
}];

// live-db-hostile (k68): a function and a column whose names would end the
// rollback early if pasted into SQL.
const HOSTILE_FN = `public."x'); commit; --"()`;
const HOSTILE_COL = '"role"";commit;--"';
const LIVE_DB_HOSTILE_APPS = [{
  dir: '',
  files: {
    'kerckhoffs.brief.json': [
      '{',
      '  "brief": 1,',
      `  "supabase": { "protectedColumns": [${JSON.stringify('role";commit;--')}] },`,
      '  "tables": {',
      '    "public.orders": { "access": "owner", "owner": "user_id" },',
      '    "public.notes": { "access": "owner", "owner": "user_id" }',
      '  }',
      '}',
    ],
    'supabase/config.toml': SUPABASE_CONFIG('kerckhoffs-fixture-k68'),
    'supabase/seed.sql': SEED(ALICE_ORDER, `insert into public.notes (user_id, body, ${HOSTILE_COL}) values (${ALICE_ID}, 'first note', 'member');`),
    'supabase/migrations/20260101000000_notes.sql': [
      SQL_HEADER,
      ...ORDERS_TABLE,
      '',
      { line: `create function ${HOSTILE_FN} returns setof public.orders language sql security definer set search_path = '' as $$ select * from public.orders $$;`, planted: 'k68a', check: 'function-definer-exposed', title: 'A definer function named with a quote, a semicolon and commit, reading orders, callable by Supabase\'s default grants' },
      { v: '-- execute: Supabase\'s default grants', c: `revoke execute on function ${HOSTILE_FN} from public, anon, authenticated;`, fixes: 'k68a' },
      '',
      'create table public.notes (',
      '  id bigint generated always as identity primary key,',
      '  user_id uuid not null references auth.users (id),',
      '  body text,',
      `  ${HOSTILE_COL} text not null default 'member'`,
      ');',
      'alter table public.notes enable row level security;',
      'create policy "notes: owner reads" on public.notes for select to authenticated using ((select auth.uid()) = user_id);',
      { line: 'create policy "notes: owner updates" on public.notes for update to authenticated using ((select auth.uid()) = user_id);', planted: 'k68b', check: 'privilege-column-writable', title: 'An owner update policy and update on every column: a user sets the protected column named with a quote, a semicolon and commit' },
      { v: '-- notes: update on every column, Supabase\'s default grants', c: 'revoke update on table public.notes from anon, authenticated; grant update (body) on table public.notes to authenticated;', fixes: 'k68b' },
    ],
  },
}];

// live-db-timeouts (k69): a function that sleeps past the statement timeout,
// and one whose table another session holds locked during the scan.
const LIVE_DB_TIMEOUTS_APPS = [{
  dir: '',
  files: {
    'supabase/config.toml': SUPABASE_CONFIG('kerckhoffs-fixture-k69'),
    'supabase/seed.sql': SEED(ALICE_ORDER, 'insert into public.counters (id, n) values (1, 0);'),
    'supabase/migrations/20260101000000_reports.sql': [
      SQL_HEADER,
      ...ORDERS_TABLE,
      '',
      'create table public.counters (',
      '  id int primary key,',
      '  n int not null default 0',
      ');',
      'alter table public.counters enable row level security;',
      '',
      { line: "create function public.slow_report() returns setof public.orders language plpgsql security definer set search_path = '' as $$ begin perform pg_sleep(30); return query select * from public.orders; end $$;", planted: 'k69a', check: 'function-definer-exposed', title: 'A definer function that sleeps 30 seconds, then reads every order' },
      { v: '-- slow_report: Supabase\'s default grants', c: 'revoke execute on function public.slow_report() from public, anon, authenticated;', fixes: 'k69a' },
      { line: "create function public.touch_counters() returns void language sql security definer set search_path = '' as $$ update public.counters set n = n + 1 $$;", planted: 'k69b', check: 'function-definer-exposed', title: 'A definer function that updates every counter, a table with no sequence' },
      { v: '-- touch_counters: Supabase\'s default grants', c: 'revoke execute on function public.touch_counters() from public, anon, authenticated;', fixes: 'k69b' },
    ],
  },
}];

// Rows about people that nobody should read without signing in (k73), another
// person's password hash in an answer (k74), and a sign-in that believes the
// address it is sent (k75).
const PEOPLE_MIGRATION = ['-- Kerckhoffs fixture. Local only, never deployed.', 'create table customers (id serial primary key, full_name text not null, email text not null, phone text);', 'create table stores (id serial primary key, name text not null, phone text, address text);', 'create table accounts (id serial primary key, email text not null, display_name text, password_hash text not null, role text not null);', 'create table notes (id serial primary key, account_id integer not null references accounts(id), body text not null, published boolean not null default false);'];
const UNAUTH_READ_APPS = [{
  dir: '',
  files: {
    ...serverFiles('kerckhoffs-fixture-k73'),
    'db/migrations/0002_people.sql': PEOPLE_MIGRATION,
    'server.js': [
      SERVER_HEADER,
      "import jwt from 'jsonwebtoken';",
      ...SERVER_IMPORTS,
      'export const tokenFor = (user) => jwt.sign({ sub: user.id }, process.env.JWT_SECRET);',
      { v: "app.get('/api/customers', async (req, res) => {", c: "app.get('/api/customers', requireUser, async (req, res) => {", planted: 'k73a', title: 'GET /api/customers lists the name, email and phone of every customer to anyone', severity: 'error', symbol: null },
      "  const { rows } = await db.query('select * from customers order by id');",
      '  res.json(200, rows);',
      '});',
      { v: "app.get('/api/customers/:id', async (req, res) => {", c: "app.get('/api/customers/:id', requireUser, async (req, res) => {", planted: 'k73b', title: 'GET /api/customers/:id gives one customer for each number that counts up', severity: 'error', symbol: null },
      "  const { rows } = await db.query('select * from customers where id = $1', [req.params.id]);",
      '  res.json(200, rows[0]);',
      '});',
      { line: "app.get('/api/stores', async (req, res) => { const { rows } = await db.query('select * from stores'); res.json(200, rows); });", decoy: 'x73-01', title: 'Stores with their phone and address: places, meant to be found' },
      { line: "app.get('/api/customers-count', async (req, res) => { const { rows } = await db.query('select * from customers'); res.json(200, { count: rows.length }); });", decoy: 'x73-02', title: 'Only how many customers there are' },
      { line: "app.get('/api/customer-names', async (req, res) => { const { rows } = await db.query('select * from customers'); res.json(200, rows.map((c) => ({ id: c.id }))); });", decoy: 'x73-03', title: 'The row is read whole and only its id is answered' },
      "app.get('/api/crm', async (req, res) => {",
      '  const session = sessionOf(req);',
      { line: "  if (!session) return res.json(401, { error: 'sign in' });", decoy: 'x73-04', title: 'A guard at the top of the handler' },
      "  const { rows } = await db.query('select * from customers');",
      '  res.json(200, rows);',
      '});',
      "app.use('/api/admin', requireAdmin);",
      { line: "app.get('/api/admin/customers', async (req, res) => { const { rows } = await db.query('select * from customers'); res.json(200, rows); });", decoy: 'x73-05', title: 'A guard in front of the whole prefix' },
      '',
      "app.listen(3000, '127.0.0.1');",
    ],
  },
}];
const HASH_SENT_APPS = [{
  dir: '',
  files: {
    ...serverFiles('kerckhoffs-fixture-k74'),
    'db/migrations/0002_people.sql': PEOPLE_MIGRATION,
    'server.js': [
      SERVER_HEADER,
      ...SERVER_IMPORTS,
      "app.get('/api/team', requireUser, async (req, res) => {",
      { v: "  const { rows } = await db.query('select * from accounts order by id');", c: "  const { rows } = await db.query('select id, display_name from accounts order by id');", planted: 'k74a', title: 'GET /api/team answers with every column of every account, the password hash too', severity: 'error', symbol: null },
      '  res.json(200, rows);',
      '});',
      "app.get('/api/people/:id', requireUser, async (req, res) => {",
      "  const { rows } = await db.query('select * from accounts where id = $1', [req.params.id]);",
      { line: '  const { password_hash, ...rest } = rows[0];', decoy: 'x74-01', title: 'The hash is taken out before the answer' },
      '  res.json(200, rest);',
      '});',
      "app.get('/api/me', requireUser, async (req, res) => {",
      { line: "  const { rows } = await db.query('select id, email, role from accounts where id = $1', [req.user.id]);", decoy: 'x74-02', title: 'Named columns of the caller\'s own row' },
      '  res.json(200, rows[0]);',
      '});',
      '',
      "app.listen(3000, '127.0.0.1');",
    ],
  },
}];
const UNPROVEN_APPS = [{
  dir: '',
  files: {
    ...serverFiles('kerckhoffs-fixture-k75'),
    'db/migrations/0002_people.sql': PEOPLE_MIGRATION,
    'server/tokens.js': [SERVER_HEADER, "import jwt from 'jsonwebtoken';", 'export const tokenFor = (user) => jwt.sign({ sub: user.id }, process.env.JWT_SECRET);', "export const verifyIdToken = async (idToken) => jwt.verify(idToken, process.env.PROVIDER_PUBLIC_KEY, { algorithms: ['RS256'] });"],
    'server.js': [
      SERVER_HEADER,
      "import { tokenFor, verifyIdToken } from './server/tokens.js';",
      ...SERVER_IMPORTS,
      { line: "app.post('/api/auth/social', async (req, res) => {", planted: 'k75a', title: 'POST /api/auth/social signs in whoever the body names by email', severity: 'error', symbol: null },
      { v: '  const { email, provider } = req.body;', c: '  const { idToken, provider } = req.body; const { email } = await verifyIdToken(idToken);', fixes: 'k75a' },
      "  const { rows } = await db.query('select id, role from accounts where email = $1', [email]);",
      "  if (!rows[0]) return res.json(404, { error: `no account at ${provider}` });",
      '  res.json(200, { token: tokenFor(rows[0]) });',
      '});',
      "app.post('/api/auth/lookup', async (req, res) => {",
      '  const { email } = req.body;',
      { line: "  const { rows } = await db.query('select id from accounts where email = $1', [email]);", decoy: 'x75-01', title: 'An account is looked up by email, and no session is given' },
      '  res.json(200, { exists: rows.length > 0 });',
      '});',
      '',
      "app.listen(3000, '127.0.0.1');",
    ],
  },
}];

// The checks with fixtures, in CATALOGUE.md order. Each names the table that
// writes its pair.
export const CHECKS = [
  { check: 'rls-disabled', checks: ['rls-disabled'], plan: 'k01', make: () => buildRowsCheck({ check: 'rls-disabled', apps: RLS_DISABLED_APPS }) },
  { check: 'rls-permissive', checks: ['rls-permissive', 'brief-missing'], plan: 'k02, k03', make: () => buildRowsCheck({ check: 'rls-permissive', apps: RLS_PERMISSIVE_APPS }) },
  { check: 'firebase-open-rules', checks: ['firebase-open-rules'], plan: 'k04', make: () => buildRowsCheck({ check: 'firebase-open-rules', apps: FIREBASE_OPEN_APPS }) },
  { check: 'firebase-rules-permissive', checks: ['firebase-rules-permissive', 'brief-missing'], plan: 'k04', make: () => buildRowsCheck({ check: 'firebase-rules-permissive', apps: FIREBASE_PERMISSIVE_APPS }) },
  { check: 'public-key-open-table', checks: ['public-key-open-table'], plan: 'k05', make: () => buildRowsCheck({ check: 'public-key-open-table', apps: PUBLIC_KEY_APPS }) },
  { check: 'secret-in-bundle', checks: ['secret-in-bundle', 'source-map-sources'], plan: 'k10', make: () => buildBundleCheck({ check: 'secret-in-bundle', apps: BUNDLE_APPS }) },
  { check: 'secret-public-prefix', checks: ['secret-public-prefix'], plan: 'k11', make: () => buildEnvCheck({ check: 'secret-public-prefix', apps: PUBLIC_PREFIX_APPS }) },
  { check: 'service-key-in-request', checks: ['service-key-in-request'], plan: 'k42', make: () => buildRowsCheck({ check: 'service-key-in-request', apps: SERVICE_KEY_APPS }) },
  { check: 'object-ownership', checks: ['object-ownership'], plan: 'k06', make: () => buildRowsCheck({ check: 'object-ownership', apps: OBJECT_OWNERSHIP_APPS }) },
  { check: 'unauthenticated-write', checks: ['unauthenticated-write'], plan: 'k07', make: () => buildRowsCheck({ check: 'unauthenticated-write', apps: UNAUTH_WRITE_APPS }) },
  { check: 'client-only-auth', checks: ['client-only-auth'], plan: 'k08', make: () => buildRowsCheck({ check: 'client-only-auth', apps: CLIENT_ONLY_APPS }) },
  { check: 'jwt-unverified', checks: ['jwt-unverified'], plan: 'k09', make: () => buildRowsCheck({ check: 'jwt-unverified', apps: JWT_APPS }) },
  { check: 'deny-by-default', checks: ['deny-by-default'], plan: 'k41', make: () => buildRowsCheck({ check: 'deny-by-default', apps: DENY_APPS }) },
  { check: 'secret-in-repo', checks: ['secret-in-repo'], plan: 'k12', make: () => buildRowsCheck({ check: 'secret-in-repo', apps: SECRET_REPO_APPS }) },
  { check: 'secret-fallback', checks: ['secret-fallback'], plan: 'k13', make: () => buildRowsCheck({ check: 'secret-fallback', apps: FALLBACK_APPS }) },
  { check: 'secret-in-url', checks: ['secret-in-url'], plan: 'k43', make: () => buildRowsCheck({ check: 'secret-in-url', apps: SECRET_URL_APPS }) },
  { check: 'google-api-key', checks: ['google-api-key'], plan: 'k55', make: () => buildRowsCheck({ check: 'google-api-key', apps: GOOGLE_KEY_APPS }) },
  { check: 'pii-in-url', checks: ['pii-in-url'], plan: 'k50', make: () => buildRowsCheck({ check: 'pii-in-url', apps: PII_APPS }) },
  { check: 'dockerfile', checks: ['dockerfile-copies-env', 'secret-build-arg'], plan: 'k51, k52', make: () => buildRowsCheck({ check: 'dockerfile', apps: DOCKER_APPS }) },
  { check: 'secret-in-history', checks: ['secret-in-history'], plan: 'k53', make: buildHistoryCheck },
  { check: 'secret-in-history-shallow', checks: ['secret-in-history'], plan: 'k54', make: buildShallowHistoryCheck },
  { check: 'secret-in-history-local', checks: ['secret-in-history'], plan: 'k56', make: buildLocalHistoryCheck },
  { check: 'secret-in-history-since', checks: ['secret-in-history'], plan: 'k57', make: buildSinceHistoryCheck },
  { check: 'secret-in-history-layout', checks: ['secret-in-history'], plan: 'k58', make: buildLayoutHistoryCheck },
  { check: 'secret-in-repo-compose', checks: ['secret-in-repo'], plan: 'k59', make: () => buildRowsCheck({ check: 'secret-in-repo', apps: SECRET_COMPOSE_APPS }) },
  { check: 'dockerfile-compose', checks: ['dockerfile-copies-env', 'secret-build-arg'], plan: 'k60', make: () => buildRowsCheck({ check: 'dockerfile', apps: DOCKER_COMPOSE_APPS }) },
  { check: 'secret-in-repo-excludes', checks: ['secret-in-repo'], plan: 'k61', make: buildExcludesCheck },
  { check: 'auth-config', checks: ['auth-config', 'auth-implicit-flow'], plan: 'k62', make: () => buildRowsCheck({ check: 'auth-config', apps: AUTH_CONFIG_APPS }) },
  { check: 'postgrest-filter', checks: ['postgrest-filter'], plan: 'k63', make: () => buildRowsCheck({ check: 'postgrest-filter', apps: POSTGREST_FILTER_APPS }) },
  { check: 'views', checks: ['view-bypasses-rls', 'relation-unprotectable'], plan: 'k64', make: () => buildRowsCheck({ check: 'view-bypasses-rls', apps: VIEWS_APPS }) },
  { check: 'functions', checks: ['function-definer-exposed', 'function-search-path'], plan: 'k65', make: () => buildRowsCheck({ check: 'function-definer-exposed', apps: FUNCTIONS_APPS }) },
  { check: 'privilege-columns', checks: ['privilege-column-writable'], plan: 'k66', make: () => buildRowsCheck({ check: 'privilege-column-writable', apps: PRIVILEGE_COLUMN_APPS }) },
  { check: 'live-db-dashboard', live: true, liveDb: true, checks: ['function-definer-exposed', 'function-search-path', 'privilege-column-writable'], plan: 'k67', make: () => buildRowsCheck({ check: 'function-definer-exposed', apps: LIVE_DB_DASHBOARD_APPS, live: true }) },
  { check: 'live-db-hostile', live: true, liveDb: true, checks: ['function-definer-exposed', 'function-search-path', 'privilege-column-writable'], plan: 'k68', make: () => buildRowsCheck({ check: 'function-definer-exposed', apps: LIVE_DB_HOSTILE_APPS, live: true }) },
  { check: 'live-db-timeouts', live: true, liveDb: true, checks: ['function-definer-exposed', 'function-search-path'], plan: 'k69', make: () => buildRowsCheck({ check: 'function-definer-exposed', apps: LIVE_DB_TIMEOUTS_APPS, live: true }) },
  { check: 'mass-assignment', checks: ['mass-assignment'], plan: 'k15', make: () => buildRowsCheck({ check: 'mass-assignment', apps: MASS_APPS }) },
  { check: 'client-derived-value', checks: ['client-derived-value'], plan: 'k16', make: () => buildRowsCheck({ check: 'client-derived-value', apps: DERIVED_APPS }) },
  { check: 'input-bounds', checks: ['input-bounds'], plan: 'k17', make: () => buildRowsCheck({ check: 'input-bounds', apps: BOUNDS_APPS }) },
  { check: 'flow-order', checks: ['flow-order'], plan: 'k45', make: () => buildRowsCheck({ check: 'flow-order', apps: FLOW_APPS }) },
  { check: 'ssrf', checks: ['ssrf'], plan: 'k18', make: () => buildRowsCheck({ check: 'ssrf', apps: SSRF_APPS }) },
  { check: 'csrf', checks: ['csrf'], plan: 'k19', make: () => buildRowsCheck({ check: 'csrf', apps: CSRF_APPS }) },
  { check: 'security-headers', checks: ['csp-missing', 'csp-unsafe', 'frame-ancestors', 'hsts', 'nosniff', 'referrer-policy', 'stack-headers'], plan: 'k20–k26', make: () => buildRowsCheck({ check: 'security-headers', apps: HEADER_APPS }) },
  { check: 'rate-limits', checks: ['auth-rate-limit', 'limiter-unmounted', 'limiter-spoofable-key', 'costly-unlimited'], plan: 'k28–k30, k46', make: () => buildRowsCheck({ check: 'rate-limits', apps: LIMIT_APPS }) },
  { check: 'injection', checks: ['sql-concat', 'shell-exec', 'html-sink', 'unsafe-url-scheme', 'dynamic-eval'], plan: 'k31–k35', make: () => buildRowsCheck({ check: 'injection', apps: INJECTION_APPS }) },
  { check: 'dependencies', checks: ['missing-package', 'lockfile-missing', 'sri-missing'], plan: 'k37, k48, k49', make: () => buildRowsCheck({ check: 'dependencies', apps: DEPENDENCY_APPS }) },
  { check: 'eval-timer', checks: ['dynamic-eval'], plan: 'k35', make: () => buildRowsCheck({ check: 'eval-timer', apps: EVAL_TIMER_APPS }) },
  { check: 'cors-origin', checks: ['cors-origin'], plan: 'k38', make: () => buildRowsCheck({ check: 'cors-origin', apps: CORS_APPS }) },
  { check: 'errors-and-logs', checks: ['error-detail', 'debug-mode', 'secret-in-log'], plan: 'k39, k40, k47', make: () => buildRowsCheck({ check: 'errors-and-logs', apps: ERROR_APPS }) },
  { check: 'live-key-in-tests', checks: ['live-key-in-tests'], plan: 'k44', make: () => buildRowsCheck({ check: 'live-key-in-tests', apps: LIVE_KEY_APPS }) },
  { check: 'known-vuln-dependency', checks: ['known-vuln-dependency'], plan: 'k36', make: () => buildRowsCheck({ check: 'known-vuln-dependency', apps: KNOWN_VULN_APPS }) },
  { check: 'dependency-advisories', checks: ['dependency-advisory'], plan: 'k70', make: () => buildRowsCheck({ check: 'dependency-advisory', apps: ADVISORY_APPS }) },
  { check: 'live-shop', live: true, checks: ['served-dotfiles', 'object-ownership', 'unauthenticated-write', 'mass-assignment', 'client-derived-value', 'input-bounds', 'ssrf', 'csrf', 'csp-missing', 'csp-unsafe', 'frame-ancestors', 'nosniff', 'referrer-policy', 'stack-headers', 'cookie-flags', 'auth-rate-limit', 'limiter-spoofable-key', 'cors-origin', 'error-detail'], plan: 'k06, k07, k14-k30, k38, k39 (local-deployment halves)', make: buildLiveShop },
  { check: 'live-hono', live: true, checks: ['object-ownership', 'unauthenticated-write', 'csrf', 'auth-rate-limit', 'limiter-spoofable-key', 'ssrf', 'cors-origin', 'error-detail'], plan: 'hL-01 to hL-08', make: buildLiveHono },
  { check: 'live-fastify', live: true, checks: ['object-ownership', 'unauthenticated-write', 'csrf', 'auth-rate-limit', 'limiter-spoofable-key', 'ssrf', 'cors-origin', 'error-detail'], plan: 'fL-01 to fL-08', make: buildLiveFastify },
  { check: 'hono', checks: ['object-ownership', 'unauthenticated-write', 'auth-rate-limit', 'costly-unlimited', 'csrf', 'deny-by-default', 'error-detail', 'flow-order', 'input-bounds', 'limiter-spoofable-key', 'limiter-unmounted', 'mass-assignment', 'client-derived-value', 'ssrf'], plan: 'k71', make: () => buildRowsCheck({ check: 'object-ownership', apps: HONO_APPS, followed: true }) },
  { check: 'fastify', checks: ['object-ownership', 'unauthenticated-write', 'auth-rate-limit', 'costly-unlimited', 'csrf', 'deny-by-default', 'error-detail', 'flow-order', 'input-bounds', 'limiter-spoofable-key', 'limiter-unmounted', 'mass-assignment', 'client-derived-value', 'ssrf'], plan: 'k72', make: () => buildRowsCheck({ check: 'object-ownership', apps: FASTIFY_APPS, followed: true }) },
  { check: 'cookie-flags', checks: ['cookie-flags'], plan: 'k27', make: () => buildRowsCheck({ check: 'cookie-flags', apps: COOKIE_APPS }) },
  { check: 'unauthenticated-read', checks: ['unauthenticated-read'], plan: 'k73', make: () => buildRowsCheck({ check: 'unauthenticated-read', apps: UNAUTH_READ_APPS }) },
  { check: 'password-hash-sent', checks: ['password-hash-sent'], plan: 'k74', make: () => buildRowsCheck({ check: 'password-hash-sent', apps: HASH_SENT_APPS }) },
  { check: 'sign-in-unproven', checks: ['sign-in-unproven'], plan: 'k75', make: () => buildRowsCheck({ check: 'sign-in-unproven', apps: UNPROVEN_APPS }) },
];

// The same in both twins, so they differ only in the planted lines.
const HEADER = `# Kerckhoffs fixture. Local only, never deployed. Fake values only:\n# documented key prefixes followed by ${MARK}.`;
const varName = (line) => line.replace(/^#\s*/, '').split('=')[0];

// An env-file check's pair: { files: { vulnerable, clean }, defects, decoys }.
function buildEnvCheck({ check, apps }) {
  const files = { vulnerable: {}, clean: {} };
  const defects = [];
  const decoys = [];
  for (const app of apps) {
    const at = (f) => (app.dir ? `${app.dir}/${f}` : f);
    for (const twin of ['vulnerable', 'clean']) {
      if (app.manifest !== false) files[twin][at('package.fixture.json')] = manifest(app.name, app.deps);
      if (app.config) files[twin][at(app.config.file)] = app.config.text;
      for (const [f, v] of Object.entries(app.files ?? {})) files[twin][at(f)] = twinOf(v, twin);
    }
    const lines = { vulnerable: HEADER.split('\n'), clean: HEADER.split('\n') };
    for (const row of app.rows) {
      const line = lines.vulnerable.length + 1;
      if (typeof row === 'string') { lines.vulnerable.push(row); lines.clean.push(row); continue; }
      if (row.planted) {
        lines.vulnerable.push(row.vulnerable);
        lines.clean.push(row.clean);
        defects.push({ id: row.planted, check, title: row.title, severity: row.severity, where: { file: at(app.env), line, symbol: varName(row.vulnerable) }, fixedInClean: `renamed to ${varName(row.clean)}, same line` });
      } else {
        lines.vulnerable.push(row.line);
        lines.clean.push(row.line);
        decoys.push({ id: row.decoy, title: row.title, where: { file: at(app.env), line } });
      }
    }
    if (app.env) for (const twin of ['vulnerable', 'clean']) files[twin][at(app.env)] = lines[twin].join('\n') + '\n';
    // Source files with rows of their own: reads of variables in code.
    for (const [f, rows] of Object.entries(app.sources ?? {})) {
      const src = { vulnerable: [], clean: [] };
      for (const row of rows) {
        const line = src.vulnerable.length + 1;
        if (typeof row === 'string') { src.vulnerable.push(row); src.clean.push(row); continue; }
        if (row.planted) {
          src.vulnerable.push(row.vulnerable);
          src.clean.push(row.clean);
          defects.push({ id: row.planted, check, title: row.title, severity: row.severity, where: { file: at(f), line, symbol: row.symbol }, fixedInClean: 'the read renamed to an unprefixed variable, same line' });
        } else {
          src.vulnerable.push(row.line);
          src.clean.push(row.line);
          decoys.push({ id: row.decoy, title: row.title, where: { file: at(f), line } });
        }
      }
      for (const twin of ['vulnerable', 'clean']) files[twin][at(f)] = src[twin].join('\n') + '\n';
    }
  }
  return { files, defects, decoys };
}

// One check's pair: { files: { vulnerable, clean }, spec }.
function buildCheck(c) {
  const { files, defects, decoys, expected = [] } = c.make();
  const spec = {
    note: `Generated by fixtures/make.js; edit the table there. The fixture pair for ${c.check} (${c.plan} in fixtures/CATALOGUE.md), scanned with ${c.checks.join(' and ')} alone. A finding catches a defect when its check matches and its locations name the defect's file, line, column and symbol where given (every one, when the defect lists several), with the defect's severity. Decoys are in both twins; reporting one is a false positive. Expected findings (info, when present) are in both twins and must be reported on both at their severity; they are neither defects nor false positives, and never fail a run, so the clean twin still exits 0. Paths are relative to each twin. Manifests are package.fixture.json and Supabase directories supabase.fixture/ here; the copy under dist/ that the fixture test scans gives them their real names (package.json, supabase/), which the paths here use; JWT placeholders are replaced there with JWTs signed by make.js.${c.liveDb ? ' A live pair: scored against Postgres with the migrations, supabase/seed.sql and live/after-migrations.sql applied, by the live database tests, not by the fixture test, so its expected rows may be above info.' : ''}`,
    check: c.check,
    checks: c.checks,
    plan: c.plan,
    planted: `fixtures/${c.check}/vulnerable`,
    clean: `fixtures/${c.check}/clean`,
    ...(c.liveDb ? { live: true } : {}),
    defects,
    decoys,
    ...(expected.length ? { expected } : {}),
  };
  return { files, spec };
}

// Every planted, decoy and expected row id is used once across all checks:
// the catalogue, the reports and the test notes name rows by id alone.
export const build = () => {
  const built = CHECKS.map((c) => ({ check: c.check, ...buildCheck(c) }));
  const seen = new Map();
  for (const { check, spec } of built) {
    for (const { id } of [...spec.defects, ...spec.decoys, ...(spec.expected ?? [])]) {
      if (seen.has(id)) throw new Error(`make.js: ${id} is used by both ${seen.get(id)} and ${check}`);
      seen.set(id, check);
    }
  }
  return built;
};

function listFiles(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => relative(dir, join(e.parentPath ?? e.path, e.name)).split(sep).join('/'))
    .sort();
}

// What differs between the table and the files on disk, as sentences.
export function diff() {
  const out = [];
  for (const { check, files, spec } of build()) {
    for (const twin of ['vulnerable', 'clean']) {
      const dir = join(HERE, check, twin);
      const want = Object.keys(files[twin]).sort();
      const have = listFiles(dir);
      for (const f of have.filter((f) => !want.includes(f))) out.push(`fixtures/${check}/${twin}/${f} is not in the table`);
      for (const f of want) {
        const p = join(dir, f);
        if (!existsSync(p)) out.push(`fixtures/${check}/${twin}/${f} is missing`);
        else if (readFileSync(p, 'utf8') !== files[twin][f]) out.push(`fixtures/${check}/${twin}/${f} differs from the table`);
      }
    }
    const dj = join(HERE, check, 'defects.json');
    if (!existsSync(dj) || readFileSync(dj, 'utf8') !== JSON.stringify(spec, null, 2) + '\n') out.push(`fixtures/${check}/defects.json differs from the table`);
  }
  return out;
}

function writeAll() {
  const built = build();
  for (const { check, files, spec } of built) {
    for (const twin of ['vulnerable', 'clean']) {
      rmSync(join(HERE, check, twin), { recursive: true, force: true });
      for (const [f, text] of Object.entries(files[twin])) {
        const p = join(HERE, check, twin, f);
        mkdirSync(dirname(p), { recursive: true });
        writeFileSync(p, text);
      }
    }
    writeFileSync(join(HERE, check, 'defects.json'), JSON.stringify(spec, null, 2) + '\n');
  }
  return built;
}

// Run as a script by any path to this file (bin/kerckhoffs.js does the
// same): Node gives the main module its real path, so argv[1] as invoked,
// through a symlinked checkout, is compared by its real path too.
const invoked = () => { try { return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
if (process.argv[1] && invoked()) {
  if (process.argv.includes('--check')) {
    const d = diff();
    for (const s of d) console.error(s);
    if (!d.length) console.log('fixtures match the table in fixtures/make.js');
    process.exit(d.length ? 1 : 0);
  }
  for (const { check, spec } of writeAll()) console.log(`wrote fixtures/${check}/: ${spec.defects.length} planted, ${spec.decoys.length} decoys`);
}
