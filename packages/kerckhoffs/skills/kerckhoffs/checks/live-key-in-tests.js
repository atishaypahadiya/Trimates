// live-key-in-tests (SEC-08): a key in a live shape (Stripe's sk_live_,
// rk_live_) in a test, fixture, example or document, where a documented
// test format (sk_test_, rk_test_) belongs. Scanners are tuned to tell
// test keys from real ones; a live-shaped value in a test is either a real
// key or a false alarm that trains people to ignore the real ones. A
// warning (SHOULD). The value never appears in the finding: only issuer,
// kind, prefix and length. Publishable keys (pk_live_) are public by
// design and not judged.
//
// A value of words with underscores between them is plainly not a key, and is
// what the finding asks for.
//
// Stripe's live shapes are Clerk's too; lib/issuers.js says which issued a
// key, or the finding names both.
//
// liveKeysIn(file, text, resolve) is the whole detector, so it is tested on values
// assembled in memory (scripts/unit-test.js): no live-shaped value is ever
// written to a tracked file or to disk.

import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { walk } from '../lib/env.js';
import { OUTPUT_DIRS } from '../lib/refs.js';
import { findKeys, keyPhrase, issuerOf } from '../lib/keys.js';
import { madeUpKey, MADE_UP } from '../lib/made-up.js';
import { aside } from '../lib/quiet.js';
import { resolver } from '../lib/issuers.js';
import { perFile, decode } from '../lib/isolate.js';
import { finding, fingerprint } from '../core/finding.js';
import { checked } from '../lib/extension.js';
import { outsideRoutes } from '../lib/aside.js';
import { keepReason } from '../lib/reasons.js';

export const CHECK = 'live-key-in-tests';
export const TEST_PLACE = outsideRoutes(/(?:^|\/)(?:tests?|__tests__|spec|specs|fixtures?|examples?|samples?|docs?|e2e|cypress|mocks?|__mocks__|stories)\/|[._-](?:test|tests|spec|stories)\.[a-z]+$|(?:^|\/)README[^/]*$|\.mdx?$/i);
const TEXT = /\.(?:[cm]?[jt]sx?|json|ya?ml|toml|env|txt|mdx?|html?|py|rb|go|sh)$|^\.env/;
const MAX = 1024 * 1024;
// Words are no key, and scanners ask for an unbroken run of letters and digits, so only words written as one still set them off.
const LIKE_ONE = /[A-Za-z0-9]{20}/;

// Findings for the live-shaped secret keys in one file's text.
export function liveKeysIn(file, text, resolve = (key) => key) {
  const out = [];
  const counts = {};
  for (const found of findKeys(text)) {
    const k = { ...found, key: resolve(found.key, { file, text }) };
    const dashboard = k.key.by?.length > 1 ? 'the Stripe or Clerk dashboard, whichever issued it' : k.key.by?.[0] === 'clerk' ? 'the Clerk dashboard' : 'the Stripe dashboard';
    if (k.key.public || k.key.issuer !== 'stripe' || !/_live_$/.test(k.key.prefix)) continue;
    const words = madeUpKey(k.key, k.value) && !LIKE_ONE.test(k.value.slice(k.key.prefix.length));
    const before = text.slice(0, k.index);
    const line = before.split('\n').length;
    const column = k.index - before.lastIndexOf('\n');
    const prefix = k.key.prefix;
    counts[prefix] = (counts[prefix] ?? 0) + 1;
    const locations = [{ file, line, column }];
    const said = finding({
      specialist: 'kerckhoffs', check: CHECK, severity: 'warning',
      fingerprint: fingerprint(CHECK, file, prefix, String(counts[prefix])),
      message: `${file}:${line} holds ${keyPhrase(k.key)} in the live format (${prefix}, ${k.key.length} characters) in a test, fixture, example or document. If it is real, it is a leaked key: roll it in ${dashboard}. If it is made up, it still trips every secret scanner that looks for live keys and teaches people to ignore them. Use a test-mode key (${prefix.replace('live', 'test')}) or a value that is plainly not a key.`,
      floor: 'security', detection: ['static'], rules: ['SEC-08'],
      where: { locations },
      extension: checked({
        strength: 'SHOULD', cwe: ['CWE-798'], top10: ['A07:2025'],
        secret: { issuer: issuerOf(k.key), kind: k.key.kind, test: false, prefix, length: k.key.length },
        fix: { kind: 'guided', locations, note: `Replace the value with a test-mode key (${prefix.replace('live', 'test')}...) or a placeholder; if the value was ever a real key, roll it in ${dashboard} first, since it stays in git history.` },
      }, file),
    }, { forbidden: [k.value] });
    out.push(words ? aside(said, MADE_UP) : keepReason(said, 'it stands where values are often made up, and whether this one was ever issued was not seen'));
  }
  return out;
}

export function run(root) {
  const resolve = resolver(root);
  const findings = [];
  const notes = [];
  const gaps = [];
  let read = 0;
  for (const file of walk(root, (n) => TEXT.test(n)).filter((f) => !f.split('/').some((p) => OUTPUT_DIRS.has(p)) && TEST_PLACE.test(f))) perFile(gaps, file, () => {
    if (statSync(join(root, file)).size > MAX) { notes.push(`${file}: over 1 MB, not read`); return; }
    read++;
    findings.push(...liveKeysIn(file, decode(readFileSync(join(root, file))), resolve));
  });
  return { findings, run: { read, notes }, incomplete: gaps };
}
