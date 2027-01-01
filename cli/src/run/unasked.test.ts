import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ASKS_FIRST, goesInUnasked, withoutAsked } from './unasked.js';

// The files whose edits are of a check with another name than theirs.
const CHECKS_IN: Record<string, string[]> = { 'per-item.js': ['n-plus-one', 'per-row-writes'], 'secret-in-bundle.js': ['source-map-sources'] };
const PACKAGES = new URL('../../../packages/', import.meta.url).pathname;

describe('edits that go in without a question of their own', () => {
  it('leaves out those that change what somebody gets back, and any that nobody has judged', () => {
    const f = { inspector: 'erlang' as const, rule: 'unbounded-query', severity: 'high' as const, file: 'a.js', message: 'm', ready: [{ create: 'b.js', content: '' }] };
    expect(withoutAsked('erlang', f)).toEqual({ inspector: 'erlang', rule: 'unbounded-query', severity: 'high', file: 'a.js', message: 'm' });
    expect(withoutAsked('erlang', { ...f, rule: 'new-check' }).ready).toBeUndefined();
    expect(withoutAsked('erlang', { ...f, rule: 'pool-exhaustion' }).ready).toEqual(f.ready);
    for (const [tool, rules] of Object.entries(ASKS_FIRST)) for (const rule of Object.keys(rules)) expect(goesInUnasked(tool as 'erlang', rule), rule).toBe(false);
  });

  // So that a check which begins to bring edits is judged before it goes out.
  it.each(['erlang', 'kerckhoffs'] as const)('has judged every check of %s that brings edits', (tool) => {
    const dir = join(PACKAGES, tool, 'checks');
    const brings = readdirSync(dir).filter((f) => f.endsWith('.js') && /kind: 'auto'|\b(?:enable|policy)Fix\(/.test(readFileSync(join(dir, f), 'utf8'))).flatMap((f) => (CHECKS_IN[f] ?? [f.slice(0, -3)]));
    expect(brings.length).toBeGreaterThan(4);
    expect(brings.filter((rule) => !goesInUnasked(tool, rule) && !ASKS_FIRST[tool]?.[rule])).toEqual([]);
  });
});
