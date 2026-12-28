// Checks that were wrong in most of their reports: 242 reports on 44 public
// pages were read and held against what a person looking at the page would call
// broken.
// [wrong, read] for each.
//
// They compare numbers a page never said it keeps to. Where the project
// declares its system they judge its own rule, and stay as strong as before.
export const DOWN = {
  'hairline-subpixel': [14, 14],
  'line-start': [8, 12],
  'near-miss-edge': [9, 11],
  'radius': [13, 14],
  'radius-concentric': [10, 10],
  'rag': [8, 13],
  'repeated-copy': [7, 7],
  'sibling-gaps': [11, 14],
  'spacing-scale': [6, 6],
  'spacing-unit': [14, 16],
  'type-scale': [17, 17],
};

export function turnDown(issue) {
  const n = DOWN[issue.check];
  if (!n || issue.severity === 'info') return;
  issue.severity = 'info';
  issue.message += ` Look for yourself: with no design system declared, this check was wrong in ${n[0]} of ${n[1]} reports people judged.`;
}
