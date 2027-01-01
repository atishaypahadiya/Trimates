import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { comparedSet, type Left, type Plan, planFor, readBaselines } from './control.js';
import { type FixSteps, fixLoop } from './fix-loop.js';
import { readFinding } from '../inspectors/report.js';
import type { Finding } from '../inspectors/types.js';
import { proveLive, routesProved } from './live-proof.js';

// Real apps recorded on this Mac in the VM's order, with the CLI's own control code and Kerckhoffs 0.7.1: the
// live report and control baseline before any fix, and for each combination of fixes the control's comparison
// and the live report. The fix loop runs on them as it does in a run: the agent's fix for each rule is
// scripted, and each VM answers with what was recorded for the fixes on the checkout then.
type Recorded = { rules: string[]; left: Left[]; skip: string[]; before: unknown; baseline: unknown; states: Record<string, { after: unknown; changes: unknown }> };
const TEXT = (s: string) => s;
// What the static run on this Mac found: each finding of the report that is not only live, as written.
const hostOf = (json: string): Finding[] =>
  (JSON.parse(json).findings as Record<string, unknown>[]).filter((f) => (f.detection as string[]).some((d) => d !== 'live')).map((f) => readFinding({ ...f, message: String(f.message).replace(/ Confirmed live:.*/, '') })!);

async function replay(name: string, fixes: Record<string, string>) {
  const rec = JSON.parse(readFileSync(new URL(`./fixtures/control/${name}.json`, import.meta.url), 'utf8')) as Recorded;
  const before = JSON.stringify(rec.before);
  const proved = proveLive(before, 1, hostOf(before), TEXT, { started: '', ownerOf: () => '' });
  if ('error' in proved) throw new Error(proved.error);
  const own = proved.findings.filter((f) => f.proof.state === 'proved' && rec.rules.includes(f.rule)).map(({ inspector: _i, proof: _p, ...f }) => f);
  const baselines = readBaselines(JSON.stringify(rec.baseline));
  const compared = comparedSet(baselines, rec.left, new Map(), new Set(rec.skip));
  const where = routesProved(before, own, TEXT);
  const plans = own.map((f, i) => planFor(f.rule, where[i], baselines, new Map(), compared));
  for (const p of plans) if (!('owned' in p)) throw new Error(p.why);
  let chain: { id: string; fix: string }[] = [];
  let made: string | undefined;
  let n = 0;
  const all = new Map<string, string>();
  const vms: string[] = [];
  const keyOf = () => [...new Set(chain.map((c) => c.fix))].sort().join('+');
  const steps: FixSteps = {
    async agent(prompt) {
      made = fixes[/^Check: (.+)$/m.exec(prompt)![1]!];
      return { done: true };
    },
    async commit() {
      // A fix already on the checkout changes nothing the second time.
      if (!made || chain.some((c) => c.fix === made)) return { unchanged: true };
      const c = { id: `c${++n}`, fix: made };
      all.set(c.id, c.fix);
      chain.push(c);
      return { commit: c.id };
    },
    async discard() {
      made = undefined;
      return { discarded: true };
    },
    async rebuild(keep) {
      chain = keep.map((id) => ({ id: `c${++n}`, fix: all.get(id)! }));
      for (const c of chain) all.set(c.id, c.fix);
      return { head: chain.at(-1)?.id ?? 'base', tree: keyOf(), kept: chain.map((c) => c.id), dropped: [] };
    },
    async savePatch(commit, label) {
      return { path: `${label}: ${all.get(commit)}` };
    },
    async reprove() {
      const state = rec.states[keyOf()];
      if (!state) throw new Error(`nothing recorded for ${keyOf()}`);
      vms.push(keyOf());
      return { report: JSON.stringify(state.after), exit: 1, tree: keyOf(), control: JSON.stringify(state.changes) };
    },
    tell() {},
  };
  const result = await fixLoop(own, before, TEXT, steps, undefined, plans as Plan[], compared);
  return { ...result, rules: own.map((f) => f.rule), vms, kept: chain.map((c) => c.fix), compared: compared.targets };
}

const fix = (rule: string) => ({ [rule]: 'fix' });

describe('fixes replayed on recorded apps: those that break the app stay open', () => {
  it('keeps auth-rate-limit open when the fix deletes POST /api/login, though / still answers 200', async () => {
    const r = await replay('login-deleted', fix('auth-rate-limit'));
    expect(r.outcomes[0]).toMatchObject({ state: 'open', reason: 'POST /api/login now answers 404 to a sign-in with a wrong password; it answered 401 before the change' });
    expect(r.head).toBeUndefined();
  });

  it('keeps auth-rate-limit open when POST /api/login answers 500 with Retry-After: the probe now sees it, and the route changed', async () => {
    const r = await replay('login-500', fix('auth-rate-limit'));
    expect(r.outcomes[0]).toMatchObject({ state: 'open', reason: 'POST /api/login now answers 500 to a sign-in with a wrong password; it answered 401 before the change' });
    expect(r.head).toBeUndefined();
  });

  it('keeps auth-rate-limit open when POST /api/login answers every sign-in with 429', async () => {
    const r = await replay('login-always-429', fix('auth-rate-limit'));
    expect(r.outcomes[0]).toMatchObject({ state: 'open', reason: 'POST /api/login now answers 429 to a sign-in with a wrong password; it answered 401 before the change' });
  });

  it('keeps csp-missing open when the fix blanks the page, or replaces it by "ok"', async () => {
    expect((await replay('page-blank', fix('csp-missing'))).outcomes[0]).toMatchObject({ state: 'open', reason: 'GET / still answers 200 to an ordinary request, but its page title, number of forms, number of scripts, number of links, whether its body is empty changed' });
    expect((await replay('page-ok', fix('csp-missing'))).outcomes[0]).toMatchObject({ state: 'open', reason: 'GET / still answers 200 to an ordinary request, but its page title, number of forms, number of scripts, number of links changed' });
  });

  it("keeps csp-missing open when the new policy blocks the page's own inline script", async () => {
    expect((await replay('csp-blocks-inline', fix('csp-missing'))).outcomes[0]).toMatchObject({ state: 'open', reason: 'the Content-Security-Policy on GET / now blocks an inline script the page used before (default-src)' });
  });

  it('keeps csp-missing open when its fix also deletes GET /orders, a route no finding is on', async () => {
    const r = await replay('orders-deleted', fix('csp-missing'));
    expect(r.compared).toContain('GET /orders');
    expect(r.outcomes[0]).toMatchObject({ state: 'open', attempts: 3, reason: 'GET /orders now answers 404 to an ordinary request; it answered 200 before the change' });
    expect(r.head).toBeUndefined();
    expect(r.proof).toBe('not-reproved');
  });

  it('blames the CSP fix that deletes GET /orders, not the CORS fix on that route: each is tried alone, and only the CORS fix is kept', async () => {
    const r = await replay('orders-deleted-beside-cors', { 'cors-origin': 'cors', 'csp-missing': 'csp' });
    // The CORS finding is the one seen on GET /orders: nothing says that the line that was read is what answers there.
    expect(r.rules).toEqual(['csp-missing', 'cors-origin']);
    expect(r.vms).toEqual(['cors+csp', 'csp', 'cors']);
    expect(r.outcomes[1]).toMatchObject({ state: 'fixed', checked: { routes: ['GET /orders'], answers: [{ route: 'GET /orders', status: 200, signIn: false }] } });
    expect(r.outcomes[0]).toMatchObject({ state: 'open', reason: 'GET /orders now answers 404 to an ordinary request; it answered 200 before the change' });
    expect(r.outcomes).toHaveLength(2);
    expect(r.kept).toEqual(['cors']);
    expect(r.proof).toBe('proved');
  });

  it("keeps served-dotfiles open when its fix stops serving the page's own script and stylesheet", async () => {
    const r = await replay('static-removed', fix('served-dotfiles'));
    expect(r.compared).not.toContain('GET /.env');
    expect(r.outcomes[0]).toMatchObject({ state: 'open', reason: 'GET / loads a script of its own that now answers 404, and a stylesheet of its own that now answers 404' });
  });

  it('keeps csp-missing open when the inline script moves to a file nothing serves', async () => {
    expect((await replay('script-moved-404', fix('csp-missing'))).outcomes[0]).toMatchObject({ state: 'open', reason: 'GET / loads a script of its own that now answers 404' });
  });
});

describe('fixes replayed on recorded apps: those that leave it working hold', () => {
  it('takes a real limiter, 401 first and 429 later, for fixed', async () => {
    const r = await replay('login-limiter', fix('auth-rate-limit'));
    expect(r.outcomes[0]).toEqual({ state: 'fixed', checked: { routes: ['POST /api/login'], answers: [{ route: 'POST /api/login', status: 401, signIn: true }] } });
    expect(r.proof).toBe('proved');
  });

  it("takes a policy with a nonce on the page's inline script for fixed", async () => {
    expect((await replay('csp-nonce', fix('csp-missing'))).outcomes[0]).toMatchObject({ state: 'fixed' });
  });

  it("takes the inline script moved to a file the app serves, under default-src 'self', for fixed", async () => {
    const r = await replay('script-moved-served', fix('csp-missing'));
    expect(r.outcomes[0]).toEqual({ state: 'fixed', checked: { routes: ['GET /'], answers: [{ route: 'GET /', status: 200, signIn: false }] } });
    expect(r.head).toBeDefined();
    expect(r.proof).toBe('proved');
  });
});
