import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { report1 } from '../test/fake-inspectors.js';
import { parseKerckhoffs, retellKerckhoffs } from './kerckhoffs.js';

// Made up here, so no key-shaped text sits in the source.
const letters = (n: number) => Array.from(randomBytes(n), (b) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'[b % 62]).join('');
const stripe = `sk_live_${letters(99)}`;
const session = randomBytes(16).toString('hex');

// A Kerckhoffs that slipped: its words quote the value, as its own check would refuse to.
const slipped = report1([
  { check: 'secret-in-repo', severity: 'error', file: '.env', line: 1, column: 19, message: `.env:1 holds ${stripe} in STRIPE_SECRET_KEY, and the file is committed.`, kerckhoffs: { basis: 'value', variable: 'STRIPE_SECRET_KEY', secret: { issuer: 'stripe', kind: 'secret key', test: false, prefix: 'sk_live_', length: stripe.length } } },
  { check: 'secret-in-repo', severity: 'warning', file: '.env', line: 2, message: `.env:2 sets SESSION_SECRET to ${session}, and the file is not committed yet, but no .gitignore rule keeps it out of the next git add.`, kerckhoffs: { basis: 'name', variable: 'SESSION_SECRET' } },
  { check: 'secret-in-history', severity: 'error', file: 'config/old.env', message: `A key ${stripe} was committed in a1b2c3d.`, kerckhoffs: { basis: 'value', secret: { issuer: 'stripe', kind: 'secret key', prefix: 'sk_live_', length: stripe.length } } },
  { check: 'rls-disabled', severity: 'error', file: 'supabase/migrations/001.sql', line: 2, message: 'Row-level security is off on public.payouts.' },
]);

describe("a Kerckhoffs finding about a secret, in Trimates' words", () => {
  it('says where, what kind and a masked fingerprint, from fields that hold no part of the value, and none of its own words', () => {
    const r = parseKerckhoffs({ code: 1, lines: [], report: JSON.stringify(slipped) });
    expect(r.findings.map((f) => [f.rule, f.file, f.line, f.message])).toEqual([
      ['secret-in-repo', '.env', 1, 'Holds a secret key (stripe) in STRIPE_SECRET_KEY: sk_live_… (107 characters). The file is committed. Rotate it, then keep it out of the repository.'],
      ['secret-in-repo', '.env', 2, 'Sets SESSION_SECRET, whose name says it is secret, to a value. The file is not committed yet, and no .gitignore rule keeps it out. Rotate it, then keep it out of the repository.'],
      ['secret-in-history', 'config/old.env', undefined, "Holds a secret key (stripe): sk_live_… (107 characters). It is in the repository's history. Rotate it, then keep it out of the repository."],
      // A finding about no secret keeps its words, hidden and scrubbed by the runner as any text is.
      ['rls-disabled', 'supabase/migrations/001.sql', 2, 'Row-level security is off on public.payouts.'],
    ]);
    const all = JSON.stringify(r);
    for (const v of [stripe, session, stripe.slice(0, 12)]) expect(all).not.toContain(v);
  });

  it('shows a prefix only when it is a short fixed opening, at most half the secret and leaving 8 characters unsaid, and a field that is not what it should be not at all', () => {
    const told = (secret: Record<string, unknown>, more: Record<string, unknown> = {}) =>
      parseKerckhoffs({ code: 1, lines: [], report: JSON.stringify(report1([{ check: 'secret-in-repo', severity: 'error', file: 'a.env', line: 1, message: 'x', kerckhoffs: { basis: 'value', secret, ...more } }])) }).findings[0]!.message;
    expect(told({ kind: 'access key ID', issuer: 'aws', prefix: 'AKIA', length: 20 })).toMatch(/^Holds an access key ID \(aws\): AKIA… \(20 characters\)\./);
    // The prefix is most of it, says more than its opening, or leaves under 8 characters unsaid.
    expect(told({ kind: 'token', prefix: letters(12), length: 20 })).toMatch(/^Holds a token: … \(20 characters\)\./);
    expect(told({ kind: 'token', prefix: `sk_${letters(30)}=`, length: 200 })).toMatch(/^Holds a token: … \(200 characters\)\./);
    expect(told({ kind: 'token', prefix: 'tok_', length: 10 })).toMatch(/^Holds a token: … \(10 characters\)\./);
    // A kind, an issuer or a name that is not shaped like one is left out; a length that is not one says nothing.
    expect(told({ kind: `key ${stripe}`, issuer: 'Stripe Inc!', length: 'long' }, { variable: `A=${session}` })).toBe('Holds a secret. Rotate it, then keep it out of the repository.');
    expect(told({ kind: 'secret key', issuer: 'stripe', test: true, prefix: 'sk_test_', length: 107 })).toMatch(/^Holds a secret key \(stripe\), a test key: sk_test_… \(107 characters\)\./);
  });

  it('is told the same way in what Kerckhoffs printed, and a line about a secret with no finding to match says none of its words', () => {
    const r = parseKerckhoffs({ code: 1, lines: [], report: JSON.stringify(slipped) });
    const printed = [
      `error   secret-in-repo  .env:1  .env:1 holds ${stripe} in STRIPE_SECRET_KEY, and the file is committed.`,
      `error   secret-in-repo  .env:9  .env:9 holds ${stripe} too.`,
      'error   rls-disabled  supabase/migrations/001.sql:2  Row-level security is off on public.payouts.',
      'complete: 4 finding(s). Report: ../report.json',
    ];
    expect(retellKerckhoffs(printed, r.findings)).toEqual([
      'error   secret-in-repo  .env:1  Holds a secret key (stripe) in STRIPE_SECRET_KEY: sk_live_… (107 characters). The file is committed. Rotate it, then keep it out of the repository.',
      'error   secret-in-repo  .env:9  A secret Kerckhoffs found; its words about it are not shown.',
      'error   rls-disabled  supabase/migrations/001.sql:2  Row-level security is off on public.payouts.',
      'complete: 4 finding(s). Report: ../report.json',
    ]);
    // A run that never got to its findings has its lines told in no words of Kerckhoffs' either, whatever check.
    expect(retellKerckhoffs([printed[0]!, `error   dockerfile  Dockerfile:3  ARG STRIPE_SECRET_KEY=${stripe}`], [])).toEqual([
      'error   secret-in-repo  .env:1  A secret Kerckhoffs found; its words about it are not shown.',
      'error   dockerfile  Dockerfile:3  Its words are not shown: no report says whether it is about a secret.',
    ]);
  });

  it('is told from what was printed when the report cannot be read, in fixed words only', () => {
    const r = parseKerckhoffs({ code: 1, lines: [`error   secret-in-repo  .env:1  .env:1 holds ${stripe}, and the file is committed.`], report: '{"schema":' });
    expect(r.findings).toMatchObject([{ rule: 'secret-in-repo', file: '.env', line: 1, message: 'Holds a secret. The file is committed. Rotate it, then keep it out of the repository.' }]);
    expect(JSON.stringify(r)).not.toContain(stripe);
  });

  it('gives where each secret is, for Trimates to read and hide, and nothing for a finding about no secret', () => {
    const r = parseKerckhoffs({ code: 1, lines: [], report: JSON.stringify(slipped) });
    expect(r.located).toEqual([
      { file: '.env', line: 1, column: 19, prefix: 'sk_live_', length: 107 },
      { file: '.env', line: 2 },
    ]);
  });
});
