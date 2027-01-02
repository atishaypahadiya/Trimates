import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { readFinding, readReport } from '../inspectors/report.js';
import type { Finding } from '../inspectors/types.js';
import { planOf } from '../tools/locks.js';
import { comparedSet, type Plan } from './control.js';
import { type FixSteps, fixLoop, type ReadFinding, RETRY } from './fix-loop.js';
import { type HandedFinding, readHanded, writeHanded } from './handed.js';
import { proveLive, reproveLive, routesProved, seenLive } from './live-proof.js';
import { oneOf, withFixes } from './one-of.js';
import { findingKey, readRecord, recordedFindings, reuseProof, type RunRecord, writeRecord } from './record.js';
import { linesSince } from './worktree.js';
import type { PartResult, ProvedFinding } from './types.js';

// Two reports of one check on one line are two problems, and what becomes of one says nothing of the other.

const TEXT = (s: string) => s;
type Raw = Record<string, unknown> & { where: { locations?: object[]; endpoints?: { method: string; route: string }[] } };
const raw = (route: string, line = 5, over: object = {}): Raw => {
  const [method, path] = route.split(' ') as [string, string];
  return { schema: 'finding/1', specialist: 'kerckhoffs', check: 'ssrf', severity: 'error', fingerprint: `ssrf|s.js|${route}`, message: `${route} fetches an address the caller picks.`, detection: ['static'], where: { locations: [{ file: 's.js', line }], endpoints: [{ method, route: path }] }, ...over };
};
const seenLiveIn = (f: Raw): Raw => ({ ...f, detection: ['static', 'live'] });
const report = (findings: object[], probed: object[] = []) => JSON.stringify({ schema: 'report/1', specialist: 'kerckhoffs', status: 'complete', findings, kerckhoffs: { live: { target: 'http://127.0.0.1:3000', requests: 9, notes: [], probed } } });
const asRead = (...all: Raw[]) => (readReport(report(all)) as { findings: Finding[] }).findings;
const scope = { started: '', ownerOf: () => '' };
const A = raw('POST /a');
const B = raw('GET /b');
const proofs = (all: Raw[], host = asRead(A, B)) => (proveLive(report(all), 1, host, TEXT, scope) as { findings: ProvedFinding[] }).findings;

describe('the proof on the copy', () => {
  it('is of the one that was seen, whichever of the two it is', () => {
    expect(proofs([seenLiveIn(A), B]).map((f) => f.proof.state)).toEqual(['proved', 'couldnt-test']);
    expect(proofs([A, seenLiveIn(B)]).map((f) => f.proof.state)).toEqual(['couldnt-test', 'proved']);
  });
  it('from a sighting of its own goes to the one on that route, and to neither where no route tells', () => {
    const sighting = (route: string) => ({ ...raw(route), fingerprint: `ssrf|live|${route}`, detection: ['live'] });
    expect(proofs([A, B, sighting('GET /b')]).map((f) => f.proof.state)).toEqual(['couldnt-test', 'proved']);
    const other = proofs([A, B, sighting('GET /c')]);
    expect(other.map((f) => [f.proof.state, f.routes?.[0]])).toEqual([['couldnt-test', 'POST /a'], ['couldnt-test', 'GET /b'], ['proved', 'GET /c']]);
  });
  it('is not lost where the probe saw one with the same fingerprint by itself and told it first', () => {
    const alone = { ...raw('GET /c'), fingerprint: A.fingerprint, detection: ['live'] };
    expect(proofs([alone, seenLiveIn(A), B]).filter((f) => f.routes?.[0] !== 'GET /c').map((f) => [f.routes?.[0], f.proof.state])).toEqual([['POST /a', 'proved'], ['GET /b', 'couldnt-test']]);
  });
  it('is left open where nothing tells the two apart', () => {
    const none = { fingerprint: undefined };
    const host = asRead(raw('POST /a', 5, none), raw('GET /b', 5, none));
    expect(proofs([seenLiveIn(raw('POST /a', 5, none)), raw('GET /b', 5, none)], host).filter((f) => f.proof.state === 'proved' && f.routes?.[0] === 'GET /b')).toEqual([]);
  });
  it('of a report that stands alone on its line is found by the line, as before', () => {
    expect(proofs([seenLiveIn({ ...A, fingerprint: 'another' })], asRead(A)).map((f) => f.proof.state)).toEqual(['proved']);
  });
});

describe('the check after a fix', () => {
  const before = report([seenLiveIn(A), seenLiveIn(B)]);
  const targets = asRead(A, B);
  it('asks each on its own route', () => {
    expect(routesProved(before, targets, TEXT)).toEqual([['POST /a'], ['GET /b']]);
    expect(seenLive(before, targets, TEXT).map((s) => s?.where)).toEqual([['POST /a'], ['GET /b']]);
  });
  it('calls the one still open open, whichever was mended', () => {
    const states = (left: Raw, gone: Raw) => {
      const probed = [left, gone].map((f) => ({ check: 'ssrf', method: f.where.endpoints![0]!.method, route: f.where.endpoints![0]!.route, outcome: f === left ? 'seen' : 'not-seen' }));
      const plans = routesProved(before, targets, TEXT).map((routes) => ({ routes: routes!, owned: [], signIns: [] }) as Plan);
      return (reproveLive(before, report([seenLiveIn(left)], probed), 1, targets, TEXT, { plans, changes: {} }) as { state: string }[]).map((r) => r.state);
    };
    expect(states(B, A)).toEqual(['fixed', 'still']);
    expect(states(A, B)).toEqual(['still', 'fixed']);
  });
});

const LOAD = (over: Partial<ReadFinding> = {}): ReadFinding => ({ inspector: 'erlang', rule: 'no-timeout', severity: 'medium', file: 'lib/mail.js', line: 7, message: 'fetch in send has no deadline.', print: 'a'.repeat(16), ...over });
const asProved = (f: ReadFinding, over: Partial<ProvedFinding> = {}): ProvedFinding => ({ ...f, proof: { state: 'couldnt-test', reason: 'read' }, ...over });

describe('a fix found by reading', () => {
  it('goes to the report it was made for, and not to the one beside it', () => {
    const one = asProved(LOAD());
    const two = asProved(LOAD({ print: `${'a'.repeat(16)}|2` }));
    const fix = { state: 'open' as const, attempts: 1, reason: 'x' };
    expect(withFixes([one, two], [{ ...two, fix }]).map((f) => f.fix)).toEqual([undefined, fix]);
  });
  it('goes to neither where nothing tells them apart', () => {
    const same = asProved(LOAD({ print: undefined }));
    expect(withFixes([same, { ...same }], [{ ...same, fix: { state: 'open', attempts: 1, reason: 'x' } }]).map((f) => f.fix)).toEqual([undefined, undefined]);
  });
});

// One commit is tried for the first of the findings; what the code then holds is the test's own.
const BASELINES = { 'GET /': { status: 200 } };
const COMPARED = comparedSet(BASELINES, [], new Map(), new Set());
async function afterOne(target: ReadFinding, all: ReadFinding[], left: ReadFinding[], was?: (file: string, line: number) => number | undefined) {
  let n = 0;
  let chain: string[] = [];
  const why: string[] = [];
  const steps: FixSteps = {
    agent: async () => ({ error: 'no model here', stop: true }),
    ready: async () => ({ applied: true }),
    read: async () => (chain.length ? { found: left, ...(was ? { was } : {}) } : { found: all }),
    commit: async () => (chain.push(`c${++n}`), { commit: chain.at(-1)! }),
    discard: async () => ({ discarded: true }),
    rebuild: async (keep) => ((chain = [...keep]), { head: chain.at(-1) ?? 'base', tree: `t${chain.join()}`, kept: chain, dropped: [] }),
    savePatch: async () => ({ path: '/p' }),
    reprove: async () => ({ report: report([]), exit: 0, tree: `t${chain.join()}`, control: JSON.stringify({ format: 'trimates-control/1', mode: 'compare', answers: { 'GET /': { status: [200, 200], changed: [] } } }) }),
    gaveUp: (_, reason) => void why.push(reason),
    tell() {},
  };
  const { state } = (await fixLoop([], report([]), TEXT, steps, undefined, [], COMPARED, undefined, { reading: [{ ...target, ready: [{ create: 'x.js', content: '' }] }] })).outcomes[0]!;
  return { state, reason: why[0] };
}

describe('after a fix that was only read', () => {
  const first = LOAD({ line: 7, message: 'fetch in send has no deadline.' });
  const second = LOAD({ line: 20, print: `${'a'.repeat(16)}|2` });
  const third = LOAD({ line: 30, print: 'b'.repeat(16), message: 'axios in post has no deadline.' });
  it('the one it was for is fixed when it is the one gone', async () => {
    expect(await afterOne(first, [first, second], [{ ...second, line: 21, print: first.print! }], (_, l) => l - 1)).toMatchObject({ state: 'fixed' });
    expect(await afterOne(second, [first, second], [first], (_, l) => l)).toMatchObject({ state: 'fixed' });
    expect(await afterOne(first, [first, third], [third])).toMatchObject({ state: 'fixed' });
  });
  it('it is not fixed when another went and it stands, though the number fits', async () => {
    expect(await afterOne(first, [first, second], [first], (_, l) => l)).toMatchObject({ state: 'open', reason: RETRY.read });
    expect(await afterOne(second, [first, second], [{ ...second, line: 19, print: first.print! }], (_, l) => l + 1)).toMatchObject({ state: 'open', reason: RETRY.read });
    expect(await afterOne(first, [first, third], [first])).toMatchObject({ state: 'open', reason: RETRY.read });
  });
  it('it is not fixed where two alike stood and nothing tells which is left', async () => {
    expect(await afterOne(first, [first, second], [first])).toMatchObject({ state: 'open', reason: RETRY.which });
    const beside = { ...second, line: 7 };
    expect(await afterOne(first, [first, beside], [first], () => undefined)).toMatchObject({ state: 'open', reason: RETRY.which });
  });
  it('tells which is left also where the one to mend is worded otherwise than both readings', async () => {
    const worded = { ...first, message: 'Said otherwise.' };
    expect(await afterOne(worded, [first, third], [third])).toMatchObject({ state: 'fixed' });
    expect(await afterOne(worded, [first, third], [first])).toMatchObject({ state: 'open', reason: RETRY.read });
  });
});

const record = (findings: RunRecord['findings']): RunRecord => ({ version: 1, id: 'abcdefgh', folder: '/p', repo: '/p', head: 'a'.repeat(40), inspectors: ['kerckhoffs'], fix: false, phase: 'prove', state: 'stopped', pid: 1, startedAt: '2026-12-20T10:00:00.000Z', updatedAt: '2026-12-20T10:01:00.000Z', proved: true, findings });
const temps: string[] = [];
const temp = () => {
  const d = realpathSync(mkdtempSync(join(tmpdir(), 'trimates-one-of-')));
  temps.push(d);
  return d;
};
afterAll(() => {
  for (const d of temps) rmSync(d, { recursive: true, force: true });
});

describe('a continued run', () => {
  const part = (findings: Finding[]) => ({ inspector: 'kerckhoffs', findings: findings.map((f) => ({ ...f, inspector: 'kerckhoffs', proof: { state: 'couldnt-test', reason: 'x' } })) }) as unknown as PartResult;
  it('takes for each report its own proof and where it was seen, in whatever order they come', () => {
    const [a, b] = asRead(A, B) as [Finding, Finding];
    expect(findingKey(a)).not.toBe(findingKey(b));
    const proved = { ...part([a, b]), findings: part([a, b]).findings.map((f, i) => (i ? { ...f, proof: { state: 'proved' as const } } : f)) };
    const home = temp();
    expect(writeRecord(home, record(recordedFindings([proved], (f) => (f.routes?.[0] === 'GET /b' ? { seen: { where: ['GET /b'], seen: ['GET /b'] } } : undefined))), {})).toBeUndefined();
    const back = readRecord(home, 'abcdefgh') as RunRecord;
    const r = reuseProof(part([b, a]), back, false) as { part: PartResult; seen: unknown[] };
    expect(r.part.findings.map((f) => [f.routes?.[0], f.proof.state])).toEqual([['GET /b', 'proved'], ['POST /a', 'couldnt-test']]);
    expect(r.seen).toEqual([{ where: ['GET /b'], seen: ['GET /b'] }, undefined]);
  });
  it('takes the proof of an older Trimates that said the same in other words, and shows it in the words of now', () => {
    const now = part(asRead(A, B));
    const older = now.findings.map((f, i) => ({ ...f, message: `Said otherwise, ${i}.`, ...(i ? { proof: { state: 'proved' as const } } : {}) }));
    const r = reuseProof(now, record(recordedFindings([{ ...now, findings: older }], () => undefined)), false) as { part: PartResult };
    expect(r.part.findings.map((f) => [f.routes?.[0], f.proof.state, f.message])).toEqual(now.findings.map((f, i) => [f.routes?.[0], i ? 'proved' : 'couldnt-test', f.message]));
  });
  it('proves again what an older record holds, which did not keep what tells two apart', () => {
    const now = part(asRead(A, B));
    const old = recordedFindings([{ ...now, findings: now.findings.map((f) => ({ ...f, proof: { state: 'proved' as const }, fix: { state: 'fixed' as const, checked: { routes: [], answers: [] } } })) }], () => undefined).map(({ print: _, ...f }) => f);
    expect(reuseProof(now, record(old), false)).toEqual({ why: 'run abcdefgh did not keep what tells its findings apart, so they are proved again' });
  });
});

describe('what a check handed over', () => {
  const [a, b] = asRead(A, B).map((f): HandedFinding => ({ ...f, inspector: 'kerckhoffs' })) as [HandedFinding, HandedFinding];
  const plan = { rule: 'ssrf' } as unknown as HandedFinding['plan'];
  it('goes to the report it is about: its edits, its offer and its plan', () => {
    const handed = [{ ...a, cause: { file: 'a.js', line: 1 } }, { ...b, cause: { file: 'b.js', line: 2 }, ...(plan ? { plan } : {}) }];
    expect(oneOf(handed, b, [a, b])?.cause).toEqual({ file: 'b.js', line: 2 });
    expect(planOf(a, handed, [a, b])).toBeUndefined();
    expect(planOf(b, handed, [a, b])).toBe(plan);
    expect(planOf(a, handed.slice(1), [a, b])).toBeUndefined();
  });
  it('goes to none of two where an older file does not say which', () => {
    const old = [a, b].map(({ print: _, ...f }) => ({ ...f, plan: plan! }));
    expect(oneOf(old, b, [a, b])).toBeUndefined();
    expect(oneOf(old.slice(1), b, [a, b])).toBeUndefined();
    expect(planOf(b, old, [a, b])).toBeUndefined();
    expect(planOf(a, old.slice(1), [a, b])).toBeUndefined();
    expect(oneOf(old.slice(1), b, [b])).toBe(old[1]);
    expect(planOf(b, old.slice(1), [b])).toBe(plan);
  });
  it('keeps what tells them apart on the way through its file', async () => {
    const repo = temp();
    const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.test', '-c', 'commit.gpgsign=false', ...args], { cwd: repo, encoding: 'utf8' }).trim();
    git('init', '-q');
    writeFileSync(join(repo, 's.js'), 'fetch(a); fetch(b);\n');
    git('add', '.');
    git('commit', '-qm', 'one');
    const commit = git('rev-parse', 'HEAD');
    const home = temp();
    expect(writeHanded(home, 'abcdefgh', { commit, repo, rel: '', findings: [a, b] }, TEXT, {})).toEqual({ written: 2, dropped: 0 });
    expect(((await readHanded(home, 'abcdefgh', commit, '')) as { findings: HandedFinding[] }).findings.map((f) => f.print)).toEqual([a.print, b.print]);
  });
});

describe('two design reports of one check at one place', () => {
  const gray = (sel: string) => ({ schema: 'finding/1', specialist: 'itten', check: 'contrast', severity: 'warning', fingerprint: `contrast|${sel}`, message: `${sel} is too faint.`, detection: ['rendered'], where: { locations: [{ file: 'site.css', line: 3 }], elements: [{ sel }] } });
  it('are two reports', () => {
    const [one, two] = [gray('.hint'), gray('.note')].map((f) => readFinding(f)!) as [Finding, Finding];
    expect(findingKey(one)).not.toBe(findingKey(two));
    const handed = [one, two].map((f, i): HandedFinding => ({ ...f, inspector: 'itten', cause: { file: 'site.css', line: i + 1 } }));
    expect(oneOf(handed, { ...two, inspector: 'itten' }, handed)?.cause?.line).toBe(2);
  });
});

describe('reports the tools give one fingerprint', () => {
  it('are numbered in order where they stand on one line, and those gathered under one keep their own', () => {
    const same = [raw('POST /a', 5, { fingerprint: 'csrf|s.js|unguarded' }), raw('POST /b', 5, { fingerprint: 'csrf|s.js|unguarded' }), raw('POST /c', 9, { fingerprint: 'csrf|s.js|unguarded' })];
    const keys = asRead(...same).map(findingKey);
    expect(new Set(keys).size).toBe(3);
    expect(asRead(...same).map(findingKey)).toEqual(keys);
    const gathered = raw('POST /a', 5, { kerckhoffs: { same: [{ fingerprint: B.fingerprint, message: B.message, locations: [{ file: 's.js', line: 5 }] }] } });
    expect(asRead(gathered).map((f) => f.print)).toEqual(asRead(A, B).map((f) => f.print));
  });
});

describe('where a line stood before the changes', () => {
  it('is told for each line no change touched, and for no other', async () => {
    const top = temp();
    const path = join(top, 'repo');
    mkdirSync(path);
    const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.test', '-c', 'commit.gpgsign=false', ...args], { cwd: path, encoding: 'utf8' }).trim();
    git('init', '-q', `--separate-git-dir=${join(top, 'git')}`);
    writeFileSync(join(path, 'a.js'), 'one\ntwo\nthree\nfour\nfive\n');
    writeFileSync(join(path, 'b.js'), 'x\n');
    git('add', '.');
    git('commit', '-qm', 'one');
    const base = git('rev-parse', 'HEAD');
    // A line that reads like the head of another file's change.
    writeFileSync(join(path, 'a.js'), 'zero\n++ b/b.js\none\ntwo\nTHREE\nfive\n');
    git('commit', '-qam', 'two');
    const was = await linesSince({ path, gitDir: join(top, 'git') } as never, base);
    expect(was && [1, 2, 3, 4, 5, 6].map((l) => was('a.js', l))).toEqual([undefined, undefined, 1, 2, undefined, 5]);
    expect(was?.('b.js', 1)).toBe(1);
  });
});
