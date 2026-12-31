import { describe, expect, it } from 'vitest';
import { countOf, type Finding, type InspectorResult } from '../inspectors/types.js';
import { PAGE_REASON, partResult, STATIC_REASON } from './proof.js';

const leak: Finding = { rule: 'hardcoded-secret', severity: 'high', file: 'src/config.ts', line: 12, message: 'A key is written into the code.', snippet: 'const key = "sk_…"' };
const contrast: Finding = { rule: 'contrast', severity: 'medium', file: 'GET /orders', message: 'Text is too faint to read.' };

const result = (over: Partial<InspectorResult> = {}): InspectorResult => {
  const findings = over.findings ?? [];
  return { status: findings.length ? 'findings' : 'pass', counts: countOf(findings), findings, ms: 5, raw: [], ...over };
};

describe('partResult', () => {
  it('gives a passing run no findings and nothing it could not test', () => {
    const part = partResult('itten', result());
    expect(part).toEqual({ inspector: 'itten', findings: [] });
    expect('couldntTest' in part).toBe(false);
    expect('partial' in part).toBe(false);
  });

  it('leaves every finding of a static run unproved, saying why', () => {
    const part = partResult('kerckhoffs', result({ findings: [leak, contrast] }));
    expect(part.couldntTest).toBeUndefined();
    expect(part.findings).toEqual([
      { ...leak, inspector: 'kerckhoffs', proof: { state: 'couldnt-test', reason: STATIC_REASON } },
      { ...contrast, inspector: 'kerckhoffs', proof: { state: 'couldnt-test', reason: STATIC_REASON } },
    ]);
  });

  it('keeps every field of a finding as the inspector gave it', () => {
    const given = structuredClone(leak);
    const [found] = partResult('erlang', result({ findings: [given] })).findings;
    const { inspector, proof, ...kept } = found!;
    expect(kept).toEqual(leak);
    expect(inspector).toBe('erlang');
    expect(proof.state).toBe('couldnt-test');
    expect(given).toEqual(leak);
  });

  it("says an errored run could not test anything, in the inspector's own words", () => {
    const part = partResult('erlang', result({ status: 'error', error: 'Erlang could not read its report.' }));
    expect(part).toEqual({ inspector: 'erlang', findings: [], couldntTest: 'Erlang could not read its report.' });
  });

  it('says an errored run could not test anything even when it gives no reason', () => {
    for (const error of [undefined, '', '   ']) {
      const part = partResult('itten', result({ status: 'error', error }));
      expect(part.couldntTest).toMatch(/\S/);
      expect(part.couldntTest).toContain('The design check');
    }
  });

  it('keeps the findings an errored run returned, but none of them proved', () => {
    const part = partResult('kerckhoffs', result({ status: 'error', error: 'Kerckhoffs crashed.', findings: [leak] }));
    expect(part.couldntTest).toBe('Kerckhoffs crashed.');
    expect(part.findings).toEqual([{ ...leak, inspector: 'kerckhoffs', proof: { state: 'couldnt-test', reason: STATIC_REASON } }]);
  });

  it('says a stopped run could not test, and that it was stopped', () => {
    const said = partResult('itten', result({ status: 'error', ended: 'stopped', error: 'Itten was stopped after 1.2s, before it finished.', findings: [contrast] }));
    expect(said.couldntTest).toBe('Itten was stopped after 1.2s, before it finished.');
    expect(said.findings[0]!.proof.state).toBe('couldnt-test');
    const unsaid = partResult('itten', result({ status: 'error', ended: 'stopped' }));
    expect(unsaid.couldntTest).toMatch(/stopped/);
  });

  it('says a timed-out run could not test, and that it ran out of time', () => {
    const said = partResult('erlang', result({ status: 'error', ended: 'timedOut', error: 'Erlang did not finish within 120s and was stopped.' }));
    expect(said.couldntTest).toBe('Erlang did not finish within 120s and was stopped.');
    const unsaid = partResult('erlang', result({ status: 'error', ended: 'timedOut' }));
    expect(unsaid.couldntTest).toMatch(/time/);
    expect(unsaid.couldntTest).not.toBe(partResult('erlang', result({ status: 'error', ended: 'stopped' })).couldntTest);
  });

  it('says a run cut short could not test even if it was not marked an error', () => {
    const part = partResult('kerckhoffs', result({ ended: 'timedOut', findings: [leak] }));
    expect(part.couldntTest).toMatch(/time/);
    expect(part.findings[0]!.proof.state).toBe('couldnt-test');
  });

  it('passes on what a partial run left out', () => {
    const left = 'Files over 1 MB were not read.';
    expect(partResult('kerckhoffs', result({ partial: left })).partial).toBe(left);
    expect(partResult('kerckhoffs', result({ partial: left, findings: [leak] })).partial).toBe(left);
    expect(partResult('kerckhoffs', result({ status: 'error', error: 'Kerckhoffs crashed.', partial: left })).partial).toBe(left);
  });

  it('never proves or disproves a finding, and always says why it could not test', () => {
    const results: InspectorResult[] = [
      result({ findings: [leak] }),
      result({ findings: [leak, contrast], partial: 'Some files were skipped.' }),
      result({ status: 'error', findings: [contrast] }),
      result({ status: 'error', error: '', findings: [leak] }),
      result({ status: 'error', error: 'Gone.', ended: 'stopped', findings: [leak, contrast] }),
      result({ status: 'error', ended: 'timedOut', findings: [contrast] }),
      result({ status: 'pass', findings: [leak] }),
    ];
    for (const inspector of ['itten', 'kerckhoffs', 'erlang'] as const) {
      for (const r of results) {
        const part = partResult(inspector, r);
        expect(part.findings).toHaveLength(r.findings.length);
        for (const f of part.findings) {
          expect(f.inspector).toBe(inspector);
          expect(f.proof.state).toBe('couldnt-test');
          expect(f.proof.state === 'couldnt-test' && f.proof.reason).toMatch(/\S/);
        }
        if (part.couldntTest !== undefined) expect(part.couldntTest).toMatch(/\S/);
      }
    }
  });

  it('gives the static reason in plain words', () => {
    expect(partResult('itten', { status: 'findings', ms: 1, raw: [], counts: { critical: 0, high: 1, medium: 0, low: 0, info: 0 }, findings: [leak] }).findings[0]!.proof).toEqual({ state: 'couldnt-test', reason: PAGE_REASON });
    expect(STATIC_REASON).toMatch(/\S/);
    expect(STATIC_REASON.trim()).toBe(STATIC_REASON);
  });
});
