import type { Finding } from '../inspectors/types.js';
import type { Inspector } from '../ui/theme.js';

// A report-only run, in the order the spec gives: route, plan header, read, prove, result. Fixing comes later.
export const PHASES = ['route', 'plan', 'read', 'prove', 'result'] as const;
export type Phase = (typeof PHASES)[number];

// couldnt-test always says why, so a finding left unproved never reads as one that was checked.
export type ProofState = { state: 'proved' } | { state: 'not-reproducible' } | { state: 'couldnt-test'; reason: string };

export type ProvedFinding = Finding & { inspector: Inspector; proof: ProofState };

export type RunPart = { inspector: Inspector; branch: string };

export type RunPlan = { id: string; scope: string; parts: RunPart[]; phases: readonly Phase[] };

// couldntTest is set when nothing the inspector said can be relied on, and says why; partial, when it judged
// only some of the folder, and says what it left out.
export type PartResult = { inspector: Inspector; findings: ProvedFinding[]; couldntTest?: string; partial?: string };
