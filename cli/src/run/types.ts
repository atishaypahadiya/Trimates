import type { UnreadCode } from './unread-code.js';
import type { Checked } from './control.js';
import type { CountProof } from './count-again.js';
import type { StandsIn } from './stands-in.js';
import type { Finding, PagesRead, RoutesFollowed, Unread } from '../inspectors/types.js';
import type { Inspector } from '../ui/theme.js';

// A report-only run, in the order the spec gives: route, plan header, read, prove, result. A run that fixes
// what it proves has a fix phase before the result.
export const PHASES = ['route', 'plan', 'read', 'prove', 'result'] as const;
export const FIX_PHASES = ['route', 'plan', 'read', 'prove', 'fix', 'result'] as const;
export type Phase = (typeof FIX_PHASES)[number];

// couldnt-test always says why, so a finding left unproved never reads as one that was checked.
// dev: seen only on a dev server, of a check whose answer a dev server shapes, with nothing in the live site's
// configuration to say either way. A finding ruled out says why when the VM's probe alone did not decide it.
// dev: seen only on a developer's server. unset: on a copy that ran without the NODE_ENV=production the project runs with,
// since it did not start with it. turned: the copies it was seen on, with a setting in doubt each way. saw: the copy showed
// it, with something of the copy that may have decided it and is not the app's, as the reason names. It stays open, and is
// no proof for a fix or a lock.
export type ProofState = { state: 'proved'; dev?: true; unset?: true; turned?: string } | { state: 'not-reproducible'; reason?: string } | { state: 'couldnt-test'; reason: string; saw?: true };

// What a fix run did with a proved finding: fixed, as a fresh VM saw, or still open after its attempts.
// part: a design edit that stayed and mends only some of it, so the finding is counted and told as open.
export type FixState = { state: 'fixed'; checked?: Checked } | { state: 'open'; attempts: number; reason: string; part?: Checked };

// seen: the routes the live probe saw a static finding on, when its own live findings proved it.
// app: the folder of the app the finding is in, from the top of the repository, set only when a run proved more
// than one app.
// standsIn: it is in a test or an example, so it is told apart and does not count as the app's.
// counted: what proved it, where rows did: what a fix for it is counted against.
export type ProvedFinding = Finding & { inspector: Inspector; proof: ProofState; fix?: FixState; seen?: string[]; app?: string; counted?: CountProof; standsIn?: StandsIn };

// A report-only run makes no branch: each part says instead what it reads, the folder or the page.
export type RunPart = { inspector: Inspector; branch?: string; reads?: string };

// unread: the project's code in languages Kerckhoffs does not read.
// leftOut: what the run cannot see, said before it starts, as uncommitted changes are.
export type RunPlan = { id: string; scope: string; parts: RunPart[]; phases: readonly Phase[]; leftOut?: string; fix?: boolean; unread?: UnreadCode };

// nothing: couldntTest says only that the project holds nothing of its kind.
// couldntTest is set when nothing the inspector said can be relied on, and says why; partial, when it judged
// only some of the folder, and says what it left out; unproved, when its findings stand but the copy of the app
// they were to be tried on could not be, and why.
// unfinished: why the security check gave nothing on a copy of the app that answered, said near the top.
export type PartResult = { inspector: Inspector; findings: ProvedFinding[]; couldntTest?: string; nothing?: true; partial?: string; notRead?: Unread[]; unproved?: string; unfinished?: string; routesSeen?: number; routesFollowed?: RoutesFollowed; routesApart?: number; pages?: PagesRead };

// A part of a run while it goes: waiting its turn, reading, or done with what it found.
export type LivePart = { inspector: Inspector; state: 'waiting' | 'reading' } | { inspector: Inspector; state: 'done'; result: PartResult };
// A run as the screen shows it while it goes: its plan, the phase it is in, and each part.
// step: where the phase is, when it says, such as "installing" while a copy of the app is made in a VM.
export type LiveRun = { plan: RunPlan; phase: Phase; parts: LivePart[]; step?: string };

// The checkout a report-only run reads in place of the project: a worktree of the project's repository,
// detached at HEAD, in a folder of Trimates' own under ~/Library/Caches/Trimates/runs, which no fenced program
// may write to. git keeps its record of it in gitDir, under the repository's own .git (commonDir); that record
// is all a run writes to the repository, and it goes when the run does. Inspectors may read both, for
// history, and write to neither.
export type RunWorktree = { id: string; path: string; gitDir: string; commonDir: string; head: string };
