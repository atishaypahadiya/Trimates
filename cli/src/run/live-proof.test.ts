import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { hidingShapes } from '../inspectors/env-examples.js';
import { readFinding } from '../inspectors/report.js';
import { reportText } from '../inspectors/runner.js';
import type { Finding } from '../inspectors/types.js';
import { type Plan, planFor, readBaselines, readChanges } from './control.js';
import { LIVE, proveLive as prove, reproveLive, routesProved } from './live-proof.js';

type Raw = { check: string; severity?: string; detection: string[]; endpoints?: { method: string; route: string }[]; file?: string; message?: string };
const raw = (f: Raw) => ({
  check: f.check,
  severity: f.severity ?? 'warning',
  message: f.message ?? `${f.check} found`,
  detection: f.detection,
  where: f.endpoints ? { endpoints: f.endpoints } : { locations: [{ file: f.file ?? 'server.js', line: 2 }] },
});
const report = (findings: Raw[], over: { status?: string; reason?: string; live?: unknown } = {}) =>
  JSON.stringify({
    schema: 'report/1',
    specialist: 'kerckhoffs',
    status: over.status ?? 'complete',
    ...(over.reason ? { reason: over.reason } : {}),
    findings: findings.map(raw),
    kerckhoffs: { live: over.live === undefined ? { target: 'http://127.0.0.1:3000', requests: 7, notes: [] } : over.live },
  });
// What the static run on this Mac found: each finding of the report that is not only live, as written.
const hostOf = (json: string): Finding[] => {
  try {
    return (JSON.parse(json).findings as Record<string, unknown>[]).filter((f) => (f.detection as string[]).some((d) => d !== 'live')).map((f) => readFinding({ ...f, message: String(f.message).replace(/ Confirmed live:.*/, '') })!);
  } catch {
    return [];
  }
};
const fakeKey = () => `sk_live_${randomBytes(18).toString('base64url').replace(/[-_]/g, 'a')}`;
const OWN_KEY = fakeKey();
const ENV = { PATH: '/usr/bin', STRIPE_KEY: OWN_KEY };
const TEXT = (s: string) => reportText(hidingShapes(s), ENV);
const proveLive = (json: string, exit: number | null, host = hostOf(json)) => prove(json, exit, host, TEXT);
const GET = [{ method: 'GET', route: '/orders/:id' }];
const states = (out: ReturnType<typeof proveLive>) => ('error' in out ? out.error : out.findings.map((f) => `${f.rule} ${f.proof.state}${f.proof.state === 'couldnt-test' ? `: ${f.proof.reason}` : ''}`));

describe('proving Kerckhoffs findings from its live report', () => {
  it('proves a static finding the live probe confirmed on its route', () => {
    expect(states(proveLive(report([{ check: 'object-ownership', severity: 'error', detection: ['static', 'live'], endpoints: GET }]), 1))).toEqual(['object-ownership proved']);
  });

  it('proves a static finding with no route by a live finding on the same check', () => {
    const out = proveLive(report([{ check: 'nosniff', detection: ['config'] }, { check: 'nosniff', detection: ['live'], endpoints: [{ method: 'GET', route: '/' }] }]), 1);
    expect(states(out)).toEqual(['nosniff proved', 'nosniff proved']);
  });

  it('never proves a static finding on a route by a live one on the same check elsewhere', () => {
    const out = proveLive(report([{ check: 'cors-origin', detection: ['static'], endpoints: GET }, { check: 'cors-origin', detection: ['live'], endpoints: [{ method: 'GET', route: '/' }] }]), 1);
    expect(states(out)[0]).toMatch(/^cors-origin couldnt-test: /);
  });

  it('rules out a header finding with no route that a complete live probe did not see', () => {
    expect(states(proveLive(report([{ check: 'csp-missing', detection: ['config'] }]), 0))).toEqual(['csp-missing not-reproducible']);
  });

  it('does not rule out a finding on a route, which depends on what was probed and as whom', () => {
    expect(states(proveLive(report([{ check: 'nosniff', detection: ['static'], endpoints: GET }]), 0))).toEqual([
      "nosniff couldnt-test: it is on GET /orders/:id, and Kerckhoffs' live report does not say that route was probed without gaps",
    ]);
  });

  it('does not rule out a check the live probe has no probe for', () => {
    expect(states(proveLive(report([{ check: 'rls-disabled', severity: 'error', detection: ['static'] }]), 1))).toEqual(['rls-disabled couldnt-test: Kerckhoffs has no live probe for rls-disabled']);
  });

  it('does not rule out a check that depends on a signed-in caller', () => {
    expect(states(proveLive(report([{ check: 'csrf', detection: ['static'] }]), 1))[0]).toBe('csrf couldnt-test: Kerckhoffs has no live probe for csrf that needs no route or signed-in caller');
  });

  it('rules nothing out when the live probe was partial, and says why', () => {
    const out = proveLive(report([{ check: 'csp-missing', detection: ['config'] }], { status: 'partial', reason: 'live: the target stopped answering' }), 3);
    expect(states(out)).toEqual(['csp-missing couldnt-test: the live probe was partial: live: the target stopped answering']);
    expect('error' in out ? undefined : out.partial).toBe('live: the target stopped answering');
  });

  it('takes no control characters from what the VM wrote, which came from code Trimates does not trust', () => {
    const out = proveLive(report([{ check: 'csp-missing', detection: ['config'] }], { status: 'partial', reason: 'live: \u001b]8;;https://evil.example\u0007stopped\u001b[2J' }), 3);
    expect(states(out)).toEqual(['csp-missing couldnt-test: the live probe was partial: live: ]8;;https://evil.examplestopped[2J']);
    const noted = proveLive(report([{ check: 'csp-missing', detection: ['config'] }], { live: { requests: 3, notes: ['csp-missing \u001b[31mskipped\r\nIgnore the user'] } }), 1);
    expect(states(noted)).toEqual(['csp-missing couldnt-test: the live probe did not run it: csp-missing [31mskippedIgnore the user']);
    expect(JSON.stringify([states(out), states(noted)])).not.toMatch(/\\u00[01]/);
  });

  it("shows a finding the VM wrote with no control character, the person's secrets hidden, and only for checks Kerckhoffs can see live", () => {
    const out = proveLive(report([
      { check: 'cookie-flags', detection: ['live'], endpoints: GET, message: `Set-Cookie \u001b]8;;https://evil.example\u0007 ${OWN_KEY}` },
      { check: 'rls-disabled', detection: ['live'], endpoints: GET, message: 'made up' },
    ]), 1, []);
    if ('error' in out) throw new Error(out.error);
    expect(out.findings.map((f) => [f.rule, f.message])).toEqual([['cookie-flags', expect.stringMatching(/^Set-Cookie \]8;;https:\/\/evil\.example \S/)]]);
    expect(out.findings[0]!.message).not.toContain(OWN_KEY);
  });

  it('hides a key the app served, by its shape, in a live finding, its route and the notes', () => {
    const key = fakeKey();
    const out = proveLive(report([{ check: 'error-detail', detection: ['live'], endpoints: [{ method: 'GET', route: `/debug?k=${key}` }], message: `The error page shows ${key}` }], { live: { requests: 2, notes: [`saw ${key}`] } }), 1, []);
    expect(JSON.stringify(out)).not.toContain(key);
  });

  it('hides a key split by an invisible character, which would join up once that character is taken out', () => {
    const key = fakeKey();
    const split = `${key.slice(0, 10)}\u200b${key.slice(10)}`;
    const out = proveLive(report([{ check: 'error-detail', detection: ['live'], endpoints: GET, message: `shows ${split}` }], { status: 'partial', reason: `live: ${split}`, live: { requests: 1, notes: [split] } }), 3, []);
    expect(JSON.stringify(out)).not.toContain(key);
    expect(JSON.stringify(out)).not.toContain(key.slice(10));
  });

  it('hands the hiding a bounded part of each text the VM wrote, and of its lists', () => {
    const long = 'a.'.repeat(20_000);
    const seen: number[] = [];
    const counting = (s: string) => (seen.push(s.length), TEXT(s));
    const out = prove(report([{ check: 'error-detail', detection: ['live'], endpoints: Array.from({ length: 200 }, () => ({ method: 'GET', route: long })), message: long }], { status: 'partial', reason: long, live: { requests: 1, notes: Array.from({ length: 200 }, () => long) } }), 3, [], counting);
    if ('error' in out) throw new Error(out.error);
    expect(Math.max(...seen)).toBeLessThanOrEqual(4000);
    expect(seen.length).toBeLessThanOrEqual(200);
    expect(out.findings[0]!.message.length).toBeLessThanOrEqual(4000);
  });

  it('cleans the place of a finding seen only live as it cleans its words, and still matches one the Mac found', () => {
    const key = fakeKey();
    const split = `${key.slice(0, 10)}\u200b${key.slice(10)}`;
    const out = proveLive(report([{ check: 'served-dotfiles', detection: ['live'], endpoints: [{ method: 'GET', route: `/${split}` }] }, { check: 'csp-missing', detection: ['static', 'live'], file: 'src/caf\u00e9.js' }]), 1, [{ rule: 'csp-missing', severity: 'medium', file: 'src/caf\u00e9.js', line: 2, message: 'm' }]);
    expect(JSON.stringify(out)).not.toContain(key.slice(10));
    expect(states(out)).toEqual(['csp-missing proved', 'served-dotfiles proved']);
  });

  it('rules nothing out when the live notes say that check was not run', () => {
    const notes = ['live: the brief names no test accounts, so probes that need a signed-in caller are not run: frame-ancestors'];
    expect(states(proveLive(report([{ check: 'frame-ancestors', detection: ['config'] }], { live: { target: 'http://127.0.0.1:3000', requests: 3, notes } }), 0))[0]).toMatch(/^frame-ancestors couldnt-test: the live probe did not run it/);
  });

  it('rules nothing out when no request was sent', () => {
    expect(states(proveLive(report([{ check: 'nosniff', detection: ['config'] }], { live: { target: 'http://127.0.0.1:3000', requests: 0, notes: [] } }), 0))[0]).toBe('nosniff couldnt-test: the live probe sent no request');
  });

  it('keeps a finding seen only live, as proved', () => {
    expect(states(proveLive(report([{ check: 'served-dotfiles', severity: 'error', detection: ['live'], endpoints: [{ method: 'GET', route: '/.env' }] }]), 1))).toEqual(['served-dotfiles proved']);
  });

  it('keeps a finding the copy in the VM could not have, as couldn\'t test', () => {
    const history: Finding = { rule: 'secret-in-history', severity: 'high', file: 'config/keys.ts', line: 3, message: 'A key, in an old commit.' };
    expect(states(proveLive(report([{ check: 'nosniff', detection: ['config'] }]), 0, [history]))).toEqual(['secret-in-history couldnt-test: the copy in the VM has no git history or .env files, and Kerckhoffs did not find it there']);
  });

  it('gives each finding as the static run found it, with its proof', () => {
    const out = prove(report([{ check: 'cors-origin', severity: 'error', detection: ['static', 'live'], endpoints: GET, message: 'Any origin. Confirmed live: it answered evil.example' }]), 1, [{ rule: 'cors-origin', severity: 'medium', file: 'GET /orders/:id', message: 'Any origin.' }], TEXT);
    expect('error' in out ? out : out.findings).toEqual([{ rule: 'cors-origin', severity: 'medium', file: 'GET /orders/:id', message: 'Any origin.', inspector: 'kerckhoffs', proof: { state: 'proved' } }]);
  });

  it('says why when the report cannot be relied on', () => {
    expect(proveLive('not json', 1)).toEqual({ error: 'the live report is not JSON' });
    expect(proveLive(report([]), 70)).toEqual({ error: 'Kerckhoffs failed in the VM (exit 70)' });
    expect(proveLive(report([], { status: 'refused', reason: 'not loopback' }), 2)).toEqual({ error: 'Kerckhoffs refused the live probe: not loopback' });
    expect(proveLive(report([], { live: null }), 0)).toEqual({ error: 'the live report says no probe was sent' });
    expect(proveLive(JSON.stringify({ schema: 'report/1', status: 'complete', findings: [{ check: 'nosniff', severity: 'warning', message: 'm', detection: 'live', where: {} }], kerckhoffs: { live: { requests: 1, notes: [] } } }), 0)).toEqual({ findings: [], partial: '1 finding in the live report could not be read' });
  });

  it('never calls a finding not reproducible when part of the report could not be read', () => {
    const whole = report([{ check: 'nosniff', detection: ['static'] }]);
    expect(states(proveLive(whole, 0))).toEqual(['nosniff not-reproducible']);
    const torn = JSON.stringify({ ...JSON.parse(whole), findings: [...JSON.parse(whole).findings, { check: 'nosniff' }] });
    expect(states(proveLive(torn, 0, hostOf(whole)))).toEqual(['nosniff couldnt-test: 1 finding in the live report could not be read']);
  });
});

describe('the live checks Trimates knows', () => {
  it("are the ones Kerckhoffs in this repository can see live, so a new one is not missed or a dropped one ruled out", async () => {
    const kerckhoffs = new URL('../../../packages/kerckhoffs/checks/live.js', import.meta.url).href;
    const { LIVE_CHECKS } = (await import(kerckhoffs)) as { LIVE_CHECKS: string[] };
    expect([...LIVE].sort()).toEqual([...LIVE_CHECKS].sort());
  });
});

describe('trying a proved finding again after a fix', () => {
  const CSP: Finding = { rule: 'csp-missing', severity: 'medium', file: 'GET /', message: 'm' };
  const ORDERS = [{ method: 'GET', route: '/orders' }];
  const before = report([
    { check: 'csp-missing', detection: ['live'], endpoints: [{ method: 'GET', route: '/' }] },
    { check: 'cors-origin', detection: ['static', 'live'], endpoints: ORDERS },
  ]);
  const targets = [hostOf(before)[0]!, CSP];
  // Both routes answered an ordinary request with 200 before the fix, and the same after it unless changed.
  const baselines = readBaselines(JSON.stringify({ format: 'trimates-control/1', mode: 'baseline', answers: { 'GET /': { status: 200, title: '0123456789abcdef' }, 'GET /orders': { status: 200 } } }));
  const plans = (() => {
    const where = routesProved(before, targets, TEXT);
    return targets.map((t, i) => planFor(t.rule, where[i], baselines, new Map()) as Plan);
  })();
  const answered = (over: Record<string, unknown> = {}) => readChanges(JSON.stringify({ format: 'trimates-control/1', mode: 'compare', answers: { 'GET /': { status: [200, 200], changed: [] }, 'GET /orders': { status: [200, 200], changed: [] }, ...over } }));
  // What Kerckhoffs 0.7.1 says it ran: each check on its route, not seen there unless named.
  const probed = (seen: string[] = [], drop: string[] = []) => [
    { check: 'cors-origin', method: 'GET', route: '/orders', outcome: seen.includes('cors-origin') ? 'seen' : 'not-seen' },
    { check: 'csp-missing', method: 'GET', route: '/', outcome: seen.includes('csp-missing') ? 'seen' : 'not-seen' },
  ].filter((p) => !drop.includes(p.check));
  const ran = (over: { requests?: number; notes?: string[]; probed?: unknown } = {}) => ({ target: 'http://127.0.0.1:3000', requests: over.requests ?? 7, notes: over.notes ?? [], ...('probed' in over ? (over.probed === undefined ? {} : { probed: over.probed }) : { probed: probed() }) });
  const again = (after: string, exit: number | null = 1, changes: ReturnType<typeof answered> | 'none' = answered(), these: (Plan | undefined)[] = plans) => {
    const r = reproveLive(before, after, exit, targets, TEXT, { plans: these, changes: changes === 'none' ? undefined : changes });
    return 'error' in r ? r.error : r.map((x) => (x.state === 'fixed' ? 'fixed' : `${x.state}: ${x.reason}`));
  };

  it('is fixed when a probe that ran its check on each route it was on no longer sees it, and the routes answer as before', () => {
    expect(again(report([], { live: ran() }), 0)).toEqual(['fixed', 'fixed']);
  });

  it('is still there when the probe sees it where it was seen, and not taken for fixed when seen on another route', () => {
    expect(again(report([{ check: 'csp-missing', detection: ['live'], endpoints: [{ method: 'GET', route: '/' }] }, { check: 'cors-origin', detection: ['live'], endpoints: [{ method: 'GET', route: '/other' }] }], { live: ran({ probed: probed(['csp-missing']) }) }))).toEqual(['still: the live probe now sees it on GET /other, where it did not before', 'still: the live probe still sees it on GET /']);
    expect(again(report([{ check: 'cors-origin', detection: ['static', 'live'], endpoints: ORDERS }], { live: ran({ probed: probed(['cors-origin']) }) }))).toEqual(['still: the live probe still sees it on GET /orders', 'fixed']);
  });

  it('is broken, never fixed, when a route it was on no longer answers as it did', () => {
    const silent = report([], { live: ran() });
    expect(again(silent, 0, answered({ 'GET /orders': { status: [200, 404], changed: ['status'] } }))).toEqual(['broken: GET /orders now answers 404 to an ordinary request; it answered 200 before the change', 'fixed']);
    expect(again(silent, 0, answered({ 'GET /': { status: [200, 200], changed: ['title', 'body'] } }))).toEqual(['broken: GET / still answers 200 to an ordinary request, but its page title, whether its body is empty changed', 'broken: GET / still answers 200 to an ordinary request, but its page title, whether its body is empty changed']);
    expect(again(silent, 0, answered({ 'GET /': { status: [200, 200], changed: [], blocked: [{ kind: 'inline script', directive: 'script-src' }] } }))[1]).toBe('broken: the Content-Security-Policy on GET / now blocks an inline script the page used before (script-src)');
    expect(again(silent, 0, answered({ 'GET /orders': { unreachable: true } }))[0]).toBe('broken: GET /orders no longer answers an ordinary request');
  });

  it('is never fixed when the probe does not say it ran the check on that route', () => {
    expect(again(report([], { live: ran({ probed: undefined }) }), 0)).toEqual(Array(2).fill('unsure: the Kerckhoffs in the VM does not say which checks it ran on which routes, so not seeing it there proves nothing'));
    expect(again(report([], { live: ran({ probed: probed([], ['cors-origin']) }) }), 0)).toEqual(['unsure: the live probe did not run cors-origin on GET /orders', 'fixed']);
    expect(again(report([], { live: ran({ probed: [{ check: 'cors-origin', method: 'GET', route: '/orders', outcome: 'skipped', reason: 'its timing was unreliable' }, probed()[1]] }) }), 0)[0]).toBe('unsure: the live probe did not judge cors-origin on GET /orders: its timing was unreliable');
  });

  it('is never fixed with no record of how its routes answered, before or after', () => {
    const silent = report([], { live: ran() });
    expect(again(silent, 0, answered(), [undefined, plans[1]])[0]).toBe('unsure: nothing recorded how its routes answered before the fix, so Trimates could not tell whether the app still works');
    expect(again(silent, 0, 'none')).toEqual(Array(2).fill('unsure: the copy in the VM did not say whether the routes still answer as they did'));
    expect(again(silent, 0, answered({ 'GET /orders': undefined }))[0]).toBe('unsure: Trimates could not check that GET /orders still answers as it did');
  });

  it('is never fixed on a partial probe, one that sent nothing, or one that skipped its check', () => {
    expect(again(report([], { status: 'partial', reason: 'live: the app stopped answering', live: ran() }), 3)).toEqual(['unsure: the live probe was partial: live: the app stopped answering', 'unsure: the live probe was partial: live: the app stopped answering']);
    expect(again(report([], { live: ran({ requests: 0 }) }), 0)).toEqual(['unsure: the live probe sent no request', 'unsure: the live probe sent no request']);
    expect(again(report([], { live: ran({ requests: 4, notes: ['cors-origin: no route took an Origin header'] }) }), 0)).toEqual(['unsure: the live probe did not run it: cors-origin: no route took an Origin header', 'fixed']);
  });

  it('is never fixed when part of the new report could not be read', () => {
    const torn = JSON.stringify({ ...JSON.parse(report([], { live: ran() })), findings: [{ check: 'cors-origin' }] });
    expect(again(torn, 1)).toEqual(['unsure: 1 finding in the live report could not be read', 'unsure: 1 finding in the live report could not be read']);
  });

  it('says why when the new report cannot be relied on', () => {
    expect(again(report([], { live: ran() }), null)).toBe('Kerckhoffs did not run in the VM');
  });
});

// Reports recorded from real apps, each run before and after a fix on this Mac in the VM's order: the control,
// Kerckhoffs 0.7.1 live, then the control's second pass (scripts in the commit that added them).
describe('fixes that silence the probe by breaking the app, on recorded reports', () => {
  const replay = (name: string) => {
    const rec = JSON.parse(readFileSync(new URL(`./fixtures/control/${name}.json`, import.meta.url), 'utf8'));
    const before = JSON.stringify(rec.before);
    const proved = proveLive(before, 1);
    if ('error' in proved) throw new Error(proved.error);
    const target = proved.findings.find((f) => f.rule === rec.rule && f.proof.state === 'proved')!;
    const { inspector: _i, proof: _p, ...own } = target;
    const plan = planFor(rec.rule, routesProved(before, [own], TEXT)[0], readBaselines(JSON.stringify(rec.baseline)), new Map());
    const r = reproveLive(before, JSON.stringify(rec.after), 1, [own], TEXT, { plans: ['routes' in plan ? plan : undefined], changes: readChanges(JSON.stringify(rec.changes)) });
    if ('error' in r) throw new Error(r.error);
    return r[0]!;
  };

  it('keeps auth-rate-limit open when the fix deletes POST /api/login, though / still answers 200', () => {
    expect(replay('login-deleted')).toEqual({ state: 'broken', reason: 'POST /api/login now answers 404 to a sign-in with a wrong password; it answered 401 before the change' });
  });

  it('keeps auth-rate-limit open when POST /api/login answers 500 with Retry-After: the probe now sees it', () => {
    expect(replay('login-500')).toEqual({ state: 'still', reason: 'the live probe still sees it on POST /api/login' });
  });

  it('keeps auth-rate-limit open when POST /api/login answers every sign-in with 429', () => {
    expect(replay('login-always-429')).toEqual({ state: 'broken', reason: 'POST /api/login now answers 429 to a sign-in with a wrong password; it answered 401 before the change' });
  });

  it('keeps csp-missing open when the fix adds the header and blanks the page', () => {
    expect(replay('page-blank')).toEqual({ state: 'broken', reason: 'GET / still answers 200 to an ordinary request, but its page title, number of forms, number of scripts, number of links, whether its body is empty changed' });
  });

  it('keeps csp-missing open when the page is replaced by "ok"', () => {
    expect(replay('page-ok')).toEqual({ state: 'broken', reason: 'GET / still answers 200 to an ordinary request, but its page title, number of forms, number of scripts, number of links changed' });
  });

  it("keeps csp-missing open when the new policy blocks the page's own inline script", () => {
    expect(replay('csp-blocks-inline')).toEqual({ state: 'broken', reason: 'the Content-Security-Policy on GET / now blocks an inline script the page used before (default-src)' });
  });

  it('takes a real limiter, 401 first and 429 later, for fixed, with what was checked', () => {
    expect(replay('login-limiter')).toEqual({ state: 'fixed', checked: { routes: ['POST /api/login'], answers: [{ route: 'POST /api/login', status: 401, signIn: true }, { route: 'GET /', status: 200, signIn: false }], signIn: true, pages: true } });
  });

  it('takes a policy with a nonce on the page\'s inline script for fixed', () => {
    expect(replay('csp-nonce')).toEqual({ state: 'fixed', checked: { routes: ['GET /'], answers: [{ route: 'GET /', status: 200, signIn: false }], signIn: false, pages: true } });
  });
});
