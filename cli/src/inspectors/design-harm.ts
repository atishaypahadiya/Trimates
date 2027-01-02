import type { Harm } from './types.js';

// What each of Itten's checks would mean for who uses the app, if it is right. It stands here and not in Itten's
// reports, so that these stay as they are.
const KINDS: [Harm, string[]][] = [
  // More than three flashes a second can bring on a seizure (WCAG 2.3.1).
  ['body', ['flash']],
  ['way', ['raw-answer', 'field-text-phone', 'label-loose', 'nested-control', 'faint-text', 'faint-colour', 'field-outline', 'contrast', 'overflow', 'clipping', 'overlap', 'broken-word', 'target-size', 'text-resize', 'heading-order', 'image-broken', 'focus-visible', 'reduced-motion', 'frame-timing', 'motion-layout', 'placeholder-text']],
  ['practice', ['button-border', 'button-height', 'button-twins', 'row-height', 'row-offset', 'button-words', 'checkbox-blue', 'head-wrap', 'filter-width', 'label-style', 'table-inset', 'measure', 'font-fallback', 'heading-divider', 'spacing-scale', 'type-scale', 'spacing-unit', 'near-miss-edge', 'sibling-gaps', 'radius', 'radius-concentric', 'hairline-subpixel', 'widow', 'orphan', 'rag', 'hyphenation', 'text-wrap-balance', 'text-wrap-pretty', 'line-start', 'hanging-punctuation', 'optical-margin', 'typefaces', 'group-ratio', 'grid', 'undeclared-colour', 'accent-share', 'section-density', 'repeated-copy', 'writing-pattern', 'image-scale', 'image-aspect', 'motion-timing']],
  // Itten cannot tell an app that is down from its own browser failing.
  ['none', ['page-load', 'timed-out']],
];
const BY_CHECK = new Map(KINDS.flatMap(([kind, checks]) => checks.map((c) => [c, kind] as const)));

export const designHarm = (check: string): Harm | undefined => BY_CHECK.get(check);
