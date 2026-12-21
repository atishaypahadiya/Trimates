// secret-fallback (SEC-05): a secret read from the environment with a
// literal to fall back on, as in process.env.JWT_SECRET || 'dev-secret'.
// Wherever the variable is unset, production included, the literal is the
// secret, and anyone who reads the source has it.
//
// Read in JavaScript and TypeScript outside tests (lib/js.js tokens):
//   process.env.NAME, process.env['NAME'], import.meta.env.NAME and
//   Deno.env.get('NAME') followed by || or ?? and a string literal, and
//   const { NAME = 'literal' } = process.env.
// Reported when the name says secret (as secret-public-prefix judges names,
// plus JWT, SIGNING, HMAC, SALT, API_KEY, SESSION_KEY, COOKIE_KEY and
// ENCRYPTION_KEY) or the literal is a key its issuer documents as secret.
// Not reported: an empty literal (the variable is then simply unset), a
// name for where a secret lives (_FILE, _PATH, _DIR, _URL), and code under
// tests, fixtures and examples, which never runs in production.
// The literal is never written to the finding.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { walk } from '../lib/env.js';
import { OUTPUT_DIRS } from '../lib/refs.js';
import { tokenize, isName, isPunct, closing } from '../lib/js.js';
import { findKeys, keyPhrase } from '../lib/keys.js';
import { resolver } from '../lib/issuers.js';
import { perFile, decode } from '../lib/isolate.js';
import { secretToken } from './secret-public-prefix.js';
import { finding, fingerprint } from '../core/finding.js';
import { checked } from '../lib/extension.js';

export const CHECK = 'secret-fallback';
const CODE = /\.(?:[cm]?js|[cm]?ts)$/;
const TESTY = /(?:^|\/)(?:tests?|__tests__|spec|specs|fixtures?|examples?|samples?|e2e|cypress|mocks?|__mocks__|stories)\/|[._-](?:test|tests|spec|stories)\.[a-z]+$|\.d\.ts$/i;
const MORE = [['JWT'], ['SIGNING'], ['HMAC'], ['SALT'], ['API', 'KEY'], ['SESSION', 'KEY'], ['COOKIE', 'KEY'], ['ENCRYPTION', 'KEY'], ['PRIVATE', 'KEY']];
const WHERE_TAILS = ['FILE', 'PATH', 'DIR', 'URL', 'URI', 'ENDPOINT', 'HOST', 'NAME'];

// What makes a name secret, with its article ("a password", "Resend's API
// key"), or null.
function secretName(name) {
  const parts = name.toUpperCase().split(/_+/).filter(Boolean);
  if (WHERE_TAILS.includes(parts.at(-1)) || parts.some((p) => ['PUBLIC', 'PUBLISHABLE', 'ANON'].includes(p))) return null;
  const t = secretToken(name, 'x');
  if (t) return /'s /.test(t) ? t : `a ${t.replace('_', ' ').toLowerCase()}`;
  const hit = MORE.find((seq) => parts.some((_, i) => seq.every((s, j) => parts[i + j] === s)));
  return hit ? `a ${hit.join(' ').toLowerCase()}` : null;
}

// The environment read ending at token i - 1, scanning back from the
// operator at i: { name, at } or null.
function envRead(tokens, i) {
  const t = tokens[i - 1];
  // process.env.NAME / import.meta.env.NAME
  if (t?.type === 'name' && isPunct(tokens[i - 2], '.') && isName(tokens[i - 3], 'env')) {
    const head = isName(tokens[i - 5], 'process') ? i - 5 : isName(tokens[i - 5], 'meta') && isName(tokens[i - 7], 'import') ? i - 7 : -1;
    if (head >= 0) return { name: t.value, at: head };
  }
  // process.env['NAME'] / Deno.env.get('NAME')
  if (isPunct(t, ']') && tokens[i - 2]?.type === 'str' && isPunct(tokens[i - 3], '[') && isName(tokens[i - 4], 'env') && isName(tokens[i - 6], 'process')) return { name: tokens[i - 2].value, at: i - 6 };
  if (isPunct(t, ')') && tokens[i - 2]?.type === 'str' && isPunct(tokens[i - 3], '(') && isName(tokens[i - 4], 'get') && isName(tokens[i - 6], 'env') && isName(tokens[i - 8], 'Deno')) return { name: tokens[i - 2].value, at: i - 8 };
  return null;
}

// Every fallback in a file: { name, at, literal }.
function fallbacks(tokens) {
  const out = [];
  for (let i = 1; i < tokens.length - 1; i++) {
    if (isPunct(tokens[i], '||') || isPunct(tokens[i], '??')) {
      const lit = tokens[i + 1];
      if (!(lit.type === 'str' || (lit.type === 'tpl' && !lit.holes.length))) continue;
      const r = envRead(tokens, i);
      if (r) out.push({ ...r, literal: lit.value });
    }
    // const { NAME = 'x', OTHER } = process.env
    if (isPunct(tokens[i], '{') && isName(tokens[i - 1], ['const', 'let', 'var'])) {
      const close = closing(tokens, i);
      if (close < 0 || !isPunct(tokens[close + 1], '=') || !isName(tokens[close + 2], 'process') || !isName(tokens[close + 4], 'env')) continue;
      for (let k = i + 1; k < close; k++) {
        if (tokens[k].type === 'name' && isPunct(tokens[k + 1], '=') && (tokens[k + 2]?.type === 'str' || (tokens[k + 2]?.type === 'tpl' && !tokens[k + 2].holes.length))) {
          // NAME = 'x', or alias: NAME: local = 'x' (the env name is before the colon).
          const name = isPunct(tokens[k - 1], ':') ? tokens[k - 2].value : tokens[k].value;
          out.push({ name, at: isPunct(tokens[k - 1], ':') ? k - 2 : k, literal: tokens[k + 2].value });
        }
      }
    }
  }
  return out;
}

export function run(root) {
  const resolve = resolver(root);
  const findings = [];
  const notes = [];
  const gaps = [];
  let reads = 0;
  for (const file of walk(root, (n) => CODE.test(n)).filter((f) => !f.split('/').some((p) => OUTPUT_DIRS.has(p)))) perFile(gaps, file, () => {
    if (TESTY.test(file)) return;
    const text = decode(readFileSync(join(root, file)));
    if (!/\benv\b/.test(text)) return;
    const tokens = tokenize(text);
    const counts = {};
    for (const f of fallbacks(tokens)) {
      reads++;
      if (!f.literal) continue;
      const key = findKeys(f.literal).map((k) => ({ ...k, key: resolve(k.key, { file, variable: f.name, text }) })).find((k) => !k.key.public && k.index === 0 && k.length === f.literal.length);
      const why = key ? `the fallback is ${keyPhrase(key.key)}` : secretName(f.name) ? `${f.name} names ${secretName(f.name)}` : null;
      if (!why) continue;
      counts[f.name] = (counts[f.name] ?? 0) + 1;
      const t = tokens[f.at];
      const locations = [{ file, line: t.line, column: t.column }];
      findings.push(finding({
        specialist: 'kerckhoffs',
        check: CHECK,
        severity: 'error',
        fingerprint: fingerprint(CHECK, file, f.name, String(counts[f.name])),
        message: `${file}:${t.line} reads ${f.name} from the environment and falls back to a literal (${f.literal.length} characters) when it is unset; ${why}. Wherever the variable is missing, production included, that literal is the secret, and anyone who reads the source has it. Fail at start-up instead: if ${f.name} is unset, log which variable is missing and exit.`,
        floor: 'security',
        detection: ['static'],
        rules: ['SEC-05'],
        where: { locations },
        extension: checked({
          strength: 'MUST',
          cwe: ['CWE-798'],
          asvs: ['v5.0.0-13.3.1'],
          top10: ['A07:2025'],
          variable: f.name,
          fix: {
            kind: 'guided',
            locations,
            note: `Remove the fallback and check at start-up: const value = process.env.${f.name}; if (!value) { console.error('${f.name} is not set'); process.exit(1); }. For local development, set the variable in an .env file that .gitignore covers. If the literal was ever deployed, rotate the secret: tokens signed with it can be forged.`,
          },
        }, file),
      }, { forbidden: f.literal.length >= 8 ? [f.literal] : [] }));
    }
  });
  return { findings, run: { reads, notes }, incomplete: gaps };
}
