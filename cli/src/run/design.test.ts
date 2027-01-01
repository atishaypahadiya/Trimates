import { describe, expect, it } from 'vitest';
import { countOf, type Finding, type InspectorResult, type PagesRead } from '../inspectors/types.js';
import { bothLooks, editsThatFit, toldEdits } from './design.js';

const CSS = '.a { color: red; }\n.field { font-size: 14px; padding: 8px; }\n';
const edit = (o: Partial<{ file: string; line: number; column: number; length: number; replace: string }> = {}) => ({ file: 'site.css', line: 2, column: 21, length: 4, replace: '16px', ...o });
const f = (rule: string, o: Partial<Finding> = {}): Finding => ({ rule, severity: 'medium', file: 'site.css', line: 2, message: `${rule}.`, ...o });
const PAGES: PagesRead = { read: ['/', '/orders'], door: [], failed: [], left: { acts: 0, more: 0, time: 0 } };
const result = (findings: Finding[], o: Partial<InspectorResult> = {}): InspectorResult => ({ status: findings.length ? 'findings' : 'pass', counts: countOf(findings), findings, ms: 1, raw: [], ...o });
const files = (all: Record<string, string>) => (file: string) => all[file];
const any = () => true;

describe('the edits of a design finding', () => {
  it('are kept with the lines they stand on, and told as whole lines', () => {
    const got = editsThatFit(result([f('field-text-phone', { ready: [edit(), edit({ column: 36, length: 3, replace: '10px' })] })], { pages: PAGES }), files({ 'site.css': CSS }), files({ 'site.css': CSS }), any);
    expect(toldEdits(got.findings[0]!.ready!)).toEqual([{ file: 'site.css', line: 2, from: '.field { font-size: 14px; padding: 8px; }', to: '.field { font-size: 16px; padding: 10px; }' }]);
    expect(got.pages).toEqual(PAGES);
  });

  it('are dropped and counted where the folder no longer reads as the commit does, and kept where only another line moved', () => {
    const one = result([f('field-text-phone', { ready: [edit()] })], { pages: PAGES });
    const read = files({ 'site.css': CSS });
    const changed = editsThatFit(one, read, files({ 'site.css': CSS.replace('14px', '15px') }), any);
    expect(changed.findings[0]!.ready).toBeUndefined();
    expect(changed.pages!.dropped).toBe(1);
    expect(editsThatFit(one, read, files({}), any).pages!.dropped).toBe(1);
    const moved = editsThatFit(one, read, files({ 'site.css': `/* new */\n${CSS}` }), any);
    expect(moved.findings[0]!.ready).toHaveLength(1);
    expect(moved.pages!.dropped).toBeUndefined();
  });

  it('are kept where they add a line to the end of a file, until that file is another', () => {
    const add = result([f('field-text-phone', { ready: [edit({ line: 3, column: 1, length: 0, replace: '.b { top: 0; }\n' })] })], { pages: PAGES });
    const same = editsThatFit(add, files({ 'site.css': CSS }), files({ 'site.css': CSS }), any);
    expect(toldEdits(same.findings[0]!.ready!)).toEqual([{ file: 'site.css', line: 3, from: '', to: '.b { top: 0; }\n' }]);
    expect(editsThatFit(add, files({ 'site.css': CSS }), files({ 'site.css': `${CSS}.c {}\n` }), any).pages!.dropped).toBe(1);
  });

  it('are dropped beside a secret, and one may go while the other of the same finding stays', () => {
    const both = result([f('faint-text', { ready: [edit()], offer: { changes: 'it sets 2 places', may: [], edits: [edit({ line: 9 })] } })], { pages: PAGES });
    const got = editsThatFit(both, files({ 'site.css': CSS }), files({ 'site.css': CSS }), any);
    expect([got.findings[0]!.ready?.length, got.findings[0]!.offer, got.pages!.dropped]).toEqual([1, undefined, 1]);
    expect(editsThatFit(both, files({ 'site.css': CSS }), files({ 'site.css': CSS }), () => false).findings[0]!.ready).toBeUndefined();
  });
});

describe('the closer look at the first page', () => {
  const app = result([f('faint-text', { on: ['p.a', 'p.b'], design: { head: 'Faint.', change: 'Darken it.', pages: ['/', '/orders'] } })], { pages: PAGES });

  it('comes after the list of the whole app, says nothing twice, and counts what is only craft', () => {
    const close = result([f('contrast', { on: ['p.a'] }), f('contrast', { on: ['p.a'], dark: true }), f('contrast', { on: ['p.c'] }), f('overflow', { on: ['table'] }), f('widow'), f('spacing-scale')]);
    const got = bothLooks(app, close);
    expect(got.findings.map((x) => [x.rule, x.closer, x.dark, x.on])).toEqual([['faint-text', undefined, undefined, ['p.a', 'p.b']], ['contrast', true, true, ['p.a']], ['contrast', true, undefined, ['p.c']], ['overflow', true, undefined, ['table']]]);
    expect(got.pages!.smaller).toBe(2);
  });

  it('keeps a contrast finding whose element the app list names only on another page', () => {
    const other = { ...app, findings: [{ ...app.findings[0]!, design: { ...app.findings[0]!.design!, pages: ['/orders'] } }] };
    expect(bothLooks(other, result([f('contrast', { on: ['p.a'] })])).findings).toHaveLength(2);
  });

  it('is never silently missing, nor is the rest of the app', () => {
    const bad = result([], { status: 'error', error: 'It failed.' });
    expect(bothLooks(app, bad).partial).toBe('the closer look at / did not end: It failed.');
    const alone = bothLooks(bad, result([f('widow'), f('overflow')]));
    expect([alone.status, alone.findings.map((x) => x.rule), alone.partial]).toEqual(['findings', ['widow', 'overflow'], 'only the first page was read: It failed.']);
    expect(bothLooks(bad, bad).status).toBe('error');
  });
});
