import { elapsed, type Job } from '../agent/background.js';
import { scrub } from '../term/errors.js';
import { blocked, failed } from './fs.js';
import { resolvePath, tidy } from './paths.js';
import { assess } from './permissions.js';
import { DEFAULT_TIMEOUT_MS, lex, maskEnv, MAX_TIMEOUT_MS, NEEDS_WRITE, type Parsed, partialCloneNote, rebuild, runCommand } from './shell.js';
import type { Tool, ToolContext, ToolOutcome } from './types.js';

// A command the person said yes to may build or test for a while; one that only reads should not.
export const APPROVED_TIMEOUT_MS = 120_000;
export const MAX_APPROVED_TIMEOUT_MS = 600_000;
// How long start_background_shell waits before it answers, so the model sees how the job began.
export const START_WAIT_MS = 1000;
export const MAX_WAIT_MS = 30_000;

const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
const TALKS_ONLY = 'Not run: running on Claude Code, the conversation runs only commands that read, and changes go through start_run, which asks the user first. Say what you would run and why, so the user can run it.';
const READ_ONLY = 'Not run: Trimates is in read-only mode, which runs only commands that read. Say what you would run and why; the user can change the mode with shift+tab.';
const DECLINED = 'The user said no to running this command. Stop here and wait for them to say what to do instead.';

type Gate = { run: string; tier: 1 | 2 | 3; parsed?: Parsed } | { outcome: ToolOutcome };

// Whether a command may run, asking the person when it needs their yes, and the exact text to run: a
// read-only command rebuilt from its checked words, anything else exactly as they saw it.
async function gate(command: string, cwd: string, reason: string | undefined, ctx: ToolContext, verb: string): Promise<Gate> {
  const target = `${command} · ${tidy(cwd, ctx.home)}`;
  const where = { cwd, home: ctx.home };
  const a = assess(command, where);
  if (a.tier === 'denied') return { outcome: a.path ? blocked(verb, a.path, ctx.home) : failed('Not run', target, `Not run: ${a.message}.`) };
  if (a.tier === 1) {
    const parsed = lex(command, ctx.home) as Parsed;
    return { run: rebuild(parsed, cwd, ctx.home), tier: 1, parsed };
  }
  if (ctx.readsOnly) return { outcome: { output: TALKS_ONLY, isError: true, failed: true, verb: 'Not run', target, summary: 'only reads', detail: [] } };
  if (!ctx.permit) return { outcome: { output: NEEDS_WRITE, isError: true, failed: true, verb: 'Not run', target, summary: 'needs permission', detail: [] } };
  // Not a No: the turn goes on, so the model can say what it would have run.
  if (ctx.permit.rules.mode === 'read-only') return { outcome: { output: READ_ONLY, isError: true, failed: true, verb: 'Not run', target, summary: 'read-only mode', detail: [] } };
  if (a.tier === 2 && (ctx.permit.rules.allows(command, where) || ctx.permit.rules.autoApproves(command, where))) return { run: command, tier: 2 };
  const decision = await ctx.permit.ask({ command, cwd: tidy(cwd, ctx.home), tier: a.tier, ...(reason ? { reason } : {}), ...(a.tier === 3 ? { why: a.why } : {}), ...(a.tier === 2 && a.prefix ? { prefix: a.prefix } : {}) });
  if (decision === 'no') {
    ctx.permit.declined();
    return { outcome: { output: DECLINED, isError: true, failed: true, verb: 'Declined', target, summary: 'You said no', detail: [] } };
  }
  if (decision === 'always' && a.tier === 2 && a.prefix) ctx.permit.rules.add(a.prefix);
  return { run: command, tier: a.tier };
}

const commandParams = {
  command: { type: 'string', description: 'The command, as typed into a shell.' },
  cwd: { type: 'string', description: 'Folder to run it in. Default: the working directory.' },
  reason: { type: 'string', description: 'One short sentence on why, shown to the user when Trimates asks them.' },
};

const runShell: Tool = {
  spec: {
    name: 'run_shell',
    description: `Run a shell command and wait for it to finish. Read-only commands (ls, cat, rg, git status, git log and the like) run at once. Anything else, such as installing, building, testing, writing or deleting, is shown to the user, who says yes or no first; give a reason. Credentials are never readable. For servers, watchers and anything that runs longer than a couple of minutes, use start_background_shell instead.`,
    parameters: {
      type: 'object',
      properties: { ...commandParams, timeout_ms: { type: 'integer', description: `Stop it after this long. Default ${DEFAULT_TIMEOUT_MS} for read-only commands and ${APPROVED_TIMEOUT_MS} for others; at most ${MAX_APPROVED_TIMEOUT_MS}.` } },
      required: ['command'],
    },
  },
  label: (input, ctx) => ({ verb: 'Ran', target: `${str(input.command) ?? ''} · ${tidy(resolvePath(str(input.cwd) ?? '.', ctx), ctx.home)}` }),
  async run(input, ctx): Promise<ToolOutcome> {
    const command = str(input.command);
    const cwd = resolvePath(str(input.cwd) ?? '.', ctx);
    const target = `${command ?? ''} · ${tidy(cwd, ctx.home)}`;
    if (!command) return failed('Ran', target, 'run_shell needs a command.');
    const g = await gate(command, cwd, str(input.reason), ctx, 'Ran');
    if ('outcome' in g) return g.outcome;
    const [fallback, max] = g.tier === 1 ? [DEFAULT_TIMEOUT_MS, MAX_TIMEOUT_MS] : [APPROVED_TIMEOUT_MS, MAX_APPROVED_TIMEOUT_MS];
    const timeoutMs = typeof input.timeout_ms === 'number' && input.timeout_ms > 0 ? Math.min(max, input.timeout_ms) : fallback;
    const r = await runCommand(g.run, cwd, { signal: ctx.signal, timeoutMs, env: ctx.env });
    // Any command can print an environment, an approved one included; credential-like values never reach the model.
    const text = maskEnv(scrub(r.output, ctx.env).replace(/\s+$/, ''));
    const rows = text ? text.split('\n') : [];
    const ended = r.aborted ? 'stopped' : r.timedOut ? `stopped after ${Math.round(timeoutMs / 1000)}s` : `exit ${r.code}`;
    const summary = `${ended} · ${rows.length ? `${rows.length} ${rows.length === 1 ? 'line' : 'lines'}` : 'no output'}`;
    const partial = r.timedOut || r.aborted ? undefined : partialCloneNote(r.output, r.code, cwd);
    const note = r.timedOut ? `\n[stopped after ${timeoutMs} ms; ask for a longer timeout_ms, or use start_background_shell]` : r.truncated ? '\n[output cut at 1 MB]' : partial ? `\n[${partial}]` : '';
    return { output: `${text || '(no output)'}\n[${ended}]${note}`, verb: 'Ran', target, summary, detail: rows, ...(r.code !== 0 ? { isError: true } : {}) };
  },
};

// How a job stands, as the rows under the input say it.
export function jobState(job: Job, now = Date.now()): string {
  const s = elapsed(job, now);
  if (job.status === 'running') return `running ${s}s`;
  if (job.status === 'done') return `done (${s}s)`;
  if (job.status === 'stopped') return `stopped (${s}s)`;
  return `exit ${job.exitCode ?? '?'} (${s}s)`;
}

function report(job: Job, lines: string[], skipped: number, intro: string): string {
  const cut = skipped ? `[${skipped} earlier lines were dropped from the buffer]\n` : '';
  return `${intro}\n${job.id} · ${job.label} · ${jobState(job)}\n${cut}${lines.length ? lines.join('\n') : '(no new output)'}`;
}

const noJobs = (verb: string, target: string) => failed(verb, target, 'Background shells are not available here.');
const unknownJob = (verb: string, id: string, ctx: ToolContext) =>
  failed(verb, id, `There is no background job ${id}. ${ctx.jobs?.list().length ? `The jobs are ${ctx.jobs.list().map((j) => `${j.id} (${j.label})`).join(', ')}.` : 'None has been started.'}`);
const idOf = (input: Record<string, unknown>) => str(input.id) ?? '';

const startBackground: Tool = {
  spec: {
    name: 'start_background_shell',
    description: `Start a shell command that keeps running in the background, such as a dev server, a test watcher or a long build, and get its id (bg-1, bg-2…). It asks the user first in the same way run_shell does. Returns after ${START_WAIT_MS / 1000} second with the first output. Then read_background_output, wait_background_job and stop_background_job work with its id. The user sees it under the input and can stop it.`,
    parameters: { type: 'object', properties: { ...commandParams, label: { type: 'string', description: 'A short name for it, such as "dev server". Default: the command.' } }, required: ['command'] },
  },
  label: (input, ctx) => ({ verb: 'Started', target: `${str(input.label) ?? str(input.command) ?? ''} · ${tidy(resolvePath(str(input.cwd) ?? '.', ctx), ctx.home)}` }),
  async run(input, ctx) {
    const command = str(input.command);
    const cwd = resolvePath(str(input.cwd) ?? '.', ctx);
    const target = `${command ?? ''} · ${tidy(cwd, ctx.home)}`;
    if (!ctx.jobs) return noJobs('Started', target);
    if (!command) return failed('Started', target, 'start_background_shell needs a command.');
    const g = await gate(command, cwd, str(input.reason), ctx, 'Started');
    if ('outcome' in g) return g.outcome;
    const job = ctx.jobs.start({ command: g.run, cwd, ...(str(input.label) ? { label: str(input.label)! } : {}) });
    // Shown as the person approved it, not as rebuilt.
    job.command = command;
    await ctx.jobs.wait(job.id, { timeoutMs: START_WAIT_MS, signal: ctx.signal });
    const { lines, skipped } = ctx.jobs.read(job.id)!;
    return {
      output: report(job, lines, skipped, `Started ${job.id} in ${tidy(cwd, ctx.home)}.`),
      verb: 'Started',
      target: `${job.label} · ${job.id}`,
      summary: jobState(job),
      detail: lines,
      ...(job.status === 'failed' ? { isError: true } : {}),
    };
  },
};

const readBackground: Tool = {
  spec: {
    name: 'read_background_output',
    description: 'Read what a background job has written since the last read, and whether it is still running.',
    parameters: { type: 'object', properties: { id: { type: 'string', description: 'The job, such as bg-1.' } }, required: ['id'] },
  },
  label: (input, ctx) => ({ verb: 'Read output of', target: `${idOf(input)}${ctx.jobs?.get(idOf(input)) ? ` · ${ctx.jobs.get(idOf(input))!.label}` : ''}` }),
  async run(input, ctx) {
    const id = idOf(input);
    if (!ctx.jobs) return noJobs('Read output of', id);
    const job = ctx.jobs.get(id);
    if (!job) return unknownJob('Read output of', id, ctx);
    const { lines, skipped } = ctx.jobs.read(id)!;
    const n = lines.length;
    return { output: report(job, lines, skipped, `Output of ${id} since the last read:`), verb: 'Read output of', target: `${id} · ${job.label}`, summary: `${n ? `${n} new ${n === 1 ? 'line' : 'lines'}` : 'nothing new'} · ${jobState(job)}`, detail: lines };
  },
};

const waitBackground: Tool = {
  spec: {
    name: 'wait_background_job',
    description: `Wait until a background job writes a line matching pattern (a regular expression, such as "ready|listening"), ends, or timeout_ms passes (at most ${MAX_WAIT_MS}). Returns its new output.`,
    parameters: {
      type: 'object',
      properties: { id: { type: 'string', description: 'The job, such as bg-1.' }, pattern: { type: 'string', description: 'Stop waiting at the first line matching this.' }, timeout_ms: { type: 'integer', description: `At most ${MAX_WAIT_MS}. Default 10000.` } },
      required: ['id'],
    },
  },
  label: (input, ctx) => ({ verb: 'Waited for', target: `${idOf(input)}${ctx.jobs?.get(idOf(input)) ? ` · ${ctx.jobs.get(idOf(input))!.label}` : ''}` }),
  async run(input, ctx) {
    const id = idOf(input);
    if (!ctx.jobs) return noJobs('Waited for', id);
    const job = ctx.jobs.get(id);
    if (!job) return unknownJob('Waited for', id, ctx);
    let pattern: RegExp | undefined;
    const given = str(input.pattern);
    if (given) {
      try {
        pattern = new RegExp(given, 'i');
      } catch {
        pattern = new RegExp(given.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      }
    }
    const timeoutMs = typeof input.timeout_ms === 'number' && input.timeout_ms > 0 ? Math.min(MAX_WAIT_MS, input.timeout_ms) : 10_000;
    const why = await ctx.jobs.wait(id, { ...(pattern ? { pattern } : {}), timeoutMs, signal: ctx.signal });
    const { lines, skipped } = ctx.jobs.read(id)!;
    const said = why === 'matched' ? `matched "${given}"` : why === 'timeout' ? `still running after ${Math.round(timeoutMs / 1000)}s` : why === 'aborted' ? 'stopped waiting' : jobState(job);
    return { output: report(job, lines, skipped, `Waited for ${id}: ${said}.`), verb: 'Waited for', target: `${id} · ${job.label}`, summary: said, detail: lines };
  },
};

const stopBackground: Tool = {
  spec: {
    name: 'stop_background_job',
    description: 'Stop a background job and everything it started.',
    parameters: { type: 'object', properties: { id: { type: 'string', description: 'The job, such as bg-1.' } }, required: ['id'] },
  },
  label: (input, ctx) => ({ verb: 'Stopped', target: `${idOf(input)}${ctx.jobs?.get(idOf(input)) ? ` · ${ctx.jobs.get(idOf(input))!.label}` : ''}` }),
  async run(input, ctx) {
    const id = idOf(input);
    if (!ctx.jobs) return noJobs('Stopped', id);
    if (!ctx.jobs.get(id)) return unknownJob('Stopped', id, ctx);
    const job = (await ctx.jobs.stop(id))!;
    const { lines, skipped } = ctx.jobs.read(id)!;
    return { output: report(job, lines, skipped, `Stopped ${id}.`), verb: 'Stopped', target: `${id} · ${job.label}`, summary: jobState(job), detail: lines };
  },
};

export const COMMAND_TOOLS = [runShell, startBackground, readBackground, waitBackground, stopBackground];
