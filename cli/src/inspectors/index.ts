import { type Probe, version } from '../agents/detect.js';
import { ERLANG } from './erlang.js';
import { ITTEN } from './itten.js';
import { KERCKHOFFS } from './kerckhoffs.js';
import { BUNDLED_INSPECTORS, locate, overrideVar, startOf } from './locate.js';
import type { InspectorAdapter } from './types.js';
import { theCheck } from '../ui/theme.js';

// Every inspector Trimates can run.
export const INSPECTORS: readonly InspectorAdapter[] = [KERCKHOFFS, ITTEN, ERLANG];

export const inspectorOf = (id: unknown): InspectorAdapter | undefined => INSPECTORS.find((i) => i.id === id);

// Where each inspector is and what its --version says. source says which copy: the one bundled with Trimates,
// or one a TRIMATES_<NAME> variable names. why says what is wrong when it is missing.
export type InspectorFound = Probe & { id: string; source?: 'bundled' | 'override'; why?: string };

// Every inspector at once, each within the time limit of a --version; a missing or hung one is said, never thrown.
export function detectInspectors(env: NodeJS.ProcessEnv, timeoutMs?: number, bundled = BUNDLED_INSPECTORS): Promise<InspectorFound[]> {
  return Promise.all(
    INSPECTORS.map(async (i): Promise<InspectorFound> => {
      const at = locate(i, env, bundled);
      if ('error' in at) return { id: i.id, status: 'missing', why: at.error };
      const start = startOf(at.path);
      if (!start) return { id: i.id, status: 'missing', why: `${at.path} could not be read` };
      const answer = await version(start, env, timeoutMs);
      return answer === 'hung' ? { id: i.id, status: 'hung', path: at.path, source: at.source } : { id: i.id, status: 'found', path: at.path, source: at.source, ...answer };
    }),
  );
}

// Why an inspector that is not found cannot run, in a sentence with no period.
export function notReady(adapter: InspectorAdapter, found: InspectorFound | undefined): string {
  if (found?.status === 'hung') return `${theCheck(adapter)} (${found.source === 'override' ? `${overrideVar(adapter)}, ${found.path}` : 'the copy bundled with Trimates'}) did not answer --version`;
  return `${theCheck(adapter)} cannot be run: ${found?.why ?? 'it was not found'}`;
}
