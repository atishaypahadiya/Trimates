import { expect, it } from 'vitest';
import { readFinding, whyOnce } from './report.js';

it('says a reason that several live checks share once, and leaves every other reason as it is', () => {
  const late = 'no usable answer (no complete answer in 10 s), so it is not judged';
  expect(whyOnce(`2 routes were left; live served-dotfiles GET /.git/HEAD: ${late}; live GET /: ${late}; live cors-origin /sign: answered 500`)).toBe(`2 routes were left; 2 live checks, served-dotfiles GET /.git/HEAD among them: ${late}; live cors-origin /sign: answered 500`);
  expect(whyOnce('a: b; a: b; c')).toBe('a: b; c');
  expect(whyOnce(undefined)).toBeUndefined();
});

it('takes the kind of harm a report names, and no other word', () => {
  const read = (harm: unknown) => readFinding({ specialist: 'kerckhoffs', check: 'ssrf', severity: 'error', message: 'm', where: { locations: [{ file: 'a.js', line: 2 }] }, kerckhoffs: { harm } })?.harm;
  expect(['data', 'down', 'money', 'slower', 'practice', 'none'].map(read)).toEqual(['data', 'down', 'money', 'slower', 'practice', 'none']);
  expect([read('terrible'), read(['data']), read(undefined)]).toEqual([undefined, undefined, undefined]);
});

it('takes the project a report is about from its fingerprint, unless that names the file it stands in', () => {
  const read = (fingerprint: unknown) => readFinding({ specialist: 'kerckhoffs', check: 'nosniff', fingerprint, severity: 'error', message: 'm', where: { locations: [{ file: 'examples/a.js', line: 2 }] } })?.project;
  expect(['nosniff|.', 'csp-missing|<project>', 'nosniff|apps/web#1'].map(read)).toEqual(['.', '.', 'apps/web']);
  expect(['auth-rate-limit|.|examples/a.js|POST /login', 'sql|examples/a.js', 'csp|GET /', 'nosniff', undefined].map(read)).toEqual([undefined, undefined, undefined, undefined, undefined]);
});
