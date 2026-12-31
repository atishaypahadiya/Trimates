import type { InspectorResult } from '../inspectors/types.js';
import { INSPECTORS, type Inspector } from '../ui/theme.js';
import type { PartResult, ProvedFinding } from './types.js';

// Wording pending the owner's sign-off.
export const STATIC_REASON = 'proving it needs a running copy of the app, which comes in a later version';
// Itten's are no guess from the code: the page itself was measured, as the person has it running.
export const PAGE_REASON = 'it was measured on your running page, and not tried again on a copy of the app';

function cutShort(inspector: Inspector, result: InspectorResult): string | undefined {
  if (result.status !== 'error' && !result.ended) return undefined;
  const said = result.error?.trim();
  if (said) return said;
  const name = INSPECTORS[inspector].name;
  if (result.ended === 'stopped') return `${name} was stopped before it finished.`;
  if (result.ended === 'timedOut') return `${name} ran out of time before it finished.`;
  return `${name} did not finish, so nothing it found can be relied on.`;
}

// A static run has no evidence either way, so no finding is proved or ruled out until a running copy can try it.
export function partResult(inspector: Inspector, result: InspectorResult): PartResult {
  const findings: ProvedFinding[] = result.findings.map((f) => ({ ...f, inspector, proof: { state: 'couldnt-test', reason: inspector === 'itten' ? PAGE_REASON : STATIC_REASON } }));
  const part: PartResult = { inspector, findings };
  const couldntTest = cutShort(inspector, result);
  if (couldntTest) part.couldntTest = couldntTest;
  if (result.partial) part.partial = result.partial;
  if (result.routesSeen !== undefined) part.routesSeen = result.routesSeen;
  if (result.routesFollowed) part.routesFollowed = result.routesFollowed;
  if (result.routesApart) part.routesApart = result.routesApart;
  return part;
}
