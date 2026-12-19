import { type Probe, probe } from '../agents/detect.js';
import { ERLANG } from './erlang.js';
import { ITTEN } from './itten.js';
import { KERCKHOFFS } from './kerckhoffs.js';
import type { InspectorAdapter } from './types.js';

// Every inspector Trimates can run.
export const INSPECTORS: readonly InspectorAdapter[] = [KERCKHOFFS, ITTEN, ERLANG];

export const inspectorOf = (id: unknown): InspectorAdapter | undefined => INSPECTORS.find((i) => i.id === id);

export type InspectorFound = Probe & { id: string };

// Every inspector at once, each within the time limit of a --version; a missing or hung one is said, never thrown.
export function detectInspectors(env: NodeJS.ProcessEnv, timeoutMs?: number): Promise<InspectorFound[]> {
  return Promise.all(INSPECTORS.map(async (i) => ({ id: i.id, ...(await probe(i.binary, env, timeoutMs, { script: !!i.script })) })));
}
