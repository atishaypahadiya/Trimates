import { Text } from 'ink';
import stringWidth from 'string-width';
import type { Mode } from '../tools/permissions.js';
import { AMBER, contentWidth } from './theme.js';

export const MODE_LABEL: Record<Mode, string> = { ask: '▸ ask on writes', auto: '▸▸ auto mode on', 'read-only': '▸ read-only' };

export type FooterInput = {
  columns: number;
  mode: Mode;
  running: boolean;
  // Background shells running, coding agents asked, and inspectors' scans.
  jobs: number;
  agents: number;
  scans?: number;
  model: string;
  // Said after the model, never cut before the model is: the ChatGPT plan notice and the agent.
  tail: string;
  warning?: string;
  // A short-lived message that takes the whole left side.
  notice?: string;
};

// left starts with the mode label when there is one; right starts with the warning when there is one.
export type FooterLayout = { label?: string; left: string; gap: number; right: string };

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

export function badge(jobs: number, agents: number, scans = 0): string {
  const parts = [...(jobs ? [plural(jobs, 'job')] : []), ...(agents ? [plural(agents, 'agent')] : []), ...(scans ? [plural(scans, 'scan')] : [])];
  return parts.length ? `← ${parts.join(', ')}` : '';
}

// Cut to a width, with an ellipsis when anything goes.
export function cut(text: string, width: number): string {
  if (stringWidth(text) <= width) return text;
  if (width <= 0) return '';
  let out = '';
  for (const { segment } of new Intl.Segmenter().segment(text)) {
    if (stringWidth(out + segment) > width - 1) break;
    out += segment;
  }
  return `${out}…`;
}

// One row, never wrapped: as space runs out the mode's shift+tab note shortens and goes, then "esc to
// interrupt" becomes "esc", then the idle hint goes, then the model's name is cut, never below a few letters.
// Past that the left keeps only the mode, and the right is cut from its end.
const MODEL_LEAST = 8;

export function footerLayout(input: FooterInput): FooterLayout {
  const room = contentWidth(input.columns);
  const rightOf = (model: string) => `${input.warning ? `${input.warning} · ` : ''}${model}${input.tail}`;
  const settle = (label: string | undefined, left: string): FooterLayout => {
    const used = () => stringWidth((label ?? '') + left) + 2;
    let right = rightOf(input.model);
    if (used() + stringWidth(right) > room) right = rightOf(cut(input.model, Math.max(MODEL_LEAST, room - used() - stringWidth(rightOf('')))));
    if (used() + stringWidth(right) > room && label) left = '';
    if (used() + stringWidth(right) > room) right = cut(right, Math.max(room - used(), Math.ceil(room / 2)));
    if (used() + stringWidth(right) > room) {
      const keep = Math.max(0, room - stringWidth(right) - 2);
      label = label && cut(label, keep);
      left = cut(left, keep - stringWidth(label ?? ''));
    }
    return { ...(label ? { label } : {}), left, gap: Math.max(2, room - stringWidth((label ?? '') + left) - stringWidth(right)), right };
  };
  if (input.notice) return settle(undefined, input.notice);
  const label = MODE_LABEL[input.mode];
  const notes = input.columns >= 90 ? [' (shift+tab to cycle)', ' (shift+tab)', ''] : input.columns >= 70 ? [' (shift+tab)', ''] : [''];
  const hints = input.running ? ['esc to interrupt', 'esc'] : ['/ for commands'];
  const jobs = badge(input.jobs, input.agents, input.scans);
  const rest = (note: string, hint?: string) => note + [hint, jobs].filter(Boolean).map((part) => ` · ${part}`).join('');
  const tries = [...notes.map((note) => rest(note, hints[0])), ...hints.slice(1).map((hint) => rest('', hint)), rest('')];
  const fitting = tries.find((left) => stringWidth(label + left) + 2 + stringWidth(rightOf(input.model)) <= room);
  return settle(label, fitting ?? tries.at(-1)!);
}

export function Footer({ input, warningColor }: { input: FooterInput; warningColor?: string }) {
  const layout = footerLayout(input);
  const warning = input.warning && layout.right.startsWith(input.warning) ? input.warning : undefined;
  return (
    <Text wrap="truncate-end">
      {layout.label && (
        <Text color={input.mode === 'auto' ? AMBER : undefined} dimColor={input.mode !== 'auto'}>
          {layout.label}
        </Text>
      )}
      <Text dimColor>{layout.left}</Text>
      {' '.repeat(Math.max(0, layout.gap))}
      {warning && (
        <Text color={warningColor} dimColor={warningColor === AMBER}>
          {warning}
        </Text>
      )}
      <Text dimColor>{warning ? layout.right.slice(warning.length) : layout.right}</Text>
    </Text>
  );
}
