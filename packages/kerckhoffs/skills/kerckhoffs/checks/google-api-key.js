// google-api-key (SEC-03, info): a Google API key in a Firebase config, in
// a project that does not use the Gemini API. Firebase web keys are public by
// design [S78], so the key is not a finding of its own; but one Google API
// key works for every API its Cloud project allows, and enabling the Gemini
// API there makes an unrestricted key a Gemini credential [S88][S89]. The
// finding says to restrict the key to the Firebase APIs and the app's
// referrers. In a project that uses the Gemini API (lib/issuers.js) the key
// is a secret, and the value-based checks report it as an error instead.
//
// Read in JavaScript and TypeScript outside tests and build output: a key
// that is the apiKey of an object literal that is a Firebase config, by its
// other keys (authDomain, projectId, storageBucket, messagingSenderId,
// appId), by the name it is assigned to (firebaseConfig), or by being
// passed to initializeApp; and in environment files, a key under a name
// that says it is Firebase's API key (NEXT_PUBLIC_FIREBASE_API_KEY,
// VITE_FIREBASE_API_KEY, FIREBASE_API_KEY), which is how frameworks pass
// the config in. One finding per key, at its first place; the others are
// listed in the fix.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { walk, isEnvFile, read as readEnv } from '../lib/env.js';
import { OUTPUT_DIRS } from '../lib/refs.js';
import { tokenize, isName, isPunct, closing } from '../lib/js.js';
import { classify } from '../lib/keys.js';
import { resolver } from '../lib/issuers.js';
import { perFile, decode } from '../lib/isolate.js';
import { CODE, TESTY } from './secret-in-url.js';
import { finding, fingerprint } from '../core/finding.js';
import { checked } from '../lib/extension.js';

export const CHECK = 'google-api-key';
const FIREBASE_KEYS = new Set(['authDomain', 'projectId', 'storageBucket', 'messagingSenderId', 'appId', 'measurementId', 'databaseURL']);
const MAX = 1024 * 1024;
const FIREBASE_NAME = /FIREBASE.*API_?KEY/i;

// Whether the object literal around token i is a Firebase config.
function inFirebaseConfig(tokens, i) {
  let depth = 0;
  let open = -1;
  for (let j = i - 1; j >= 0; j--) {
    const t = tokens[j];
    if (isPunct(t, '}')) depth++;
    else if (isPunct(t, '{')) { if (!depth) { open = j; break; } depth--; }
  }
  if (open < 0) return false;
  const close = closing(tokens, open);
  for (let j = open + 1; j < (close > 0 ? close : tokens.length); j++) if ((tokens[j].type === 'name' || tokens[j].type === 'str') && FIREBASE_KEYS.has(tokens[j].value) && isPunct(tokens[j + 1], ':')) return true;
  const before = tokens[open - 1];
  if (isPunct(before, '=') && tokens[open - 2]?.type === 'name' && /firebase/i.test(tokens[open - 2].value)) return true;
  return isPunct(before, '(') && isName(tokens[open - 2], 'initializeApp');
}

export function run(root) {
  const findings = [];
  const notes = [];
  const gaps = [];
  const resolve = resolver(root);
  const places = new Map();
  for (const file of walk(root, (n) => CODE.test(n)).filter((f) => !f.split('/').some((p) => OUTPUT_DIRS.has(p)))) perFile(gaps, file, () => {
    if (TESTY.test(file)) return;
    const text = decode(readFileSync(join(root, file)));
    if (text.length > MAX) { notes.push(`${file}: over 1 MB, not read`); return; }
    if (!text.includes('AIza')) return;
    let tokens;
    try { tokens = tokenize(text, { jsx: /\.[jt]sx$/.test(file) }); } catch (e) { notes.push(`${file}: not read as JavaScript (${e.message})`); return; }
    for (let i = 2; i < tokens.length; i++) {
      const t = tokens[i];
      if (t.type !== 'str' || !t.value.startsWith('AIza')) continue;
      const key = classify(t.value);
      if (key?.issuer !== 'google' || !resolve(key, { file, text }).public) continue;
      if (!isPunct(tokens[i - 1], ':') || !(isName(tokens[i - 2], 'apiKey') || (tokens[i - 2].type === 'str' && tokens[i - 2].value === 'apiKey'))) continue;
      if (!inFirebaseConfig(tokens, i)) continue;
      places.set(t.value, [...(places.get(t.value) ?? []), { file, line: t.line, column: t.column, key, where: 'in a Firebase config' }]);
    }
  });
  for (const file of walk(root, isEnvFile).filter((f) => !f.split('/').some((p) => OUTPUT_DIRS.has(p)))) perFile(gaps, file, () => {
    for (const v of readEnv(root, file)) {
      if (!FIREBASE_NAME.test(v.name) || !v.value.startsWith('AIza')) continue;
      const key = classify(v.value);
      if (key?.issuer !== 'google' || !resolve(key, { file, variable: v.name }).public) continue;
      places.set(v.value, [...(places.get(v.value) ?? []), { file, line: v.line, key, where: `in ${v.name}, a Firebase config's apiKey` }]);
    }
  });
  const counts = {};
  for (const [value, at] of places) {
    const [first] = at;
    counts[first.file] = (counts[first.file] ?? 0) + 1;
    const locations = [{ file: first.file, line: first.line, ...(first.column ? { column: first.column } : {}) }];
    findings.push(finding({
      specialist: 'kerckhoffs',
      check: CHECK,
      severity: 'info',
      fingerprint: fingerprint(CHECK, first.file, String(counts[first.file])),
      message: `${first.file}:${first.line} holds a Google API key ${first.where}. Firebase web keys are public by design, but the key works for every API its Google Cloud project allows: if the Gemini API is ever enabled there, an unrestricted key becomes a Gemini credential. In the Google Cloud console (APIs & Services, Credentials), restrict the key to the Firebase APIs it needs and to your app's websites, and never allow the Generative Language API on it.`,
      floor: 'security',
      detection: ['static'],
      rules: ['SEC-03'],
      where: { locations },
      extension: checked({
        strength: 'MUST',
        cwe: ['CWE-798'],
        top10: ['A07:2025'],
        basis: 'value',
        secret: { issuer: 'google', kind: first.key.kind, test: false, prefix: first.key.prefix, length: first.key.length },
        fix: { kind: 'guided', locations: at.map(({ file, line, column }) => ({ file, line, ...(column ? { column } : {}) })), note: 'Add API restrictions (only the Firebase APIs the app calls) and application restrictions (your sites as HTTP referrers, or your app ids) to this key. Use a separate key, never this one, for the Gemini API, and keep that one on the server.' },
      }, first.file),
    }, { forbidden: [value] }));
  }
  return { findings, run: { keys: places.size, notes }, incomplete: gaps };
}
