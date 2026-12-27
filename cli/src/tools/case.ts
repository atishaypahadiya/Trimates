import { statSync } from 'node:fs';
import { join } from 'node:path';
import { LIMITS, runCase } from '../case/case.js';
import { reportText } from '../case/report.js';
import { takeSnapshot } from '../case/snapshot.js';
import { inspectorOf, notReady } from '../inspectors/index.js';
import { pageAddress, refusedFolder } from '../inspectors/runner.js';
import type { InspectorResult } from '../inspectors/types.js';
import { shortId } from '../run/ids.js';
import { type LiveRun, PHASES, type RunPlan } from '../run/types.js';
import { INSPECTORS, type Inspector } from '../ui/theme.js';
import { failed } from './fs.js';
import { holdsSecrets, oneLine, resolvePath, tidy } from './paths.js';
import type { Tool, ToolContext } from './types.js';

const TRADES: readonly Inspector[] = ['kerckhoffs', 'erlang', 'itten'];
const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
const inside = (dir: string, root: string) => dir === root || dir.startsWith(`${root}/`);

// Which model looks through the code, or why none does.
function looker(ctx: ToolContext) {
  const same = ctx.agents?.same?.(true);
  if (same?.kind === 'brain') return { brain: same.brain, name: same.name };
  return { noBrain: same?.kind === 'talks-only' ? `${same.name} is only used to talk` : same?.kind === 'agent' ? 'the model you talk with has no way yet to use these tools' : 'no model is connected' };
}

export const checkApp: Tool = {
  asksFirst: true,
  spec: {
    name: 'check_app',
    description:
      "Check the user's whole app and report what is wrong, in stories: Kerckhoffs (security), Erlang (load) and Itten (design) run all their checks on a copy of the folder as it stands, uncommitted work included, and then the user's model looks through the code with them. Use it when the user wants their app or project checked. Works with or without git. It reads only: nothing is run, so nothing is proved, and nothing in the folder changes. The user is asked once, every time.",
    parameters: {
      type: 'object',
      properties: {
        request: { type: 'string', description: 'What the user asked for, in their own words.' },
        leave_out: { type: 'array', items: { type: 'string', enum: [...TRADES] }, description: 'Only when the user narrowed the request in their own words: the ones they do not want. Left out, all three take part.' },
        target: { type: 'string', description: 'The folder to check, inside the folder Trimates was started in. Default: the working directory.' },
        url: { type: 'string', description: "For itten's checks: the address of the app's page on this computer, when its dev server is already running." },
      },
    },
  },
  label: () => ({ verb: 'Checked', target: 'the app' }),
  async run(input, ctx) {
    const fail = (why: string) => failed('Checked', 'the app', why);
    const { inspectors, permit } = ctx;
    if (!inspectors) return fail('Inspectors are not available here.');
    if (!permit) return fail("Checking the app needs the user's yes, and there is no one to ask here.");
    const target = resolvePath(str(input.target) ?? '.', ctx);
    if (!statSync(target, { throwIfNoEntry: false })?.isDirectory()) return fail(`No such folder: ${tidy(target, ctx.home)}`);
    const refused = refusedFolder(target, ctx.home);
    if (refused) return fail(`${refused[0]!.toUpperCase()}${refused.slice(1)}.`);
    if (holdsSecrets(inspectors.root, ctx.home) || !inside(target, resolvePath(inspectors.root, ctx))) return fail(`Only the folder Trimates was started in can be checked. Start Trimates in ${tidy(target, ctx.home)} to check it.`);
    if (permit.rules.mode === 'read-only') return fail('Checking the app makes a copy of it and records that in its .git, which read-only mode does not allow. run_inspector reads the project in place.');
    const leaveOut = TRADES.filter((t) => Array.isArray(input.leave_out) && input.leave_out.includes(t));
    const taking = TRADES.filter((t) => !leaveOut.includes(t));
    if (!taking.length) return fail('All three were left out, so there is nothing to check.');
    const { brain, name, noBrain } = looker(ctx);
    const scope = oneLine(tidy(target, ctx.home));
    const minutes = LIMITS.ms / 60_000;

    const page = input.url === undefined ? undefined : pageAddress(str(input.url));
    if (page && 'error' in page) return fail(`Itten cannot load that page: ${page.error}.`);
    const decision = await permit.ask({
      title: `Check ${scope}`,
      command: `check ${scope}`,
      cwd: '',
      tier: 2,
      facts: [
        ['Reads', 'a copy of the folder as it stands, uncommitted work included; files named as credentials are never shown to a model'],
        ['Runs', `${taking.map((t) => INSPECTORS[t].name).join(', ')}, read-only${page ? `; Itten opens ${oneLine(page.url)}` : ''}; none of your app's own code`],
        ['Sends', name ? `code from the folder to ${name}, the model you are talking with` : `nothing: ${noBrain}`],
        ['Changes', 'nothing in your files; git records the copy in .git until the check ends'],
        ['Costs', name ? `at most ${LIMITS.tokens.toLocaleString('en-US')} tokens and ${minutes} minutes` : 'no tokens'],
      ],
    });
    if (decision === 'no') {
      permit.declined();
      return { output: 'The user said no to checking the app. Stop here and wait for them to say what to do instead.', isError: true, failed: true, verb: 'Declined', target: 'checking the app', summary: 'You said no', detail: [] };
    }

    const id = shortId();
    const snapshot = await takeSnapshot(target, id, { home: ctx.home, signal: ctx.signal });
    if ('error' in snapshot) return fail(`The app was not checked: ${snapshot.error}.`);
    const plan: RunPlan = { id, scope, parts: taking.map((inspector) => ({ inspector, reads: snapshot.base })), phases: PHASES.filter((p) => p !== 'prove') };
    const show = (step: string) => ctx.progress?.({ run: { plan, phase: 'read', parts: taking.map((inspector) => ({ inspector, state: 'reading' as const })), step } satisfies LiveRun });
    try {
      const inspect = async (inspector: Inspector): Promise<InspectorResult | { cannot: string }> => {
        const adapter = inspectorOf(inspector)!;
        const found = await inspectors.found(adapter.id);
        if (found?.status !== 'found') return { cannot: notReady(adapter, found) };
        if (adapter.input === 'page' && !page) return { cannot: 'it checks a page your dev server is serving, and no address was given' };
        const wt = snapshot.worktree;
        return inspectors.runs.inspect(
          {
            adapter,
            path: found.path!,
            target: snapshot.at,
            ...(adapter.input === 'page' ? { url: page!.url } : wt ? { worktree: { path: wt.path, gitDir: wt.gitDir, commonDir: wt.commonDir } } : {}),
            env: ctx.env,
            home: ctx.home,
            trimatesHome: inspectors.trimatesHome,
            timeoutMs: inspectors.timeoutMs,
            signal: ctx.signal,
          },
          scope,
          undefined,
          'checking the app',
        ).done;
      };
      const request = str(input.request);
      const report = await runCase({ snapshot, inspect, ...(brain ? { brain } : { noBrain }), leaveOut, ...(request ? { request } : {}), env: ctx.env, signal: ctx.signal, boardFile: join(inspectors.trimatesHome, 'runs', id, 'board.jsonl'), said: show });
      const text = reportText(report);
      if (ctx.signal.aborted) return { ...fail('The check was stopped.'), detail: text.split('\n') };
      const told = report.stories.length;
      return { output: text, verb: 'Checked', target: scope, summary: report.noBrain ? 'by the checks alone' : `${told} ${told === 1 ? 'story' : 'stories'}, ${report.items.length - report.open.length} of ${report.items.length} places looked at`, detail: text.split('\n') };
    } finally {
      await snapshot.remove();
    }
  },
};

export const CASE_TOOLS: Tool[] = [checkApp];
