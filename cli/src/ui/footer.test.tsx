import stringWidth from 'string-width';
import { describe, expect, it } from 'vitest';
import { renderAt, unmountAll } from '../test/render.js';
import { badge, Footer, type FooterInput, footerLayout } from './footer.js';
import { contentWidth } from './theme.js';

const base: Omit<FooterInput, 'columns'> = { mode: 'ask', running: false, jobs: 0, agents: 0, model: 'claude-opus-5-5', tail: '' };
const STATES: Record<string, Omit<FooterInput, 'columns'>> = {
  idle: base,
  running: { ...base, running: true },
  'auto, running, jobs': { ...base, mode: 'auto', running: true, jobs: 3 },
  'read-only, agents, full context': { ...base, mode: 'read-only', agents: 2, warning: '91% ctx' },
  'everything, on a ChatGPT plan': { ...base, mode: 'auto', running: true, jobs: 1, agents: 2, warning: '78% ctx', model: 'gpt-5.5-codex-max-long-context-preview', tail: ' · Using ChatGPT plan' },
  notice: { ...base, notice: 'press Ctrl+C again to exit' },
};
const line = (l: ReturnType<typeof footerLayout>) => `${l.label ?? ''}${l.left}${' '.repeat(l.gap)}${l.right}`;

describe('the footer', () => {
  for (const columns of [60, 80, 105, 120])
    it(`fits one row at ${columns} columns in every state, right side flush`, () => {
      const rows = Object.entries(STATES).map(([name, state]) => {
        const text = line(footerLayout({ ...state, columns }));
        expect(stringWidth(text), name).toBe(contentWidth(columns));
        return `${name.padEnd(32)}|${text}|`;
      });
      expect(rows.join('\n')).toMatchSnapshot();
    });

  it('gives way in order: the shift+tab note, then esc, then the idle hint, then the model name', () => {
    const at = (columns: number, state: Partial<FooterInput> = {}) => line(footerLayout({ ...base, columns, ...state })).trimEnd();
    expect(at(120, { running: true })).toMatch(/^▸ ask on writes \(shift\+tab to cycle\) · esc to interrupt +claude-opus-5-5$/);
    expect(at(80, { running: true })).toMatch(/^▸ ask on writes \(shift\+tab\) · esc to interrupt +claude/);
    expect(at(69, { running: true })).toMatch(/^▸ ask on writes · esc to interrupt +claude/);
    expect(at(80, { running: true, jobs: 2, agents: 1, warning: '80% ctx' })).toMatch(/^▸ ask on writes · esc · ← 2 jobs, 1 agent +80% ctx · claude-opus-5-5$/);
    expect(at(50)).toMatch(/^▸ ask on writes +claude-opus-5-5$/);
    expect(at(50, { jobs: 1, warning: '95% ctx' })).toBe('▸ ask on writes · ← 1 job  95% ctx · claude-op…');
    // The model is cut before the plan notice; past that, the mode alone on the left, and the right cut from its end.
    expect(at(60, { jobs: 1, warning: '95% ctx', tail: ' · Using ChatGPT plan' })).toBe('▸ ask on writes   95% ctx · claude-… · Using ChatGPT plan');
    expect(at(44, { jobs: 1, warning: '95% ctx', tail: ' · Using ChatGPT plan' })).toBe('▸ ask on writes  95% ctx · claude-… · Us…');
  });

  it('counts jobs and agents', () => {
    expect(badge(0, 0)).toBe('');
    expect(badge(1, 0)).toBe('← 1 job');
    expect(badge(3, 0)).toBe('← 3 jobs');
    expect(badge(0, 1)).toBe('← 1 agent');
    expect(badge(2, 3)).toBe('← 2 jobs, 3 agents');
    expect(badge(0, 0, 1)).toBe('← 1 scan');
    expect(badge(1, 1, 2)).toBe('← 1 job, 1 agent, 2 scans');
  });

  it('renders as one row, never wrapped, at the narrowest width', () => {
    for (const columns of [20, 40, 60]) {
      const r = renderAt(<Footer input={{ ...STATES['everything, on a ChatGPT plan']!, columns }} />, columns);
      expect(r.lastFrame().split('\n'), `${columns}`).toHaveLength(1);
      unmountAll();
    }
  });
});
