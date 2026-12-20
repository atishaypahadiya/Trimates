// The k04 fixtures against Firebase's own rules engines: the Cloud Firestore,
// Realtime Database and Cloud Storage emulators (fixtures/CATALOGUE.md, k04).
// Every planted, decoy and expected row of firebase-open-rules and
// firebase-rules-permissive carries a probe, one request
// ({ service, path, method, as, seed?, data?, expect? } in defects.json).
// For each twin, the rules its project deploys (the file firebase.json
// names, or the conventional name when there is none) are loaded into the
// emulator, the stored document or node is seeded with admin rights, and
// the request is sent as the caller:
//   anonymous           no token
//   stranger            signed in as mallory, who owns nothing
//   owner               signed in as alice, who owns what the seeds own
//   anonymous-sign-in   signed in anonymously, as guest
//   admin               signed in as root, with the custom claim admin: true
//   unverified-email    signed in as mallory, with the email address
//                       mallory@example.com, not verified
// A planted row's request must be allowed on the vulnerable twin and denied
// on the clean one (unless the row says otherwise); a decoy's or an
// expected row's must give its expect on both. So the semantics Kerckhoffs assumes (OR across matches,
// rules_version 1 and 2 wildcards, the Realtime Database cascade, test-mode
// dates) are checked against the engines that decide them, and every rules
// file in the fixtures is compiled by Firebase's own compiler.
//
// Development and CI only, never run for a user. The emulators run on the
// loopback interface under the demo-kerckhoffs project, a demo- project ID,
// which the Firebase CLI keeps offline: nothing reaches a real project.
// Tokens are unsigned (alg none), which only the emulators accept.
//
// Usage: bash scripts/emulator-check.sh    starts the emulators and runs this
//        (needs Java 21 or later; firebase-tools, or npx to fetch it)

import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { copyTwin } from './fixture-test.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'dist', 'emulator', 'work');
const PROJECT = 'demo-kerckhoffs';
const NS = `${PROJECT}-default-rtdb`;
const BUCKET = `${PROJECT}.appspot.com`;
const CHECKS = ['firebase-open-rules', 'firebase-rules-permissive'];
const CONVENTIONAL = { firestore: 'firestore.rules', database: 'database.rules.json', storage: 'storage.rules' };

const host = { firestore: process.env.FIRESTORE_EMULATOR_HOST, database: process.env.FIREBASE_DATABASE_EMULATOR_HOST, storage: process.env.FIREBASE_STORAGE_EMULATOR_HOST };
if (Object.values(host).some((h) => !h)) {
  console.error('emulator-check: the emulators are not running; use bash scripts/emulator-check.sh, which starts them');
  process.exit(2);
}
for (const h of Object.values(host)) {
  if (!/^(?:127\.0\.0\.1|localhost|\[::1\]):[0-9]+$/.test(h)) { console.error(`emulator-check: ${h} is not a loopback address; refusing to send anything`); process.exit(2); }
}
const FS = `http://${host.firestore}`;
const DB = `http://${host.database}`;
const ST = `http://${host.storage}`;

// ---- Callers ----

const USERS = { stranger: ['mallory', 'password'], owner: ['alice', 'password'], 'anonymous-sign-in': ['guest', 'anonymous'], admin: ['root', 'password', { admin: true }], 'unverified-email': ['mallory', 'password', { email: 'mallory@example.com', email_verified: false }] };
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
function token(as) {
  if (as === 'anonymous') return null;
  if (!USERS[as]) throw new Error(`unknown caller ${as}`);
  const [uid, provider, claims = {}] = USERS[as];
  return `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ iss: `https://securetoken.google.com/${PROJECT}`, aud: PROJECT, iat: 1, exp: 4102444800, auth_time: 1, sub: uid, user_id: uid, ...claims, firebase: { sign_in_provider: provider, identities: {} } })}.`;
}

// ---- The three emulators ----

async function call(url, { method = 'GET', headers = {}, body } = {}) {
  const r = await fetch(url, { method, headers, body });
  return { status: r.status, text: await r.text() };
}
const must = async (what, p) => { const r = await p; if (r.status !== 200) throw new Error(`${what}: HTTP ${r.status}: ${r.text.slice(0, 300)}`); return r; };

const fields = (o) => ({ fields: Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === 'number' ? { integerValue: String(v) } : typeof v === 'boolean' ? { booleanValue: v } : { stringValue: String(v) }])) });
const fsDoc = (path) => `${FS}/v1/projects/${PROJECT}/databases/(default)/documents/${path}`;
const firestore = {
  denied: 403,
  async load(rules) { await must('Firestore rules', call(`${FS}/emulator/v1/projects/${PROJECT}:securityRules`, { method: 'PUT', body: JSON.stringify({ rules: { files: [{ content: rules }] } }) })); },
  async reset() { await must('Firestore reset', call(`${FS}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: 'DELETE' })); },
  async seed(path, data) { await must('Firestore seed', call(fsDoc(path), { method: 'PATCH', headers: { Authorization: 'Bearer owner' }, body: JSON.stringify(fields(data)) })); },
  request(p, tok) {
    const headers = tok ? { Authorization: `Bearer ${tok}` } : {};
    switch (p.method) {
      case 'get': case 'list': return call(fsDoc(p.path), { headers });
      case 'create': return call(`${fsDoc(p.path)}?currentDocument.exists=false`, { method: 'PATCH', headers, body: JSON.stringify(fields(p.data ?? {})) });
      case 'update': return call(`${fsDoc(p.path)}?currentDocument.exists=true`, { method: 'PATCH', headers, body: JSON.stringify(fields(p.data ?? {})) });
      case 'delete': return call(fsDoc(p.path), { method: 'DELETE', headers });
      default: throw new Error(`Firestore has no method ${p.method}`);
    }
  },
};
// The Realtime Database emulator treats any Authorization header as an
// admin's; a user's token goes in the auth parameter.
const dbAt = (path, tok) => `${DB}/${path}.json?ns=${NS}${tok ? `&auth=${tok}` : ''}`;
const database = {
  denied: 401,
  async load(rules) { await must('Realtime Database rules', call(`${DB}/.settings/rules.json?ns=${NS}`, { method: 'PUT', headers: { Authorization: 'Bearer owner' }, body: rules })); },
  async reset() { await must('Realtime Database reset', call(`${DB}/.json?ns=${NS}`, { method: 'PUT', headers: { Authorization: 'Bearer owner' }, body: 'null' })); },
  async seed(path, data) { await must('Realtime Database seed', call(`${DB}/${path}.json?ns=${NS}`, { method: 'PUT', headers: { Authorization: 'Bearer owner' }, body: JSON.stringify(data) })); },
  request(p, tok) {
    if (p.method === 'read') return call(dbAt(p.path, tok));
    if (p.method === 'write') return call(dbAt(p.path, tok), { method: 'PUT', body: JSON.stringify(p.data ?? { written: true }) });
    throw new Error(`the Realtime Database has no method ${p.method}`);
  },
};
const stObject = (path) => `${ST}/v0/b/${BUCKET}/o/${encodeURIComponent(path)}`;
const stUpload = (path) => `${ST}/v0/b/${BUCKET}/o?name=${encodeURIComponent(path)}`;
const storage = {
  denied: 403,
  async load(rules) { await must('Storage rules', call(`${ST}/internal/setRules`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ rules: { files: [{ name: 'storage.rules', content: rules }] } }) })); },
  async reset() { await must('Storage reset', call(`${ST}/internal/reset`, { method: 'POST' })); },
  async seed(path) { await must('Storage seed', call(stUpload(path), { method: 'POST', headers: { Authorization: 'Bearer owner', 'Content-Type': 'image/png' }, body: 'kerckhoffs fixture' })); },
  request(p, tok) {
    const headers = tok ? { Authorization: `Firebase ${tok}` } : {};
    switch (p.method) {
      case 'get': return call(stObject(p.path), { headers });
      case 'list': return call(`${ST}/v0/b/${BUCKET}/o?prefix=${encodeURIComponent(p.path)}`, { headers });
      case 'create': return call(stUpload(p.path), { method: 'POST', headers: { ...headers, 'Content-Type': 'image/png' }, body: 'kerckhoffs fixture' });
      case 'delete': return call(stObject(p.path), { method: 'DELETE', headers });
      default: throw new Error(`Storage probes have no method ${p.method}`);
    }
  },
};
const SERVICE = { firestore, database, storage };

// ---- The fixtures ----

// The rules a project deploys for a service: the file its firebase.json
// names, or the conventional name when it has no firebase.json.
function rulesOf(twinDir, project, service) {
  const dir = join(twinDir, project);
  const config = join(dir, 'firebase.json');
  if (!existsSync(config)) return readFileSync(join(dir, CONVENTIONAL[service]), 'utf8');
  const entry = [JSON.parse(readFileSync(config, 'utf8'))[service]].flat()[0];
  if (!entry?.rules) throw new Error(`${project}/firebase.json names no ${service} rules`);
  return readFileSync(join(dir, entry.rules), 'utf8');
}

async function send(twinDir, p) {
  const s = SERVICE[p.service];
  await s.reset();
  await s.load(rulesOf(twinDir, p.project, p.service));
  if (p.seed) await s.seed(p.seedPath ?? p.path, p.seed);
  const r = await s.request(p, token(p.as));
  if (r.status === 200) return 'allow';
  if (r.status === s.denied) return 'deny';
  throw new Error(`${p.service} ${p.method} ${p.path}: unexpected HTTP ${r.status}: ${r.text.slice(0, 200)}`);
}

let failed = 0;
let checked = 0;
const ok = (name, cond, detail = '') => { if (!cond) failed++; checked++; console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); };

for (const check of CHECKS) {
  const spec = JSON.parse(readFileSync(join(ROOT, 'fixtures', check, 'defects.json'), 'utf8'));
  console.log(`\n${check}`);
  const twins = {};
  for (const twin of ['vulnerable', 'clean']) { twins[twin] = join(OUT, check, twin); copyTwin(check, twin, twins[twin]); }
  const rows = [...spec.defects.map((d) => ({ ...d, kind: 'planted' })), ...spec.decoys.map((d) => ({ ...d, kind: 'decoy' })), ...(spec.expected ?? []).map((d) => ({ ...d, kind: 'expected' }))];
  for (const row of rows) {
    if (!row.probe) { ok(`${row.id}: has a probe`, false, 'every planted, decoy and expected row is checked against the emulator'); continue; }
    const p = row.probe;
    const want = (twin) => (row.kind !== 'planted'
      ? (typeof p.expect === 'string' ? p.expect : p.expect?.[twin])
      : (p.expect?.[twin] ?? (twin === 'vulnerable' ? 'allow' : 'deny')));
    for (const twin of ['vulnerable', 'clean']) {
      let got;
      try { got = await send(twins[twin], p); } catch (e) { ok(`${row.id} (${twin}): ${p.as} ${p.method} ${p.service} ${p.path}`, false, e.message); continue; }
      ok(`${row.id} (${twin}): ${p.as} ${p.method} ${p.service} ${p.path} is ${want(twin) === 'allow' ? 'allowed' : 'denied'}`, got === want(twin), `the emulator says ${got}`);
    }
  }
}
console.log(failed ? `\n${failed} of ${checked} emulator probe(s) disagree with the fixtures` : `\nall ${checked} emulator probes agree with the fixtures`);
process.exit(failed ? 1 : 0);
