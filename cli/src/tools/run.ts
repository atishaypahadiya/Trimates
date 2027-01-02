import type { Judge } from '../run/held.js';
import { lstatSync, mkdirSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, posix, relative } from 'node:path';
import { ADAPTERS } from '../agents/adapters.js';
import { AGENT_IDS, type AgentId, AGENTS, isAgentId } from '../agents/agents.js';
import type { Brain } from '../brain/brain.js';
import { locatedIn } from '../inspectors/kerckhoffs.js';
import type { Places } from '../run/seen-places.js';
import { inspectorOf, notReady } from '../inspectors/index.js';
import { besideInspect, ITTEN_CLOSE, ITTEN_PAGES, PAGES_MOST, pagesScript } from '../inspectors/itten.js';
import { CHROMIUM_SIZE } from '../inspectors/chromium.js';
import { marked, standingIn } from '../run/stands-in.js';
import { type ChromiumNeed, chromiumNeeded, installNeeded } from './chromium.js';
import { pageAddress, refusedFolder, reportText } from '../inspectors/runner.js';
import { countOf, countsText, type Finding, type InspectorAdapter, type InspectorResult, type Located } from '../inspectors/types.js';
import { fixBranch, shortId } from '../run/ids.js';
import { changesOf } from '../run/change.js';
import { MAX_ASKED, untriedSaid, whyOf } from '../run/offers.js';
import { accountsFor, accountsIn, readAccounts } from '../run/accounts.js';
import { countable, judgeCount, readCount, routesToAsk, turnedAway, waitsForQueries } from '../run/count.js';
import { countAgain, countedSaid, type CountProof, countProof, whoIn } from '../run/count-again.js';
import { sizesBetween, sizesSaid, uncompressed, weighedIn } from '../run/sizes.js';
import { fixLoop, type Reading, readingOf, type FixResult, type FixSteps, MAX_VMS, type PolicyBrief, type ReadFinding, STRIKES } from '../run/fix-loop.js';
import { type Beside, besideSaid, type BranchProof, type Checked, checkSaid, compareControl, type ControlInput, comparedSet, type ComparedSummary, type Left, notReadSaid, onOneSaid, measuredSaid, mergeCompared, newSalt, ownAnswers, ownChecksAll, ownChecksSaid, type Plan, stillToCheck, planFor, provingControl, readBaselines, READ_AGAIN_SAID, refusedSaid, summaryOf, unprobedSaid } from '../run/control.js';
import { DESIGN_VMS, MODEL_TRIES } from '../run/design-fix.js';
import { notPutIn } from '../run/design.js';
import { examplesFor } from '../run/examples.js';
import { commitFiles } from '../run/commit-files.js';
import { mayJoin } from '../run/design-edit.js';
import { pageFor, type ProjectFiles } from '../run/dev-server.js';
import { unreadCode, unreadSaid } from '../run/unread-code.js';
import { vmMinutes } from '../run/vm-times.js';
import { noLongerInDoubt, routesProved, type SeenLive, seenLive } from '../run/live-proof.js';
import { appName } from '../run/started-app.js';
import { answersSaid, isServer, spokenOf, standsIn } from '../run/answered.js';
import { type HandedFinding, readHanded } from '../run/handed.js';
import { applyReady, readBeside } from '../run/ready.js';
import { answerUnseen, withoutAsked } from '../run/unasked.js';
import { comparedText, recordBranch } from '../run/merge.js';
import { partResult, STATIC_REASON } from '../run/proof.js';
import { oneOf, withFixes } from '../run/one-of.js';
import { version } from '../version.js';
import { closeCut, type Ended, type VmRan, findingKey, type FindingTrail, recordedFindings, reuseProof, type RecordChange, RUN_ID, RUNNING, type RunRecord, toContinue, unkeptOf, writeRecord } from '../run/record.js';
import { type SavedRecipe, saveRecipes } from '../run/recipe-saved.js';
import { saveStartCommand, saveStartCommands } from '../run/recipe.js';
import { committedGaps, gitIdentity, probeRepo } from '../run/repo.js';
import { FIX_PHASES, type LivePart, type PartResult, type Phase, PHASES, type ProvedFinding, type RunPart, type RunPlan, type RunWorktree } from '../run/types.js';
import { ACCOUNTS_MINUTES, COUNT_MINUTES, RUN_MINUTES } from '../run/vm.js';
import { browserFolder, CHECKS_BUDGET_S, checksKey, judgeChecks, projectChecks } from '../run/project-checks.js';
import { addRunWorktree, branchFromRunWorktree, changedSince, commitRunWorktree, discardInRunWorktree, headOfRunWorktree, linesSince, patchOfCommit, pruneRunWorktrees, rebuildRunWorktree, removeRunWorktree } from '../run/worktree.js';
import { redact } from '../sandbox/launch.js';
import type { Unreads } from '../run/unread.js';
import { type Inspector, INSPECTORS, capital, checksNamed, theCheck, tradeNamed } from '../ui/theme.js';
import { fixingOf } from '../ui/titles.js';
import { failed } from './fs.js';
import { askFixer, unused, type Used, usedSaid } from './ask-fixer.js';
import { type DesignToPut, PAGES_MINUTES, type PagesSeen, putDesignIn, readingPages, WITHOUT } from './design-on-branch.js';
import { lookAtApp, type OnPages } from './app-pages.js';
import { findingsForModel, PAGE_REACH } from './inspect.js';
import { appFoldersOf, blockers, checksOf, COMMAND, type Counting, countsOn, findStarts, fontsSaid, inventedSaid, names, pagesFor, policyBrief, projectHider, type Proof, proveOnCopy, type Proving, shareOut, shownAsOnMac, standInSaid, startedApp, startsOf, tryCopy, vmSaid } from './on-copy.js';
import { lockDesign } from './design-locks.js';
import { lockFixes } from './locks.js';
import { LOCK_FILE } from '../run/lock.js';
import { alteredNothing, askOffers, asTaken, keySeenSaid, nobody, type Offered, offeredIn, offersSaid, openSaid } from './offers.js';
import { asData, foldName, holdsSecrets, oneLine, projectRoot, resolvePath, tidy } from './paths.js';
import type { Tool, ToolContext, ToolOutcome } from './types.js';

const DECLINED = 'The user said no to the run. Stop here and wait for them to say what to do instead.';
// Where the checkout goes, as the person reads it; its own folder's name is made when the run starts.
const RUNS = '~/Library/Caches/Trimates/runs';

const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
const lexists = (p: string) => {
  try {
    lstatSync(p);
    return true;
  } catch {
    return false;
  }
};
const real = (p: string) => {
  try {
    return realpathSync.native(p);
  } catch {
    return p;
  }
};
const inside = (dir: string, root: string) => dir === root || dir.startsWith(root.endsWith('/') ? root : `${root}/`);
const short = (head: string) => head.slice(0, 7);

// A run that fixes what it proves: the coding agent that edits the checkout, the git name Trimates commits
// under, the branch the fixes that hold go on, and the folder of Trimates' own the attempts that do not are
// kept in.
// instead: the agent chosen with /agent that is off, when the model the person talks with fixes in its place.
type FixedBy = { name: string; who: { name: string; email: string }; branch: string; patches: string; instead?: string } & ({ agent: AgentId; path: string } | { agent: 'own'; brain: Brain });
type Fixing = FixedBy & { used: Used };

// One inspector the run asked for: what it runs and on what, or why it cannot.
// nothing: there is nothing of its kind in this project, which is no failure. pages: the script that reads the whole app
// from its page on; an older copy of Itten has none, and only the page is read.
type Part = { inspector: Inspector; adapter: InspectorAdapter; path?: string; page?: { url: string; port: number }; pages?: string; cannot?: string; nothing?: true };

async function partsFor(requested: Inspector[], given: string | undefined, target: string, ctx: ToolContext): Promise<Part[]> {
  return Promise.all(
    requested.map(async (inspector): Promise<Part> => {
      const adapter = inspectorOf(inspector)!;
      const found = await ctx.inspectors!.found(adapter.id);
      if (found?.status !== 'found') return { inspector, adapter, cannot: notReady(adapter, found) };
      if (adapter.input !== 'page') return { inspector, adapter, path: found.path };
      let url = given;
      if (!url) {
        const at = await pageFor(target, filesIn(target, ctx.home), ctx.signal, ctx.inspectors!.lsof);
        if ('nothing' in at) return { inspector, adapter, cannot: at.nothing, nothing: true };
        if ('cannot' in at) return { inspector, adapter, cannot: at.cannot };
        url = at.url;
      }
      const page = pageAddress(url);
      if ('error' in page) return { inspector, adapter, cannot: `Trimates cannot load ${oneLine(url).slice(0, 200)}: ${page.error}` };
      const pages = pagesScript(found.path);
      return { inspector, adapter, path: found.path, page, ...(pages ? { pages } : {}) };
    }),
  );
}

// The last commit's files in this folder, from its top; none known where there is no commit to read.
function filesIn(target: string, home: string): ProjectFiles | undefined {
  const state = probeRepo(target, home);
  if (state.kind !== 'git' || state.head === null) return undefined;
  const at = commitFiles(real(state.root), state.head);
  const top = relative(real(state.root), target);
  if (!at || !top) return at;
  return { files: at.files.flatMap((f) => (f.startsWith(`${top}/`) ? [f.slice(top.length + 1)] : [])), read: (f) => at.read(`${top}/${f}`) };
}

// launch.sh's own defaults, which Trimates leaves as they are; vmrun.test holds the two together.
export const VM_SIZE = '2 CPUs and 4 GiB';

const MEASURES = 'To see whether a design fix holds, Trimates opens the fixed page from the VM in a hidden browser on this Mac. For that it opens one port on 127.0.0.1, only while it measures, and the VM gets no way back to this Mac.';
const ELSEWHERE = "Trimates also fixes the same mistake on pages it didn't open, and tells you how many. The VM that tests the design fixes may take longer.";

// The one question a run asks, every run and in every mode: it writes git's record of the checkout to the
// repository's .git, and an Itten in it opens a page at an address the model chose.
async function consent(parts: Part[], scope: string, head: string | undefined, root: string, provings: Proving[], fixing: Fixing | undefined, chromium: ChromiumNeed | undefined, ctx: ToolContext, cannot: string[] = [], handed?: string, tries = false, offered = false, codeHere = false, measures = false): Promise<'yes' | ToolOutcome> {
  // Named wherever the person decides: this run may change code for what nobody has shown to be a problem.
  const unproved = fixing !== undefined && parts.some((p) => !p.cannot && p.inspector === 'erlang');
  const offers = unproved || (fixing !== undefined && offered);
  const proving = provings[0];
  const several = provings.length > 1;
  const saving = provings.some((p) => p.save);
  // The time a VM is stopped at, as runInVm works it out: a run that fixes gives one more for the project's checks, when it has any.
  const checked = fixing !== undefined && provings.some((p) => p.checked);
  const rows = parts.some((p) => !p.cannot && p.inspector === 'erlang') && provings.some(countsOn);
  const limit = RUN_MINUTES + (checked ? CHECKS_BUDGET_S / 60 : 0) + (rows ? COUNT_MINUTES + ACCOUNTS_MINUTES : 0) + (measures ? PAGES_MINUTES : 0);
  const vm = vmSaid(provings, limit);
  // Measured on this Mac, or said not to be known: a guessed time would read as a promise.
  const home = ctx.agents?.trimatesHome ?? ctx.inspectors?.trimatesHome;
  const timed = home ? vmMinutes(home) : undefined;
  const minutes = (n: number) => `${n} minute${n === 1 ? '' : 's'}`;
  const counting = rows ? `, and up to ${minutes(COUNT_MINUTES + ACCOUNTS_MINUTES)} more in each to count what its requests read` : '';
  const howLong = timed && fixing ? `about ${minutes(timed.minutes)} for each VM, one to prove${several ? ' each app' : ''} and up to ${MAX_VMS} more to check ${several ? 'its' : 'the'} fixes${tries ? ', and two more to try the locks' : ''}${checked ? `, and up to ${minutes(CHECKS_BUDGET_S / 60)} more in each for the project's own tests and CI steps` : ''}${counting}` : timed ? `about ${minutes(timed.minutes * provings.length)}${several ? `, ${minutes(timed.minutes)} for each app's VM` : ''}${counting}` : `time (not measured on this Mac yet; each VM stops after ${minutes(limit)})`;
  const reading = checksNamed(parts.filter((p) => !p.cannot && !p.page).map((p) => p.inspector));
  const page = parts.find((p) => !p.cannot && p.page);
  const who = fixing && `${fixing.who.name} <${fixing.who.email}>`;
  const checkout = Boolean(head && reading.length);
  const pageUrl = page && oneLine(page.page!.url);
  const reads = [checkout && `the last commit, ${short(head!)}, in a checkout of its own`, page && (page.pages ? `up to ${PAGES_MOST} pages of your running app, from ${pageUrl}` : `the page at ${pageUrl}`), codeHere && !checkout && 'the committed files of this folder'].filter(Boolean).join(', and ');
  const before = [chromium && 'the Chromium download first', reading.length && `${reading}, read-only`, page && `${checksNamed(['itten'])} in a headless browser`, proving && vm.runs].filter((s): s is string => Boolean(s));
  const runs = `${before.join(', then ')}${vm.besides}${fixing ? `; then ${fixing.name}, on the run's checkout only; ${checked ? "the project's own tests and CI steps also run in each VM, before the fixes and after them" : "Trimates found no tests or CI steps of the project's own to run in a VM"}` : ''}`;
  // What changes is said in this one line, so no other line can say nothing changes while this one names a file.
  const changed = [vm.otherWays ? `TRIMATES.md gets how ${several ? 'each app that starts was' : 'the app was'} started, if that is new` : saving && (several ? 'TRIMATES.md gets the start command of each app that starts' : 'TRIMATES.md gets the start command'), fixing && `fixes that hold go on ${fixing.branch}`].filter((s): s is string => Boolean(s));
  const costs = [proving && howLong, unproved && 'usually about a minute more, and a few for a large app, in a VM where a fix must not change an answer, since the app is started there as it was before, too', offers && `up to ${MAX_ASKED} more VMs, one for each offer you take`, measures && `up to ${DESIGN_VMS} more VMs to measure design fixes`, vm.more, chromium && `a ${CHROMIUM_SIZE.replace(/^about /, '')} download`, proving && `${VM_SIZE} while ${fixing || several ? 'each' : 'the'} VM runs`, fixing && `your own ${fixing.name} plan or credits`].filter((s): s is string => Boolean(s));
  const decision = await ctx.permit!.ask({
    title: fixing ? `Start a run that fixes what it proves${unproved ? ', and load problems it only reads in the code' : ''}` : 'Start a report-only run',
    facts: [
      ['Folder', oneLine(scope)],
      ['Reads', reads],
      ...(cannot.length ? [["Can't", cannot.join('; nor ')] as [string, string]] : []),
      ...(vm.starts.length ? [['Starts', `${vm.starts.join('; ')}. To start ${several ? 'one' : 'it'} another way, say no and give the command`] as [string, string]] : []),
      ['Runs', runs],
      ...(unproved ? [['Not proved', 'Trimates may also fix load problems it finds only by reading your code, without seeing them happen. It marks each one'] as [string, string]] : []),
      ...(offers ? [['Asks later', 'about each change to what your users see or can do; this yes takes none'] as [string, string]] : []),
      ['Changes', changed.length ? `${changed.join(', and ')}; nothing else in your folder` : 'nothing in your folder'],
      ['Costs', costs.length > 1 ? `${costs.slice(0, -1).join(', ')}, and ${costs.at(-1)}` : (costs[0] ?? 'nothing but time')],
      ...(fixing?.instead ? [['Instead', `${fixing.instead}, your /agent choice, is turned off in this version of Trimates, so ${fixing.name} writes the fixes; your choice is kept`] as [string, string]] : []),
    ],
    command: [
      ...(chromium ? [`${chromium.command} (once, before the run)`] : []),
      ...(head && reading.length ? [`git worktree add --detach --lock ${RUNS}/… ${short(head)}`] : []),
      `${parts.filter((p) => !p.cannot).map((p) => p.adapter.binary).join(', ')} (read-only)`,
      ...vm.commands,
      ...(fixing ? [`${fixing.agent === 'own' ? `${fixing.name}, through Trimates' own file tools` : AGENTS[fixing.agent].binary} (edits only the run's checkout)`, `git commit (in the checkout, as ${who})`, `git branch ${fixing.branch} (if a fix holds)`] : []),
    ].join('\n'),
    cwd: oneLine(tidy(root, ctx.home)),
    tier: 2,
    reason: [
      checkout
        ? `The run makes a temporary git worktree of the last commit, ${short(head!)}, recorded under .git/worktrees, with git's hooks and filters off, and removes it when the run ends. Trimates reads it with ${reading}, and changes nothing.`
        : '',
      page?.pages
        ? `For ${checksNamed(['itten'])}, Trimates opens up to ${PAGES_MOST} pages of your running app in a headless browser, starting at ${pageUrl}. The others are links on that page and pages your code names. It clicks nothing and types nothing: the one key it presses is Tab, to see where the focus goes. It signs in nowhere, and holds back whatever a page tries to send. It leaves out any address that looks like it may change something, but can't know of one that doesn't look like it. The browser can reach port ${page.page!.port} on this computer and nothing else.${checkout ? ' To say where a fix goes, Trimates also reads that checkout.' : codeHere ? ' To say where a fix goes, Trimates also reads the files of this folder that git has committed, as they are now.' : ''}`
        : page
          ? `For ${checksNamed(['itten'])}, Trimates opens ${pageUrl} in a headless browser, which can reach port ${page.page!.port} on this computer and nothing else.`
          : '',
      measures ? `${MEASURES}${fixing ? ` ${ELSEWHERE} For design points without a ready edit, ${fixing.name} gets the point, the sizes and colours around it, and the code it comes from. It gets no picture, and at most ${MODEL_TRIES} tries a point.` : ''}` : '',
      chromium ? chromium.disclosure : '',
      proving
        ? `${vm.why}${saving ? ` It saves ${several ? 'each start command that worked' : 'that start command'} to TRIMATES.md, changing nothing else there.` : ''}`
        : '',
      fixing
        ? `Then ${fixing.name} fixes each finding the VM proves, in the run's checkout: it can edit files there and nowhere else, ${fixing.agent === 'own' ? "through Trimates' own tools for reading and writing files" : 'with no shell, web or MCP'}, so it edits nothing in your folder. Where Trimates has its own edits for a finding, it puts those in first, without asking ${fixing.name}.${` Each fix that holds may get a lock, in its own commit: a line in ${LOCK_FILE} that says which mistake it mended and where, so that it is seen if it comes back.${tries ? ' For the locks that are requests to the app, two more VMs try them, one without the fixes and one with them.' : ''}`}${unproved ? ` Trimates may also fix load problems it finds only by reading your code, without seeing them happen, where it has its own edits for them. Such a fix is kept only if Trimates, reading the code again, no longer finds the problem and finds nothing new, the app answers as before in a fresh VM, and the project's own checks are no worse. If the edits do not hold, ${fixing.name} is asked to fix that problem too.` : ''}${offers ? ' After the fixes, Trimates may offer changes to what your users see or can do. It asks for each one, and tries each you take in one more VM.' : ''}${handed ? ` What check ${handed} found guides the fixes; the run proves it again itself.` : ''} Trimates makes each commit itself, as ${who}, and reproves the fixes in fresh VMs, up to ${MAX_VMS} more${several ? ` for each app` : ''}. A fix that does not hold is tried again, up to ${STRIKES} times, and its attempts are kept as patches in ${tidy(fixing.patches, ctx.home)}${measures ? ', except edits for design points, which are not kept' : ''}. The fixes that hold go on a new branch, ${fixing.branch}, for you to merge or not.`
        : '',
    ]
      .filter(Boolean)
      .join(' '),
  });
  if (decision !== 'no') return 'yes';
  ctx.permit!.declined();
  const output = chromium ? `${DECLINED} Nothing was downloaded or started. The design check (Itten) needs Chromium, which is not installed: it installs with ${chromium.command}, or the run can start without itten.` : DECLINED;
  return { output, isError: true, failed: true, verb: 'Declined', target: fixing ? 'a fix run' : 'a report-only run', summary: 'You said no', detail: [] };
}

// The agent to fix with, its name, and the git name its fixes are committed under, or why the run cannot fix.
async function fixerFor(input: Record<string, unknown>, root: string, id: string, ctx: ToolContext): Promise<FixedBy | string> {
  if (!ctx.agents) return 'Coding agents are not available here, so nothing can be fixed.';
  if (input.agent !== undefined && !isAgentId(input.agent)) return `There is no coding agent called ${oneLine(String(input.agent)).slice(0, 40)}. The agents are ${AGENT_IDS.filter((a) => !ctx.agents!.off?.(a)).join(', ')}.`;
  let agent = (input.agent as AgentId | undefined) ?? ctx.agents.chosen();
  const off = agent && ctx.agents.off?.(agent);
  if (agent && off) {
    // Never swapped unseen: the question names the model offered in its place, and the choice is not changed.
    const talker = ctx.agents.same?.(true);
    const { name } = AGENTS[agent];
    if (talker?.kind !== 'brain') return `${off} ${name} is the agent chosen to fix with, and ${talker?.kind === 'talks-only' ? `${talker.name}, a local model, does not write fixes` : 'what the user talks with cannot write them'}. Tell the user they can choose another agent with /agent, or a model that fixes with /model; their choice of ${name} is kept. A report-only run needs neither.`;
    const who = gitIdentity(root, ctx.home);
    if (!who) return "Trimates commits each fix under the user's own git name, and git has no user.name and user.email set for this repository. Ask the user to set them, then start the run again.";
    return { agent: 'own', brain: talker.brain, name: talker.name, who, branch: fixBranch(id), patches: join(ctx.agents.trimatesHome, 'runs', id, 'patches'), instead: name };
  }
  const same = agent ? undefined : ctx.agents.same?.();
  if (same?.kind === 'talks-only') return `${same.name} is a local model: it talks, but Trimates does not let it write fixes. Tell the user that fixing needs something stronger: ${ctx.agents.off?.('claude') ? '' : 'Claude Code, '}a ChatGPT plan or an API key with /model, or a coding agent with /agent. A report-only run needs none of these.`;
  if (same?.kind === 'agent') agent = same.agent;
  if (same?.kind === 'brain') {
    const who = gitIdentity(root, ctx.home);
    if (!who) return "Trimates commits each fix under the user's own git name, and git has no user.name and user.email set for this repository. Ask the user to set them, then start the run again.";
    return { agent: 'own', brain: same.brain, name: same.name, who, branch: fixBranch(id), patches: join(ctx.agents.trimatesHome, 'runs', id, 'patches') };
  }
  if (!agent) return 'No coding agent is chosen to fix with. Tell the user they can choose one with /agent; do not start the run again until they have.';
  const { name } = AGENTS[agent];
  const adapter = ADAPTERS[agent];
  if (!adapter.fix || !adapter.fence) return `${adapter.noFix ?? `${name} cannot fix code in a Trimates run`}. Tell the user, and that they can choose another agent with /agent.`;
  const path = await ctx.agents.path(agent);
  if (!path) return `${name} is not installed on this Mac. Tell the user they can choose another agent with /agent.`;
  const who = gitIdentity(root, ctx.home);
  if (!who) return "Trimates commits each fix under the user's own git name, and git has no user.name and user.email set for this repository. Ask the user to set them, then start the run again.";
  return { agent, name, path, who, branch: fixBranch(id), patches: join(ctx.agents.trimatesHome, 'runs', id, 'patches') };
}

function inspectIn(part: Part, folder: string, wt: RunWorktree | undefined, shown: string, ctx: ToolContext, onReport?: (judge: Judge) => void, on?: Omit<OnPages, 'url'> & { url?: string; locks?: readonly { check: string; file: string }[] }): Promise<InspectorResult> {
  const { done } = ctx.inspectors!.runs.inspect(
    {
      adapter: on?.adapter ?? part.adapter,
      path: on?.path ?? part.path!,
      target: folder,
      ...(part.page ? { url: on?.url ?? part.page.url } : {}),
      ...(on?.send ? { send: on.send } : {}),
      ...(on?.also?.length ? { also: on.also } : {}),
      ...(on?.files ? { files: on.files } : {}),
      ...(on?.locks ? { locks: on.locks } : {}),
      ...(wt && (!part.page || inside(folder, real(wt.path))) ? { worktree: { path: wt.path, gitDir: wt.gitDir, commonDir: wt.commonDir } } : {}),
      env: ctx.env,
      home: ctx.home,
      trimatesHome: ctx.inspectors!.trimatesHome,
      timeoutMs: ctx.inspectors!.timeoutMs,
      signal: ctx.signal,
      ...(onReport ? { onReport } : {}),
    },
    shown,
    undefined,
    'reading for the run',
  );
  return done;
}

const PROOF_WORD = { proved: 'proved', 'not-reproducible': 'not reproducible', 'couldnt-test': "couldn't test" } as const;

// Each part's findings by proof, so the model reports none as confirmed that was not: one line when they
// share a state and a reason, finding by finding when they do not.
function proofFor(p: PartResult): string | undefined {
  if (p.couldntTest || !p.findings.length) return undefined;
  const check = checksNamed([p.inspector]);
  const say = (f: PartResult['findings'][number]) => (f.proof.state === 'couldnt-test' ? `${f.proof.saw ? 'seen on a copy, and not proved' : "couldn't test"}: ${f.proof.reason}` : PROOF_WORD[f.proof.state]);
  const all = new Set(p.findings.map(say));
  if (all.size === 1) {
    const one = [...all][0]!;
    if (one === `couldn't test: ${STATIC_REASON}`) return `No finding of ${check} was proved or ruled out: ${STATIC_REASON}. Each is "couldn't test".`;
    return `Every finding of ${check} is ${one}.`;
  }
  return [`The findings of ${check}, each with its proof, for what the user asks next; none that is not proved is confirmed:`, ...p.findings.slice(0, 50).map((f) => `- ${f.rule} at ${f.file}${f.line ? `:${f.line}` : ''}${f.seen?.length ? `, seen live on ${f.seen.join(', ')}` : ''}: ${say(f)}`)].join('\n');
}

// What the model hears: what the run read and left out, each part as run_inspector would say it, and what was
// proved of it, for questions after; then that the report is already on the screen, and what to say under it.
export const UNDER_THE_REPORT =
  'The user already sees the report Trimates drew of this run, finding by finding: do not repeat it. Under it, say at most three sentences: what changed for the app, and the one thing to look at next. No counts, no list of findings, no branch name. Never call a finding confirmed that the run did not prove, and never call a scan full when checks did not run.';
const notRun = (p: Part): PartResult => ({ inspector: p.inspector, findings: [], couldntTest: p.cannot ?? `${capital(theCheck(p.adapter))} did not run.`, ...(p.nothing ? { nothing: true as const } : {}) });

// Where edits stand, and never the edits: no model is to put in what nobody can measure yet.
function pagesForModel(r: InspectorResult, fixing: boolean): string {
  const { pages } = r;
  if (!pages) return '';
  const edits = notPutIn(r.findings, fixing);
  const { door, failed, turnedAway, held, left } = pages;
  const not = [door.length && `${door.length} ask for a sign-in`, failed.length && `${failed.length} did not open`, turnedAway && `${turnedAway.join(', ')}, since the app turned away Trimates' requests for a while`, left.acts && `${left.acts} may do more than show a page`, left.more && `${left.more} are past the most it opens or one more of a kind`, left.time && `${left.time} had no time left`].filter(Boolean);
  return `Pages read: ${pages.read.join(', ')}.${not.length ? ` Not read: ${not.join('; ')}.` : ''}${held ? ` These tried to send something, which was held back, so they may look half empty: ${held.join(', ')}.` : ''}${edits ? ` The user sees the edits for some findings. ${edits} Do not put them in yourself unless the user asks.` : ''}`;
}

// Only what a VM's own failure settles is put down to the Mac or to Trimates: why an app did not start is often neither.
function endingOf(parts: PartResult[], vms: VmRan[], stopped: boolean): Ended {
  if (stopped) return { how: 'stopped', fault: 'person' };
  const asked = parts.filter((p) => !p.nothing);
  const less = asked.flatMap((p) => p.couldntTest ?? p.unproved ?? p.unfinished ?? p.partial ?? [])[0];
  if (less === undefined) return { how: 'result' };
  const failed = asked.some((p) => p.unproved) ? vms.at(-1)?.failed : undefined;
  const fault = failed === 'machine' || failed === 'provision' ? 'mac' : failed === 'wall' || failed === 'tool' ? 'trimates' : undefined;
  return { how: asked.every((p) => p.couldntTest) ? 'nothing' : 'part', ...(fault ? { fault } : {}), why: less };
}

// The counts said of each part take in all it read, so what is not the app's is named.
function apartForModel(parts: PartResult[]): string[] {
  const apart = parts.flatMap((p) => (p.couldntTest ? [] : p.findings.filter((f) => f.standsIn)));
  return apart.length ? [`Of these, ${apart.length} ${apart.length === 1 ? 'is' : 'are'} in tests and examples. They do not count as the app's: never call one an issue of the app. Trimates fixes none of them unless the user asks for it by name; then start the run with its file in named.`] : [];
}

function forModel(plan: RunPlan, parts: PartResult[], said: Map<Inspector, string>, notes: string[]): string {
  return [
    `${plan.fix ? `Fix run on ${plan.scope}: fixes go on a branch of the run's own, not into the folder.` : `Report-only run on ${plan.scope}, read-only.`}${plan.leftOut ? ` Left out: ${plan.leftOut}.` : ''}${plan.unread ? ` Trimates cannot read ${names(unreadSaid(plan.unread))} here${plan.unread.mostly ? ', which is most of this project, so never call the project clean' : ''}.` : ''}`,
    ...parts.map((p) => (p.nothing ? `${capital(tradeNamed(p.inspector))}: not checked: ${p.couldntTest}.` : p.couldntTest ? `${capital(tradeNamed(p.inspector))}: couldn't test: ${p.couldntTest}` : said.get(p.inspector)!)),
    ...parts.flatMap((p) => proofFor(p) ?? []),
    ...apartForModel(parts),
    ...notes,
    UNDER_THE_REPORT,
  ].join('\n\n');
}

// Of several apps' branches, what can be said of the one they end on: proved only when one VM ran it as it ends,
// and no app of the run was left unchecked, since a fix can touch what they share.
export function branchProofOf(proofs: BranchProof[], untested: string[] | undefined): BranchProof {
  if (proofs.length !== 1) return 'not-reproved';
  return proofs[0] !== 'not-reproved' && untested?.length ? 'to-check' : proofs[0]!;
}

const PROOFS_WORST: BranchProof[] = ['not-reproved', 'to-check', 'part-read', 'proved'];
const worstProof = (a: BranchProof | undefined, b: BranchProof): BranchProof => PROOFS_WORST.find((p) => p === a || p === b)!;

const safeName = (s: string) => s.replace(/[^A-Za-z0-9-]+/g, '_').slice(0, 80);

// The agent's fixes for each proved finding, made and reproved in rounds on the run's checkout. The agent is
// fenced to that checkout: the person's repository, Trimates' own folder and git's settings and programs stay
// protected, and only the checkout comes off that list, as the one place it may write.
// Each proved finding is first planned: which routes its fix must leave answering as they did, from the
// baselines the proving VM recorded. One with no baseline is never sent to the agent and uses no VM.
// seen: for a continued run, where the VM saw each of part's findings, kept in place of the report.
// trail is what the run's record keeps of each fix: its commit and diff, its attempts' patches and reasons.
// settled hears, after each round, the findings and trail as they stand, and the commits of the fixes that held.
// reading: what was only read, with what became of it; changes: each change tried.
type FixSoFar = { part: PartResult; reading: ProvedFinding[]; trail: Map<string, FindingTrail>; chain: string[]; changes: RecordChange[] };
// What a run fixes by besides what its VM proves: what was only read in the code, with the inspectors' own edits; the
// routes the code of the commit shows; and the code read again as it stands.
// counting: what the VM of a fix counts again, as the first one did, of all the findings rows could prove; stood: the
// counted ones a change that is in the code already mended.
// proved: the commit that the proving copy ran.
type Besides = { reading: ProvedFinding[]; routes: string[]; read: NonNullable<FixSteps['read']>; counting?: Counting; all: ProvedFinding[]; stood: ProvedFinding[]; proved: string };
// Two inspectors can name a check alike, so what is not Kerckhoffs' says whose it is.
// One offer the person took, tried alone: the findings it mends, which of the run's it is, and what the changes that already
// stand were declared to alter.
type Trying = { n: number; offered: Offered; also: Beside[] };
type Fixed = FixSoFar & { by: { model: boolean; edits: boolean }; result: FixResult; fixes: FixRecord[]; compared?: ComparedSummary; offers: Offered[] };
const trailKey = (f: ProvedFinding) => (f.inspector === 'kerckhoffs' ? findingKey(f) : `${f.inspector}\u0000${findingKey(f)}`);
const mendsOf = (list: ProvedFinding[]) => list.map((f) => ({ inspector: f.inspector, rule: f.rule, file: f.file, ...(f.line ? { line: f.line } : {}), ...(f.print ? { print: f.print } : {}), ...(f.app !== undefined ? { app: f.app } : {}) }));
const NOT_HEARD = 'the copy in the VM recorded no ordinary answer of the app before any fix, so nothing could show it still works after one';
async function fixOnCopy(part: PartResult, located: Located[], report: string, control: { baselines?: string; left: Left[]; salt: string; examples: Map<string, Record<string, unknown>>; brief?: PolicyBrief; hide?: (s: string) => string; lacking?: string; unprobed?: string }, proving: Proving, fixing: Fixing, wt: RunWorktree, folder: string, rel: string, project: string, onFix: () => void, ctx: ToolContext, besides: Besides, seen?: (SeenLive | undefined)[], settled?: (so: FixSoFar) => void, trying?: Trying): Promise<Fixed> {
  const opts = { home: ctx.home, signal: ctx.signal };
  const base = wt.head;
  const { trimatesHome, timeoutMs } = ctx.agents!;
  let copies = 0;
  let patches = 0;
  const by = { model: false, edits: false };
  let held: { commit: string; findings: Finding[] }[] = [];
  const reasons = new Map<Finding, string[]>();
  // Built before any fix of the run reached the checkout, by the caller, since a fix can move the lines the
  // reports point at.
  const hideText = control.hide ?? projectHider(folder, located, report);
  const text = (s: string) => reportText(hideText(s), ctx.env);
  // With several apps, each app's patches are named for it: two that keep the same fix would write one file.
  const named = (rule: string) => `${trying ? `offer-${trying.n}-` : ''}${proving.app?.label ? `${safeName(proving.app.key)}-` : ''}${safeName(rule)}`;
  const steps: FixSteps = {
    async agent(prompt, about) {
      by.model = true;
      return askFixer({ fixing, checkout: wt.path, folder, project, hideText, prompt, doing: `${fixingOf(about.rule)} · attempt ${about.attempt} of ${STRIKES}`, finding: about.finding }, ctx);
    },
    async ready(edits) {
      const put = applyReady(folder, edits);
      if ('refused' in put) return put;
      by.edits = true;
      return { applied: true };
    },
    read: besides.read,
    commit: (message) => commitRunWorktree(wt, base, message, opts),
    discard: () => discardInRunWorktree(wt, opts),
    rebuild: (keep) => rebuildRunWorktree(wt, base, keep, opts),
    kept: (changes) => void (held = changes),
    gaveUp: (f, reason) => void reasons.set(f, [...(reasons.get(f) ?? []), reason]),
    async savePatch(commit, name) {
      const made = await patchOfCommit(wt, commit, opts);
      if ('error' in made) return made;
      const file = join(fixing.patches, `${++patches}-${named(name)}.patch`);
      try {
        mkdirSync(fixing.patches, { recursive: true, mode: 0o700 });
        writeFileSync(file, made.patch, { mode: 0o600, flag: 'wx' });
      } catch (e) {
        return { error: (e as Error).message };
      }
      return { path: file };
    },
    async reprove(onOne) {
      // Hidden first with the values read before any fix, since a fix can move the lines the reports point at.
      const made = await tryCopy(proving, wt, folder, rel, trying ? `offer-${trying.n}` : `reproof-${++copies}`, ctx, located, { ...compareControl(compared, baselines!, control.salt, [...testable, ...standing].flatMap((x) => x.plan.owned)), ...(weighedIn(control.baselines) ? { sizes: true as const } : {}) }, hideText, undefined, { sha: base, routes: onOne.filter((r) => compared.targets.includes(r)) }, undefined, besides.counting);
      // A report missing now is no matter only where there was none to hold it against.
      const copy = control.unprobed && 'error' in made && made.rest ? made.rest : made;
      if ('error' in copy) return copy;
      // The probe not seeing a finding on a copy that lacked what it needs proves no fix, as on the proving copy.
      if (copy.lacking) return { error: `the copy with the fix answered, but ${copy.lacking}, so not seeing a finding there proves nothing` };
      const which = startedApp(proving, folder, rel, copy.seen);
      if (which) return { error: which };
      const after = shownAsOnMac(folder, [...located, ...locatedIn(report)], copy.report, ctx.env);
      // The project's own checks, against the same before the fix: one that passed and fails breaks the fix.
      // One left out that could have said something told nothing; none only when there was nothing to run.
      const c = proving.checks;
      const judged = c?.list.length ? judgeChecks(c.list, c.before, copy.checks) : undefined;
      const own = !c ? undefined : !c.list.length && !c.left.length ? { passed: 0, unchecked: [], none: true as const } : { ...(judged ?? { passed: 0, unchecked: [] }), unchecked: [...(judged?.unchecked ?? []), ...c.left.map((l) => `${l}, not run`)] };
      const shown = (s: string) => after(hideText(s));
      const [counts, who] = [copy.count ? readCount(copy.count, shown) : undefined, whoIn(copy.accounts ? readAccounts(copy.accounts, shown) : undefined)];
      const counted = (f: ProvedFinding, mended: Finding[]) => f.counted && countAgain(f, f.counted, [...new Set([...besides.stood, ...mended.filter((m) => (m as ProvedFinding).counted)])], besides.all, counts, who);
      const undone = besides.stood.flatMap((f) => ((said) => (said && said.state !== 'fixed' ? [`with it, the fix for ${f.rule} no longer held: ${said.reason}`] : []))(counted(f, trying?.offered.findings ?? [])))[0];
      const sizes = sizesBetween(weighedIn(control.baselines), weighedIn(copy.control));
      return { ...(sizes ? { sizes: { ...sizes, ...(base === besides.proved ? {} : { others: true as const }) } } : {}), ...(undone ? { lost: undone } : {}), counted: (f: Finding, mended: Finding[]) => counted(f as ProvedFinding, mended), report: copy.report, exit: copy.exit, tree: copy.tree, ...(copy.control ? { control: copy.control } : {}), ...(own ? { own } : {}), text: (s: string) => after(hideText(s)) };
    },
    byCount: (f) => (f as ProvedFinding).counted !== undefined,
    tell: onFix,
    settled: (so) => settled?.(soFar(so)),
  };
  const proved = part.findings.filter((f) => f.proof.state === 'proved');
  const taken = trying && new Set(trying.offered.findings.map(trailKey));
  const own = proved.map((whole) => {
    const { inspector: _i, proof: _p, fix: _f, ...f } = whole;
    return taken?.has(trailKey(whole)) ? asTaken(f) : f;
  });
  const baselines = readBaselines(control.baselines);
  const examples = control.examples;
  const compared = comparedSet(baselines, control.left, examples, ownAnswers(part.findings), control.brief?.loads, control.brief?.unread, control.brief?.uses);
  const provedSeen = seen && proved.map((f) => seen[part.findings.indexOf(f)]);
  const where = provedSeen ? provedSeen.map((x) => x?.where) : routesProved(report, own, text);
  const unset = control.lacking && { why: `the app answered in the VM before any fix, but ${control.lacking}, so a difference after a fix could come from that`, hint: 'give the VM what the app needs, and run again' };
  const planned = own.map((f, i) => ({ finding: f, plan: unset || planFor(f.rule, where[i], baselines, examples, compared) }));
  const { reading } = besides;
  const unprobedWhy = (list: ProvedFinding[]) => (list.every((f) => f.counted) ? undefined : control.unprobed);
  const lackingWhy = unset ? unset.why : undefined;
  // An offer goes to no model and into no fix: it waits here until the fixes stand. What could not be tried is not offered.
  const offers: Offered[] = [];
  const notOffered = new Map<ProvedFinding, string>();
  const heldBack = new Set<ProvedFinding>();
  const holdBack = (findings: ProvedFinding[], how: 'probe' | 'reading', cannot: string | undefined) => {
    for (const f of findings) {
      heldBack.add(f);
      if (cannot !== undefined) notOffered.set(f, `its fix changes what the users of the app get, and is not offered: Trimates could not try it, since ${cannot}`);
    }
    if (cannot !== undefined) return;
    const { changes, why: said, may } = findings[0]!.offer!;
    const why = findings[0]!.counted ? whyOf({ rule: findings[0]!.rule, message: countedSaid(findings[0]!.counted) }, hideText) : (said ?? whyOf(findings[0]!, (s) => redact(hideText(s), ctx.env)));
    offers.push({ findings, offer: findings[0]!.offer!, change: { kind: 'offer', held: false, mends: mendsOf(findings), before: { how, found: true, answers: statuses }, ...(may.length ? { may } : {}), offer: { changes, why, answer: 'not-asked' } }, ...(control.unprobed ? { unprobed: control.unprobed } : {}) });
  };
  const testable = planned.flatMap((x, i) => ('owned' in x.plan && (!taken || taken.has(trailKey(proved[i]!))) ? [{ finding: x.finding, plan: x.plan as Plan, whole: proved[i]! }] : []));
  // What an offer must leave mended.
  const standing = taken ? planned.flatMap((x, i) => ('owned' in x.plan && !taken.has(trailKey(proved[i]!)) && proved[i]!.fix?.state === 'fixed' ? [{ finding: x.finding, plan: x.plan as Plan }] : [])) : [];
  const before = provedSeen ? testable.map((x) => provedSeen[own.indexOf(x.finding)]) : report;
  const runs = join(trimatesHome, 'runs');
  const statuses = compared.targets.flatMap((route) => {
    const b = baselines?.[route];
    return b && 'status' in b && typeof b.status === 'number' && !trying?.also.some((x) => x.route === route) ? [{ route, status: b.status }] : [];
  });
  if (!trying) {
    for (const group of offeredIn(proved)) {
      const no = group.flatMap((f) => untriedSaid(f.rule) ?? ((p) => ('owned' in p ? [] : [p.why]))(planned[proved.indexOf(f)]!.plan))[0];
      holdBack(group, 'probe', no);
    }
    for (const f of part.findings) if (f.offer && !f.standsIn && f.proof.state === 'couldnt-test') holdBack([f], 'probe', untriedSaid(f.rule) ?? f.proof.reason);
    for (const group of offeredIn(reading)) holdBack(group, 'reading', lackingWhy ?? unprobedWhy(group) ?? (compared.targets.length ? undefined : NOT_HEARD));
    testable.splice(0, testable.length, ...testable.filter((x) => !heldBack.has(x.whole)));
  }
  const untried = (f: ProvedFinding) => lackingWhy ?? unprobedWhy([f]) ?? answerUnseen(f, baselines);
  const toRead = reading.filter((f) => !heldBack.has(f) && !untried(f));
  const waitingFix = (f: ProvedFinding): ProvedFinding => ({ ...f, fix: { state: 'open', attempts: 0, reason: notOffered.get(f) ?? openSaid(offers.find((o) => o.findings.includes(f))!.change.offer) } });
  const whereOf = (f: ProvedFinding) => `${f.file}${f.line ? `:${f.line}` : ''}${proving.app?.label && /^[A-Z]+ \//.test(f.file) ? ` in ${proving.app.label}` : ''}`;
  function soFar(result: FixResult): FixSoFar & { fixes: FixRecord[] } {
    const commitOf = (f: Finding) => held.find((c) => c.findings.includes(f))?.commit;
    const trail = new Map<string, FindingTrail>();
    const fixes: FixRecord[] = [];
    // f as the run knows it, and as the loop was given it.
    const after = (f: ProvedFinding, given: Finding, o: FixResult['outcomes'][number]): ProvedFinding => {
      const commit = commitOf(given);
      trail.set(trailKey(f), { ...(reasons.get(given) ? { reasons: reasons.get(given)! } : {}), ...(o.state === 'fixed' && commit ? { commit } : {}), ...(o.state === 'open' && o.patches.length ? { patches: o.patches.map((p) => relative(runs, p)) } : {}) });
      if (o.state === 'fixed') fixes.push({ rule: f.rule, where: whereOf(f), checked: o.checked });
      return { ...f, fix: o.state === 'fixed' ? { state: 'fixed', checked: o.checked } : { state: 'open', attempts: o.attempts, reason: o.reason } };
    };
    const findings = part.findings.map((f) => {
      const i = proved.indexOf(f);
      if (heldBack.has(f)) return waitingFix(f);
      if (i < 0 || (taken && !taken.has(trailKey(f)))) return f;
      const p = planned[i]!.plan;
      if (!('owned' in p)) return { ...f, fix: { state: 'open' as const, attempts: 0, reason: `not sent to ${fixing.name}: Trimates could not tell whether a fix would leave the app working, since ${p.why}. To make it testable: ${p.hint}` } };
      return after(f, own[i]!, result.outcomes[testable.findIndex((x) => x.finding === own[i])]!);
    });
    const read = reading.map((f) => {
      if (heldBack.has(f)) return waitingFix(f);
      const why = untried(f);
      return why ? { ...f, fix: { state: 'open' as const, attempts: 0, reason: `not tried: ${why}` } } : after(f, f, result.outcomes[testable.length + toRead.indexOf(f)]!);
    });
    const changeOf = (at: number[], given: Finding[], whole: ProvedFinding[], how: 'probe' | 'reading', first: number): RecordChange[] => {
      const o = result.outcomes[first + at[0]!];
      if (!o || (o.state === 'open' && !o.attempts)) return [];
      const commit = commitOf(given[at[0]!]!);
      const patch = o.state === 'open' ? o.patches.at(-1) : undefined;
      const may = [...(how === 'probe' ? at.flatMap((i) => testable[i]!.plan.may ?? []) : []), ...(trying?.offered.offer.may ?? [])];
      // A change holds only when each compared route answers with the status it had, but for what it was declared to alter.
      const after = { how, found: false, answers: statuses.filter((a) => !may.some((b) => b.route === a.route)) };
      return [{ kind: 'fix', held: o.state === 'fixed', mends: mendsOf(at.map((i) => whole[i]!)), ...(commit ? { commit } : {}), ...(patch ? { patch: relative(runs, patch) } : {}), before: { how, found: true, answers: statuses }, ...(o.state === 'fixed' ? { after } : {}), ...(may.length ? { may } : {}) }];
    };
    const given = testable.map((x) => x.finding);
    const changes = [...changesOf(given).flatMap((at) => changeOf(at, given, given.map((f) => proved[own.indexOf(f)]!), 'probe', 0)), ...changesOf(toRead).flatMap((at) => changeOf(at, toRead, toRead, 'reading', testable.length))];
    return { part: { ...part, findings }, reading: read, trail, chain: held.map((c) => c.commit), changes, fixes };
  }
  const standingSeen = provedSeen && standing.map((x) => provedSeen[own.indexOf(x.finding)]);
  const result: FixResult = testable.length || toRead.length ? await fixLoop(testable.map((x) => x.finding), before, text, steps, ctx.signal, testable.map((x) => x.plan), compared, control.brief, { reading: toRead as ReadFinding[], routes: besides.routes, ...(control.unprobed ? { unprobed: true } : {}), ...(trying ? { offer: { may: trying.offered.offer.may, also: trying.also, standing, ...(standingSeen ? { before: standingSeen } : {}) } } : {}) }) : { outcomes: [], proof: 'not-reproved', vms: 0, notes: [] };
  const { part: done, reading: read, trail, chain, changes, fixes } = soFar(result);
  // Each fix that held, kept as its own patch beside the attempts, so show_fix has it after the checkout is gone.
  // Not given the run's signal: a run stopped after a fix held still keeps it.
  const kept = join(dirname(fixing.patches), 'fixes');
  let n = 0;
  for (const { commit, findings } of held) {
    const mended = [...trail.values()].filter((t) => t.commit === commit);
    const made = await patchOfCommit(wt, commit, { home: ctx.home });
    const { rule } = findings[0]!;
    if ('error' in made) {
      result.notes.push(`The fix for ${rule} could not be kept as a patch: ${made.error}`);
      continue;
    }
    const file = join(kept, `${++n}-${named(rule)}.patch`);
    try {
      mkdirSync(kept, { recursive: true, mode: 0o700 });
      writeFileSync(file, made.patch, { mode: 0o600, flag: 'wx' });
      for (const t of mended) t.patch = relative(runs, file);
      for (const c of changes) if (c.commit === commit) c.patch = relative(runs, file);
    } catch (e) {
      result.notes.push(`The fix for ${rule} could not be kept as a patch: ${(e as Error).message}`);
    }
  }
  // Only a VM that ran with a fix that held compared anything after the fixes.
  return { part: done, reading: read, by, result, fixes, changes, ...(fixes.length ? { compared: { ...summaryOf(compared), ...(result.files ? { files: result.files } : {}) } } : {}), trail, chain, offers };
}

// A fix that held, as merge_run will describe it: the finding, and what was checked.
// offer: what it changes for the users, when it was an offer the person took.
export type FixRecord = { rule: string; where: string; checked: Checked; offer?: string };

const putIn = (f: ProvedFinding): Checked | undefined => (f.fix?.state === 'fixed' ? f.fix.checked : f.fix?.part);
const designRecords = (p: PartResult | undefined): FixRecord[] =>
  (p?.findings ?? []).flatMap((f) => ((checked) => (checked?.measured ? [{ rule: f.rule, where: f.cause ? `${f.cause.file}:${f.cause.line}` : f.file, checked }] : []))(putIn(f)));

// What tells an inspector what to report: a change to it can hide a problem and mend none.
const STEERS = new Set(['erlang.config.json', 'kerckhoffs.config.json', 'kerckhoffs.brief.json', 'itten.system.json', 'itten.config.json']);

// The code read again, as the checkout stands, by each inspector that read it before the fixes; base: the commit they read.
async function readAgain(runnable: Part[], before: PartResult[], wt: RunWorktree, folder: string, base: string, scope: string, ctx: ToolContext): Promise<{ found: ReadFinding[]; was?: (file: string, line: number) => number | undefined; partial?: string; unread?: Unreads; reports: Map<string, Judge> } | { error: string }> {
  const changed = await changedSince(wt, base, { home: ctx.home, signal: ctx.signal });
  if ('error' in changed) return changed;
  const steers = changed.files.find((f) => STEERS.has(foldName(f.split('/').at(-1)!)));
  if (steers) return { error: `a change of this run touches ${steers}, which tells Trimates what to report` };
  const readers = runnable.filter((p) => !p.page && before.some((b) => b.inspector === p.inspector && !b.couldntTest));
  const reports = new Map<string, Judge>();
  const parts = await Promise.all(readers.map(async (p) => partResult(p.inspector, await inspectIn(p, folder, wt, `${scope} with the fixes`, ctx, (judge) => void reports.set(p.inspector, judge)))));
  const lost = parts.find((p) => p.couldntTest);
  if (lost) return { error: `${checksNamed([lost.inspector])} could not be run again: ${lost.couldntTest}` };
  const partial = parts.flatMap((p) => (p.partial ? [`${INSPECTORS[p.inspector].name}: ${p.partial}`] : [])).join('; ');
  const listOf = (all: PartResult[]) => (all.every((p) => !p.partial || p.notRead) ? all.flatMap((p) => p.notRead ?? []) : undefined);
  const [was, now] = [listOf(before.filter((b) => readers.some((p) => p.inspector === b.inspector))), listOf(parts)];
  const lines = await linesSince(wt, base, { home: ctx.home, signal: ctx.signal });
  const rel = relative(wt.path, folder);
  return { found: parts.flatMap((p) => p.findings), ...(lines ? { was: (file: string, line: number) => lines(rel ? `${rel}/${file}` : file, line) } : {}), reports, ...(partial ? { partial, unread: { ...(was ? { before: was } : {}), ...(now ? { now } : {}), changed: changed.files } } : {}) };
}

// The other inspectors, on the fixed checkout: Erlang reads the code again when the fixes changed any, and
// says what it finds that it did not before; Itten cannot, since the page it reads is served from the
// person's folder.
async function crossCheck(runnable: Part[], results: Map<Inspector, PartResult>, wt: RunWorktree, folder: string, base: string, scope: string, ctx: ToolContext): Promise<string[]> {
  const out: string[] = [];
  const erlang = runnable.find((p) => p.inspector === 'erlang');
  const before = results.get('erlang');
  if (erlang && before && !before.couldntTest && !ctx.signal.aborted) {
    const changed = await changedSince(wt, base, { home: ctx.home, signal: ctx.signal });
    if ('error' in changed) out.push(`Load (Erlang): the fixed code was not read again: ${changed.error}.`);
    else if (changed.files.length) {
      const after = partResult('erlang', await inspectIn(erlang, folder, wt, `${scope} with the fixes`, ctx));
      if (after.couldntTest) out.push(`Load (Erlang): the fixed code couldn't be tested: ${after.couldntTest}.`);
      else {
        // By check and file, since a fix moves the lines below it.
        const key = (f: { rule: string; file: string }) => `${f.rule}\u0000${f.file}`;
        const had = new Map<string, number>();
        for (const f of before.findings) had.set(key(f), (had.get(key(f)) ?? 0) + 1);
        const added = after.findings.filter((f) => {
          const n = had.get(key(f)) ?? 0;
          had.set(key(f), n - 1);
          return n <= 0;
        });
        out.push(added.length ? `Load (Erlang): reading the fixed code, Trimates found ${added.length} it did not find before: ${added.slice(0, 10).map((f) => `${f.rule} at ${f.file}${f.line ? `:${f.line}` : ''}`).join('; ')}.` : 'Load (Erlang): reading the fixed code, Trimates found nothing it had not found before.');
      }
    }
  }
  if (runnable.some((p) => p.inspector === 'itten') && !results.get('itten')?.findings.some((f) => f.fix?.state === 'fixed' || putIn(f))) out.push("Design (Itten): the fixes couldn't be tested: the page is served from the user's folder, not from the fix branch.");
  return out;
}

const BRANCH_SAID: Record<BranchProof, string> = {
  proved: 'A fresh VM reproved the branch as it stands.',
  'part-read': 'A fresh VM ran the branch as it stands: what it had proved it no longer saw, and the app answered as before. The fixes for what was only read in the code are not proved; say so.',
  'to-check': 'A fresh VM ran the branch as it stands and no longer saw what was fixed, but the branch is not proved until the user has checked what is named below; say so.',
  'not-reproved': 'The branch as it stands was not reproved as a whole; say so.',
};

// What a page did with an edit in is told in the page's words, so the model hears only that the report says it.
function designFixSaid(f: ProvedFinding): string {
  const checked = f.fix?.state === 'fixed' ? (f.fix.checked ?? { routes: [], answers: [] }) : f.fix?.part;
  if (!checked) return 'not on the branch; the report says why.';
  const { measured, own } = checked;
  return `put on the branch${measured ? `: ${measuredSaid(measured)}` : '.'}${unprobedSaid(checked)}${ownChecksSaid(own)}`;
}

// What the model hears of the fixes: where they are, each proved finding's outcome, and what is the user's to do.
function fixesForModel(fixing: Fixing, by: { model: boolean; edits: boolean }, done: PartResult[], branch: string | undefined, proven: BranchProof, patched: boolean, notes: string[], checks: string[], compared: ComparedSummary | undefined, ctx: ToolContext): string[] {
  const tried = done.find((p) => p.inspector === 'kerckhoffs')?.findings.filter((f) => f.fix) ?? [];
  const read = done.find((p) => p.inspector === 'erlang')?.findings.filter((f) => f.fix) ?? [];
  const design = done.find((p) => p.inspector === 'itten')?.findings.filter((f) => f.design && f.fix) ?? [];
  if (!tried.length && !read.length && !design.length) return ["Nothing was fixed: the VM proved none of the security findings (Kerckhoffs), so the coding agent was not asked to fix any. Nothing in the user's folder changed."];
  const openSaid = (f: ProvedFinding) => (f.fix?.state !== 'open' ? '' : f.fix.attempts ? `still open after ${f.fix.attempts} ${f.fix.attempts === 1 ? 'attempt' : 'attempts'}: ${f.fix.reason}` : `still open: ${f.fix.reason}`);
  const readFixSaid = (c: Checked) => `fixed, found by reading and not proved: ${READ_AGAIN_SAID}.${sizesSaid(c.sizes)}${notReadSaid(c)}${onOneSaid(c)}${c.own ? ownChecksSaid(c.own) : ''}${checkSaid(c.check)}${c.own?.unchecked.length || c.check ? ' Tell the user to check that before they merge' : ''}`;
  const all = [...tried, ...read, ...design];
  return [
    [
      branch
        ? `Fixes by ${names([...(by.model || !by.edits ? [fixing.name] : []), ...(by.edits ? ["Trimates' own edits"] : [])])}, on a new branch in the user's repository, ${branch}; nothing in their folder changed. ${BRANCH_SAID[proven]}`
        : "No fix held, so no branch was made; nothing in the user's folder changed.",
      ...tried.map((f) => `- ${f.rule} at ${f.file}${f.line ? `:${f.line}` : ''}: ${f.fix!.state === 'fixed' ? `fixed${f.fix!.checked ? `: Trimates ran the check on ${f.fix!.checked.routes.join(', ')} again and no longer saw it${f.fix!.checked.answers.length ? `, and ${f.fix!.checked.answers.map((a) => `${a.route} still answers ${a.status}${a.signIn ? ' to a sign-in with a wrong password' : ''}`).join(', ')} as before` : ''}${f.fix!.checked.check ? `.${checkSaid(f.fix!.checked.check)} Tell the user this fix is not proved until they check these` : ''}${refusedSaid(f.fix!.checked) ? `.${refusedSaid(f.fix!.checked)} Tell the user this fix is not proved until they check it` : ''}${f.fix!.checked.besides?.length ? `.${besideSaid(f.fix!.checked)} Tell the user this fix is not proved until they check it` : ''}${f.fix!.checked.own ? `.${ownChecksSaid(f.fix!.checked.own)}${f.fix!.checked.own.unchecked.length ? ' Tell the user this fix is not proved until those checks pass' : ''}` : ''}` : ''}` : openSaid(f)}`),
      ...read.map((f) => `- ${f.rule} at ${f.file}${f.line ? `:${f.line}` : ''}: ${f.fix!.state === 'fixed' && f.fix!.checked?.read ? readFixSaid(f.fix!.checked) : f.fix!.state === 'fixed' && f.fix!.checked?.counted ? `fixed. ${countedSaid(f.counted!)}.${stillToCheck(f.fix!.checked)}` : `${openSaid(f)}${f.counted ? `. ${countedSaid(f.counted)}` : ''}`}`),
      ...design.map((f) => `- ${f.rule} at ${f.cause ? `${f.cause.file}:${f.cause.line}` : f.file}: ${designFixSaid(f)}`),
      ...(all.some((f) => f.fix!.state === 'fixed' || putIn(f)) && compared ? [comparedText(compared), `Only those requests were checked. ${ownChecksAll(all.filter((f) => f.fix!.state === 'fixed' || putIn(f)).map((f) => putIn(f)?.own))} Say so.`] : []),
      ...(patched ? [`The attempts that did not hold are kept as patches in ${tidy(fixing.patches, ctx.home)}.`] : []),
      ...notes,
      ...checks,
      ...(branch ? ["Merging the branch, or opening a pull request for it, is the user's choice: do neither unless they ask, and then with merge_run, which opens a pull request unless they ask for a merge."] : []),
    ].join('\n'),
  ];
}

export const startRun: Tool = {
  asksFirst: true,
  spec: {
    name: 'start_run',
    description:
      "Start a report-only run on the project: Trimates reads a clean checkout of its last commit with the checks you choose, side by side, and the user gets one report. Nothing in the project changes. It asks the user first, every time, since git records the checkout in the project's .git until the run ends. Use it when the user wants their app or project checked; use run_inspector for one quick scan, or a folder that is not in a git repository. kerckhoffs is security and erlang is load, on the code; itten is design, on up to ten pages of the app the user's dev server is already serving on this computer, from the one you give as url; its fixes are told, and with fix the ready ones go on the branch when the pages, measured in a VM with them, are better and nowhere worse. To the user, Trimates is the one who does all of it, and those names are only labels. The security findings are then tried on a copy of the app in a fresh VM on this Mac, when it can run one: proved, not reproducible, or couldn't test, with why. The load and design findings stay couldn't test for now. With fix, each finding the VM proves is then fixed in the run's own checkout, by Trimates' own edits or by the user's coding agent; so are the load problems found by reading that Trimates has edits for, which are never proved. Then Trimates reproves the fixes in fresh VMs and puts those that hold on a new branch; set fix only when the user has asked for the findings to be fixed.",
    parameters: {
      type: 'object',
      properties: {
        inspectors: { type: 'array', items: { type: 'string', enum: Object.keys(INSPECTORS) }, description: 'Which checks the request needs, at least one.' },
        url: { type: 'string', description: 'For itten: the address of the page to start at on this computer, such as http://localhost:5173/. Left out, it is the dev server already running from this project.' },
        target: { type: 'string', description: 'The folder to run on, inside the folder Trimates was started in; relative to the working directory. Default: the working directory.' },
        start: { type: 'string', description: "The one command that starts the app, only as the user gave it, for when a run said it could not tell or the app did not start. Otherwise leave it out: Trimates reads TRIMATES.md, or finds it in the repository's files and asks." },
        starts: { type: 'object', additionalProperties: { type: 'string' }, description: "When the folder holds several apps: each app's start command as the user gave it, by the app's folder from the top of the repository (\".\" for the top), as a run named it. Only for apps a run could not start or start right; Trimates finds the rest itself." },
        fix: { type: 'boolean', description: "true only when the user asked, in their own words, for what the run proves to be fixed (such as 'fix them'). Needs kerckhoffs. The user is asked once, for the whole run." },
        handed: { type: 'string', description: 'With fix: the id a check gave when it handed over what it found, only as it gave it.' },
        agent: { type: 'string', enum: [...AGENT_IDS], description: 'With fix: fix with this installed agent instead of the one chosen with /agent.' },
        named: { type: 'array', items: { type: 'string' }, description: 'With fix: only when the user asked, by name, for an issue in a test or an example to be fixed: its file as the report gave it, from the folder the run is on. Trimates leaves the others in tests and examples alone.' },
        continue: { type: 'string', description: 'Only when the user asks to continue a run that stopped or crashed: "last", or the run\'s id. It takes the checks and fix from that run unless given, reuses what its VM proved and tries only the fixes still open. The user is asked first, as for any run.' },
      },
    },
  },
  label: (input) => ({ verb: 'Ran', target: input.fix === true ? 'a fix run' : 'a report-only run' }),
  async run(input, ctx): Promise<ToolOutcome> {
    const trimatesHome = ctx.agents?.trimatesHome ?? ctx.inspectors?.trimatesHome;
    // The run to continue, read before anything else so it can say which inspectors ran and whether it fixed.
    let from: RunRecord | undefined;
    if (input.continue !== undefined) {
      const which = str(input.continue);
      if (!which || (which !== 'last' && !RUN_ID.test(which))) return failed('Ran', 'a run', 'continue is "last" or a run id.');
      if (!trimatesHome) return failed('Ran', 'a run', "Trimates' own folder is not available here, so it has no record of a run to continue.");
      const found = toContinue(trimatesHome, real(resolvePath(str(input.target) ?? '.', ctx)), which, (p) => tidy(p, ctx.home));
      if ('error' in found) return failed('Ran', 'a run', `${found.error} Nothing was started. Tell the user, and start a fresh run only if they ask for one.`);
      from = found.record;
      input = { ...input, inspectors: input.inspectors ?? from.inspectors, fix: input.fix ?? from.fix };
    }
    // With nobody to write a fix the run still reports, and says what a fix needs.
    const fixer = input.fix === true ? ((input.agent as AgentId | undefined) ?? ctx.agents?.chosen()) : undefined;
    const noModel = input.fix === true && (!fixer || !!ctx.agents?.off?.(fixer)) && ctx.agents?.same?.(true)?.kind === 'none';
    const fix = input.fix === true && !noModel;
    const what = fix ? 'a fix run' : 'a report-only run';
    const fail = (message: string) => failed('Ran', what, message);
    if (!ctx.inspectors) return fail('The checks are not available here.');
    const asked = Array.isArray(input.inspectors) ? input.inspectors : [];
    const requested = [...new Set(asked.filter((i): i is Inspector => typeof i === 'string' && Object.hasOwn(INSPECTORS, i)))];
    if (!requested.length || requested.length !== new Set(asked).size) return fail(`Name the checks to run, in inspectors, from ${Object.keys(INSPECTORS).join(', ')}.`);
    if (fix && !requested.includes('kerckhoffs')) return fail('Trimates fixes only what it proves in the security check (Kerckhoffs), and load problems it has edits for, and it tries the app after each fix with that same check: start the run with kerckhoffs among the inspectors.');

    const target = real(resolvePath(str(input.target) ?? '.', ctx));
    let folder = false;
    try {
      folder = statSync(target).isDirectory();
    } catch {}
    if (!folder) return fail(`No such folder: ${tidy(target, ctx.home)}`);
    const refused = refusedFolder(target, ctx.home);
    if (refused) return fail(`${refused[0]!.toUpperCase()}${refused.slice(1)}.`);
    // The folder Trimates was started in, not the repository around it: a run on more of a monorepo starts
    // Trimates at its root.
    const started = real(ctx.inspectors.root);
    if (holdsSecrets(started, ctx.home)) return fail('A run reads only the folder Trimates was started in, and it was started in the home folder. Start Trimates in a project folder; for another folder, use run_inspector, which asks first.');
    if (!inside(target, started)) return fail(`A run reads only the folder Trimates was started in, ${tidy(started, ctx.home)}. To run on more of the repository, start Trimates at its root; for another folder, use run_inspector, which asks first.`);
    const project = real(projectRoot(started));
    if (!ctx.permit) return fail("A run needs the user's yes, and there is no one to ask here.");

    const parts = await partsFor(requested, str(input.url), target, ctx);
    const runnable = parts.filter((p) => !p.cannot);
    // Itten's browsers, when missing, are part of the run's one question. Read-only mode runs nothing, and
    // says the command that would install them.
    const itten = runnable.find((p) => p.inspector === 'itten');
    const needed = itten && (await chromiumNeeded(ctx, itten.path!));
    if (ctx.permit.rules.mode === 'read-only') return fail(`A run records a temporary checkout in the project's .git, which read-only mode does not allow. run_inspector reads the project in place; or the user can leave read-only mode with shift+tab.${needed && 'error' in needed ? ` ${needed.error}` : ''}`);
    const chromium = needed && !('error' in needed) ? needed : undefined;
    if (!runnable.length) return fail(`No check could run. ${parts.map((p) => `${capital(p.cannot!)}.`).join(' ')}`);
    const checkout = runnable.some((p) => !p.page);

    let repo: { root: string; head: string; rel: string; dirty: boolean } | undefined;
    if (checkout) {
      const state = probeRepo(target, ctx.home);
      if (state.kind === 'none') return fail(`${tidy(target, ctx.home)} is not in a git repository, so there is no commit to check out. run_inspector reads a folder in place.`);
      if (state.kind === 'unsafe') return fail(`Trimates will not check out this repository: ${state.why}.`);
      if (state.head === null) return fail('This repository has no commits yet, so there is nothing to check out.');
      repo = { root: real(state.root), head: state.head, rel: relative(real(state.root), target), dirty: state.dirty };
    }
    let stale: string | undefined;
    if (from && from.head !== repo?.head) {
      stale = repo ? `Run ${from.id} was on ${short(from.head)}, and the last commit is now ${short(repo.head)}, so nothing of it is reused: this starts a fresh run.` : `Run ${from.id} read code this run does not, so nothing of it is reused: this starts a fresh run.`;
      from = undefined;
    }

    const scope = tidy(target, ctx.home);
    // What a check handed over guides the fixes and proves nothing: this run proves again what it can.
    const handedId = fix ? str(input.handed) : undefined;
    if (handedId !== undefined && !RUN_ID.test(handedId)) return fail('handed is the id a check gave when it handed over what it found.');
    const got = handedId && repo && trimatesHome ? await readHanded(trimatesHome, handedId, repo.head, repo.rel) : undefined;
    const handed = got && 'findings' in got ? got : undefined;
    const id = shortId();
    const reads = (p: Part): string => (p.page ? (p.pages ? `up to ${PAGES_MOST} pages of the running app, from ${p.page.url}` : `the page at ${p.page.url}`) : `the code at ${short(repo!.head)}`);
    const plan: RunPlan = {
      id,
      scope,
      parts: parts.map((p): RunPart => ({ inspector: p.inspector, ...(p.cannot ? {} : { reads: reads(p) }) })),
      phases: fix ? FIX_PHASES : PHASES,
      ...(fix ? { fix: true } : {}),
    };
    const leftOut = [...(repo?.dirty ? [`uncommitted changes, since the code is read at ${short(repo.head)}`] : []), ...(repo ? committedGaps(repo.root, repo.head, repo.rel) : [])];
    if (leftOut.length) plan.leftOut = leftOut.join('; ');

    const given = str(input.start);
    if (given !== undefined && !COMMAND.test(given)) return fail('start is one command on one line, of printable characters, at most 300.');
    // Kerckhoffs alone is proved on a copy for now; the reason any finding of its is not stands in its place.
    const givenStarts = startsOf(input.starts);
    if (typeof givenStarts === 'string') return fail(givenStarts);
    let provings: Proving[] = [];
    let noProof: string | undefined;
    let appQuestion: string | undefined;
    let beside: string[] = [];
    let skipped: { dir: string; why: string }[] = [];
    let savedRecipes: Record<string, SavedRecipe> = {};
    const kerckhoffs = runnable.find((p) => p.inspector === 'kerckhoffs');
    if (kerckhoffs && repo) {
      const unread = unreadCode(commitFiles(repo.root, repo.head)?.files ?? [], repo.rel);
      if (unread) plan.unread = unread;
      const starts = findStarts({ root: repo.root, head: repo.head, rel: repo.rel, target, project, scope, binary: kerckhoffs.path!, ...(given !== undefined ? { given } : {}), givenStarts, mostlyUnread: plan.unread?.mostly === true }, ctx);
      if ('error' in starts) return fail(starts.error);
      ({ provings, noProof, appQuestion, beside, skipped, savedRecipes } = starts);
    }
    const proving = provings[0];
    let fixing: Fixing | undefined;
    if (fix) {
      if (!kerckhoffs || !repo) return fail(`Trimates fixes only what it proves in the security check (Kerckhoffs), and ${kerckhoffs ? 'there is no commit to check out' : `that check cannot run: ${parts.find((p) => p.inspector === 'kerckhoffs')?.cannot ?? 'it is not installed'}`}.`);
      if (!proving) {
        const startAsk = noProof?.startsWith('Trimates could not tell how to start the app') ? ' Ask the user for the command that starts the app, then start the run again with it as start.' : noProof?.startsWith('Trimates found no command that starts an app here') ? ' If it does serve something, the user can give the command that starts it; without one, a run that only reads works.' : '';
        return fail(`Fixes are made only for findings proved in a fresh VM, and that cannot happen here: ${noProof}.${startAsk}`);
      }
      const fixer = await fixerFor(input, repo.root, id, ctx);
      if (typeof fixer === 'string') return fail(fixer);
      fixing = { ...fixer, used: unused() };
      // Only a run that fixes runs the project's own checks, before a fix and after it.
      const files = commitFiles(repo.root, repo.head);
      const browser = files && browserFolder(files);
      for (const p of provings) {
        // Not read is not none: the question then says what a VM may run.
        p.checked = !files || projectChecks(files, appFoldersOf(p, repo!.rel)).checks.length > 0;
        if (browser !== undefined && p.checked) p.browser = browser;
      }
    }

    // A continued run asks the same one question, saying first what it continues or why it cannot.
    const since = from
      ? `This continues run ${from.id}, which ${from.state === 'stopped' ? 'stopped' : 'ended without finishing'} in its ${from.phase} phase: ${from.proved ? `what its VM proved is reused if Trimates finds the same again${fix ? ', and only the fixes still open are tried' : ''}` : 'its VM had proved nothing yet, so this is that run again from the start'}.`
      : stale;
    const told = [since, noModel ? 'No model is connected, so this run reports and fixes nothing.' : undefined].filter(Boolean).join(' ');
    // What of the folder git has committed: the only code the design check is given, since the fence starts no git to say what is ignored.
    const committed = itten?.pages ? filesIn(target, ctx.home) : undefined;
    // An older copy of Itten measures no page twice, and its edits are told as in a run that only reports.
    const lookScript = fixing && itten?.pages && committed ? besideInspect(itten.path!, 'look.js') : undefined;
    const permit = ctx.permit;
    const asking: ToolContext = told ? { ...ctx, permit: { ...permit, ask: (r) => permit.ask({ ...r, ...(from && r.title ? { title: `Continue run ${from.id}: ${r.title[0]!.toLowerCase()}${r.title.slice(1)}` } : {}), reason: `${told} ${r.reason}` }) } } : ctx;
    const yes = await consent(parts, scope, repo?.head, repo?.root ?? project, provings, fixing, chromium, asking, [
      ...parts.filter((p) => p.cannot && !p.nothing).map((p) => `run ${checksNamed([p.inspector])}: ${p.cannot}`),
      ...(plan.unread ? [`read ${names(unreadSaid(plan.unread))}`] : []),
      ...(kerckhoffs && !proving && noProof ? [`try what it finds on a running app: ${noProof}`] : []),
    ], handed && handedId, handed?.findings.some((f) => f.plan && requested.includes(f.inspector)), handed?.findings.some((f) => f.offer && f.inspector !== 'itten' && requested.includes(f.inspector)), committed !== undefined, lookScript !== undefined && provings.length === 1);
    if (yes !== 'yes') return yes;
    // The run's record, kept from here to its end; a run on a page alone has no commit to keep it by.
    let record: RunRecord | undefined;
    let notKept: string | undefined;
    const trails = new Map<string, FindingTrail>();
    const trailOf = (f: ProvedFinding) => trails.get(trailKey(f));
    const save = (change: Partial<RunRecord>) => {
      if (!record) return;
      Object.assign(record, change, { updatedAt: new Date().toISOString() });
      notKept ??= writeRecord(trimatesHome!, record, ctx.env);
    };
    // A copy turned another way shares the list, so each VM stands in one.
    for (const p of provings) p.ran = [];
    if (repo && trimatesHome) {
      closeCut(trimatesHome, ctx.env);
      const now = new Date().toISOString();
      record = { version: 1, id, folder: target, repo: repo.root, head: repo.head, ...(proving ? { start: proving.start } : {}), inspectors: requested, fix, phase: 'plan', state: 'running', pid: process.pid, startedAt: now, updatedAt: now, trimates: version(), by: ctx.by ?? 'program', findings: [], ...(from ? { continues: from.id } : {}) };
      RUNNING.add(id);
      save({});
      if (from) writeRecord(trimatesHome, { ...from, ended: from.ended ?? { how: 'cut-off' }, state: 'continued', continuedBy: id }, ctx.env);
    }
    if (itten && chromium) {
      const ready = await installNeeded(ctx, chromium);
      if (ready !== true) {
        itten.cannot = ready.error;
        runnable.splice(runnable.indexOf(itten), 1);
        plan.parts = plan.parts.map((rp) => (rp.inspector === 'itten' ? { inspector: 'itten' } : rp));
      }
    }
    const asks: string[] = [];
    const shownLater: string[] = [];
    if (!proving && noProof?.startsWith('Trimates could not tell how to start the app')) asks.push('To prove the security findings (Kerckhoffs), Trimates needs the command that starts the app. Ask the user for it, then start the run again with it as start.');
    if (provings.length && appQuestion) asks.push(`Trimates could not tell how one app starts. Ask the user: ${appQuestion} Then start the run again with the answer in starts, under that app's folder.`);
    let savedStart = false;
    // Only a start command that brought its app up in the VM is kept, so TRIMATES.md never remembers a guess
    // that failed.
    const worked: Record<string, string> = {};
    const kept: Record<string, SavedRecipe | undefined> = {};
    const remember = (p: Proving) => {
      const dir = p.app?.dir ?? repo!.rel;
      if (p.said) shown.push(p.said);
      shown.push(...standInSaid(p), ...fontsSaid(p));
      if (p.invented?.length) shown.push(`${p.app?.label ? `${p.app.label}: ` : ''}${inventedSaid(p.invented)}.`);
      if (p.save) worked[dir] = p.start;
      if (p.kept !== undefined) kept[dir] = p.kept ?? undefined;
    };
    const saveWorked = () => {
      const changed = Object.fromEntries(Object.entries(kept).filter(([dir, k]) => JSON.stringify(k) !== JSON.stringify(savedRecipes[dir])));
      if (Object.keys(changed).length) {
        const notSaved = saveRecipes(project, changed);
        if (notSaved) shown.push(`How the app started was not saved: ${notSaved}.`);
        else savedStart = true;
      }
      if (!Object.keys(worked).length) return;
      const one = provings.length === 1 && (!provings[0]!.app || provings[0]!.app.dir === repo!.rel);
      const notSaved = one ? saveStartCommand(project, provings[0]!.start) : saveStartCommands(project, worked);
      if (notSaved) shown.push(`The start ${one ? 'command was' : 'commands were'} not saved: ${notSaved}.`);
      else savedStart = true;
    };
    const live = new Map<Inspector, LivePart>(parts.map((p) => [p.inspector, p.cannot ? { inspector: p.inspector, state: 'done', result: notRun(p) } : { inspector: p.inspector, state: 'waiting' }]));
    let now: Phase = 'plan';
    let step: string | undefined;
    const tell = (phase: Phase) => {
      if (record && FIX_PHASES.indexOf(phase) > FIX_PHASES.indexOf(record.phase)) save({ phase });
      if (phase !== now) step = undefined;
      now = phase;
      ctx.progress?.({ run: { plan, phase, parts: [...live.values()], ...(step ? { step } : {}) } });
    };
    for (const p of provings)
      p.step = (said) => {
        step = said;
        tell(now);
      };
    tell('plan');

    // What went wrong around the parts, for the person on the screen; the model is told to pass it on.
    const shown: string[] = [...shownLater, ...(noModel ? ['Nothing was fixed, since no model is connected. Connect a model with /model, or choose a coding agent with /agent, then type /run fix.'] : [])];
    if (got && 'error' in got) shown.push(`${got.error[0]!.toUpperCase()}${got.error.slice(1)}, so this run uses only what it finds itself.`);
    if (handed?.dropped) shown.push(`${handed.dropped} of the findings check ${handedId} handed over could not be read, so ${handed.dropped === 1 ? 'it was' : 'they were'} left out.`);
    for (const p of handed?.plansRefused ?? []) shown.push(`The requests check ${handedId} handed over for ${asData(p.rule)} at ${asData(p.file)} were left out: ${asData(p.why)}.`);
    for (const p of handed?.offersRefused ?? []) shown.push(`The offer check ${handedId} handed over for ${asData(p.rule)} at ${asData(p.file)} was left out with its edits: ${asData(p.why)}.`);
    const strays = handed?.findings.filter((h) => !requested.includes(h.inspector)).length ?? 0;
    if (strays) shown.push(`Of what check ${handedId} handed over, ${strays} ${strays === 1 ? 'finding is' : 'findings are'} for a check that is not in this run.`);
    let wt: RunWorktree | undefined;
    if (repo) {
      await pruneRunWorktrees(repo.root, { home: ctx.home, signal: ctx.signal });
      const made = await addRunWorktree(repo.root, repo.head, id, { home: ctx.home, signal: ctx.signal });
      if ('error' in made) {
        save({ state: 'stopped' });
        RUNNING.delete(id);
        return { ...fail(`Trimates could not make the run's checkout: ${made.error}`), summary: "could not make the run's checkout" };
      }
      wt = made;
    }
    const results = new Map<Inspector, PartResult>();
    const fixNotes: string[] = [];
    const continued: string[] = [];
    const crossChecks: string[] = [];
    let branch: string | undefined;
    let proven: BranchProof = 'not-reproved';
    let compared: ComparedSummary | undefined;
    let patched = false;
    let located: Located[] = [];
    let places: Places | undefined;
    let routes: string[] = [];
    let chain: string[] = [];
    let fixHead: string | undefined;
    const said = new Map<Inspector, string>();
    let changes: RecordChange[] = [];
    const fixedBy = { model: false, edits: false };
    const alsoBy = (by: typeof fixedBy) => {
      fixedBy.model ||= by.model;
      fixedBy.edits ||= by.edits;
    };

    // What is in a test or an example is told apart and left alone. One the person asked for by name is a finding like any other.
    const inCommitNow = repo && commitFiles(repo.root, repo.head);
    const askedFor = new Set(fixing && Array.isArray(input.named) ? input.named.flatMap((n) => (typeof n === 'string' ? [n.replace(/^\.\//, '').replace(/:\d+$/, '')] : [])) : []);
    const standsInFor = inCommitNow ? standingIn(inCommitNow, repo!.rel, provings.flatMap((p) => (p.app ? [p.app.dir] : []))) : () => undefined;
    const toldApart = (p: PartResult): PartResult => (p.couldntTest ? p : { ...p, findings: marked(p.findings, (f) => (askedFor.has(f.file) ? undefined : standsInFor(f))) });

    // Each finding with what a check handed over of it; the run's own edits come before a check's.
    // What either calls an offer is one, and then no edits go in as a fix.
    const guided = (f: ProvedFinding, _: number, all: ProvedFinding[]): ProvedFinding => {
      const h = handed && oneOf(handed.findings, f, all);
      const { ready, offer: own, ...rest } = h ? { ...(h.sort ? { sort: h.sort } : {}), ...(h.shown ? { shown: h.shown } : {}), ...(h.cause ? { cause: h.cause } : {}), ...(h.ready ? { ready: h.ready } : {}), ...f } : f;
      const offer = h?.offer ?? own;
      return withoutAsked(f.inspector, { ...rest, ...(offer ? { offer } : ready ? { ready } : {}) });
    };
    // What Erlang found with edits of its own, which this run may fix though nothing proves it.
    let toRead: ProvedFinding[] = [];
    const prepare = () => {
      const files = fixing && repo ? commitFiles(repo.root, repo.head) : undefined;
      if (!files) return;
      for (const inspector of ['kerckhoffs', 'erlang'] as const) {
        const p = results.get(inspector);
        if (p && !p.couldntTest) results.set(inspector, { ...p, findings: (readBeside(p.findings, files, repo!.rel) as ProvedFinding[]).map(guided) });
      }
      const erlang = results.get('erlang');
      toRead = mendable();
    };
    // The design edits that are fixes and not choices, which go in only while the pages can be measured with them.
    const designed = (): ProvedFinding[] => {
      const p = lookScript ? results.get('itten') : undefined;
      return p && !p.couldntTest ? p.findings.filter((f) => f.ready && f.design?.edits) : [];
    };
    // Those without one that are work and no choice of the owner's, in Itten's order, which is the most visible first.
    const undesigned = (): ProvedFinding[] => {
      const p = lookScript ? results.get('itten') : undefined;
      return p && !p.couldntTest ? p.findings.filter((f) => f.work && !f.ready && !f.offer && !f.design?.edits && !f.design?.offered && (f.rule !== 'label-loose' || mayJoin(f.work, committed!))) : [];
    };
    const lookAt: DesignToPut['look'] = (on, signal) => inspectIn(itten!, on.folder, wt, on.url, { ...ctx, signal: AbortSignal.any([ctx.signal, signal]) }, undefined, on);
    const toDesign = () => [...designed(), ...undesigned()];
    // Those with a ready edit too have that one put in, and their offer stays told.
    const designOffers = (): ProvedFinding[] => {
      const p = lookScript ? results.get('itten') : undefined;
      return p && !p.couldntTest ? p.findings.filter((f) => f.offer && !f.ready && f.design?.offered) : [];
    };
    // An offer nobody can be asked about is worth no VM.
    const toMeasureDesign = () => toDesign().length > 0 || (designOffers().length > 0 && nobody(ctx) === undefined);
    const designFixed = (fixes: Map<ProvedFinding, NonNullable<ProvedFinding['fix']>>) => {
      const p = results.get('itten');
      if (p) results.set('itten', { ...p, findings: p.findings.map((f) => (fixes.has(f) ? { ...f, fix: fixes.get(f)! } : f)) });
    };
    const mendable = () => ((p) => (fixing && p && !p.couldntTest ? p.findings.filter((f) => (f.ready || f.offer) && !f.look && !f.notRun && !f.standsIn) : []))(results.get('erlang'));
    // Erlang's findings that rows can show, in one of several apps or in the only one.
    const countables = (p?: Proving): ProvedFinding[] => {
      const erlang = results.get('erlang');
      const all = erlang && !erlang.couldntTest ? erlang.findings.filter(countable) : [];
      return p && provings.length > 1 ? (shareOut(all, provings, repo!.rel, skipped).groups.get(p.app!.dir) ?? []) : all;
    };
    // A change that compresses is told with the sizes before it and after it.
    const weighing = (input: ControlInput): ControlInput => (results.get('erlang')?.findings.some((f) => uncompressed(f) && !f.notRun && (f.ready || f.offer)) ? { ...input, sizes: true } : input);
    const countingOn = (p: Proving): Counting | undefined => {
      const mine = countables(p);
      // What can be mended first: the list is cut at a number of routes, and the counting at its time.
      const asked = routesToAsk([...mine.filter((f) => f.ready || f.offer), ...mine.filter((f) => !f.ready && !f.offer)], routes);
      if (!mine.length || !asked.length || !countsOn(p)) return undefined;
      const committed = commitFiles(repo!.root, repo!.head);
      const at = p.app?.dir ?? repo!.rel;
      const people = committed && accountsFor(routes, committed.files.filter((f) => !at || f.startsWith(`${at}/`)), accountsIn(committed));
      return { count: { routes: asked, ...(mine.some(waitsForQueries) ? { slow: true as const } : {}) }, ...(people ? { people } : {}) };
    };
    // Rows showed it, so it is no longer one to check by hand. What they did not show stays as it was.
    const countedAs = (counts: [ProvedFinding, CountProof][]) => {
      const became = new Map(counts);
      const erlang = results.get('erlang');
      if (erlang && became.size) results.set('erlang', { ...erlang, findings: erlang.findings.map((f) => (became.has(f) ? { ...noLongerInDoubt(f, 'medium'), ...(became.get(f)!.small ? { severity: 'low' as const } : {}), inspector: f.inspector, proof: { state: 'proved' as const }, counted: became.get(f)! } : f)) });
      toRead = mendable();
    };
    const provedByCount = (p: Proving, proved: Proof) => {
      const mine = countables(p);
      // Only short answers were measured: it stays what the code says, and weighs little.
      const light = new Map(proved.counted ? mine.flatMap((f) => ((said) => (said.state === 'not-tried' && said.small && !f.look ? [[f, said.reason] as const] : []))(judgeCount(f, mine, proved.counted!))) : []);
      const erlang = results.get('erlang');
      if (erlang && light.size) results.set('erlang', { ...erlang, findings: erlang.findings.map((f) => (light.has(f) ? { ...f, severity: 'low' as const, message: `${f.message} On a copy of the app, ${light.get(f)!}.` } : f)) });
      const away = new Map(proved.counted ? mine.flatMap((f) => ((said) => (turnedAway(said) ? [[f, said.reason] as const] : []))(judgeCount(f, mine, proved.counted!))) : []);
      const now = results.get('erlang');
      if (now && away.size) results.set('erlang', { ...now, findings: now.findings.map((f) => (away.has(f) ? { ...f, proof: { state: 'couldnt-test' as const, reason: `a running copy of the app turned the requests away: ${away.get(f)!}` } } : f)) });
      if (proved.counted) countedAs(mine.flatMap((f) => ((c) => (c ? [[f, c] as [ProvedFinding, CountProof]] : []))(countProof(f, mine, proved.counted!, whoIn(proved.accounts)))));
    };
    // With no security report only what rows proved has something to be held against.
    const worthFixing = ({ report, unprobed }: Pick<Proof, 'report' | 'unprobed'>, read: ProvedFinding[], { findings }: PartResult) => (report ? read.length > 0 || findings.some((f) => f.proof.state === 'proved') : unprobed !== undefined && read.some((f) => f.counted));
    const fixedByReading = (list: ProvedFinding[]) => {
      const p = results.get('erlang');
      if (p) results.set('erlang', { ...p, findings: withFixes(p.findings, list) });
    };
    // Every finding a fix run records as it goes: what was only read too, so a run that continues it keeps those fixes.
    const recorded = (k: PartResult) => {
      const erlang = results.get('erlang');
      return recordedFindings([k, ...(fixing && erlang && !erlang.couldntTest ? [erlang] : [])], trailOf);
    };
    const besidesFor = (p: Proving, reading: ProvedFinding[], wt: RunWorktree, folder: string, base: string): Besides => {
      const before = [...results.values()];
      const [counting, all] = [countingOn(p), countables(p)];
      return { ...(counting ? { counting } : {}), all, stood: all.filter((f) => f.counted && f.fix?.state === 'fixed'), reading, routes, proved: base, read: () => readAgain(runnable, before, wt, folder, base, scope, ctx) };
    };

    // The locks go in last, so that no fix is judged with one there, and each into the commit of its fix.
    let first: Reading | undefined;
    const withLocks = async (wt: RunWorktree, folder: string, head: string, hide: (s: string) => string): Promise<string> => {
      if (!first || ctx.signal.aborted) return head;
      const before = [...results.values()];
      const readBy = (by: Inspector[]) => readAgain(runnable.filter((p) => by.includes(p.inspector)), before, wt, folder, repo!.head, scope, ctx);
      const put = await lockFixes({ wt, base: repo!.head, head, folder, own: target, rel: repo!.rel, chain, changes, first, readAgain: readBy, provings, handed: handed?.findings ?? [], routes, located, hide, ctx });
      changes = put.changes;
      chain = chain.map((c) => put.moved.get(c) ?? c);
      for (const [key, t] of trails) if (t.commit && put.moved.has(t.commit)) trails.set(key, { ...t, commit: put.moved.get(t.commit)! });
      fixNotes.push(...put.notes);
      return put.head;
    };

    const backTo = async (wt: RunWorktree, head: string) => {
      const r = await rebuildRunWorktree(wt, head, [], { home: ctx.home, signal: ctx.signal });
      return 'error' in r ? r.error : undefined;
    };
    const previewOf = (wt: RunWorktree, folder: string, head: string, clean: (s: string) => string) => async (o: Offered): Promise<{ patch: string } | { refused: string }> => {
      const opts = { home: ctx.home, signal: ctx.signal };
      const lost = await backTo(wt, head);
      if (lost !== undefined) return { refused: `the run's checkout could not be put back: ${lost}` };
      const put = applyReady(folder, o.offer.edits);
      const made = 'refused' in put ? put : await commitRunWorktree(wt, head, 'offer', opts);
      const patch = 'commit' in made ? await patchOfCommit(wt, made.commit, opts) : undefined;
      await backTo(wt, head);
      if (patch && 'patch' in patch) return patch;
      return { refused: 'refused' in made ? `its edits do not fit the code with the fixes: ${asData(clean(made.refused))}` : 'unchanged' in made ? 'its edits change nothing' : `git could not show its edits: ${asData(clean('error' in made ? made.error : (patch as { error: string }).error))}` };
    };
    const handedOver = (list: Offered[]) => {
      for (const o of list) if (handedId && handed?.findings.some((h) => h.offer && JSON.stringify(h.offer) === JSON.stringify(o.offer))) o.change.offer = { ...o.change.offer, check: handedId };
    };

    // The design edits that are the owner's choice. One taken is measured with the ready edits, so it costs no VM of its own
    // and can be taken back like them.
    const takeDesign = async (wt: RunWorktree, folder: string, head: string, hide: (s: string) => string, unprobed?: string) => {
      const p = results.get('itten');
      const open = designOffers();
      const clean = (s: string) => redact(hide(s), ctx.env);
      const list = open.map((f): Offered => ({
        findings: [f],
        offer: f.offer!,
        ...(unprobed === undefined ? {} : { unprobed }),
        change: { kind: 'offer', held: false, mends: mendsOf([f]), before: { how: 'pages', found: true }, offer: { changes: f.offer!.changes, why: f.offer!.why ?? whyOf(f, clean), answer: 'not-asked' } },
      }));
      if (!list.length) return undefined;
      handedOver(list);
      const before = changes;
      const saved = () => {
        changes = [...before, ...list.map((o) => o.change)];
        save({ findings: recorded(results.get('kerckhoffs')!), chain, changes });
      };
      const asked = changes.filter((c) => c.offer && c.offer.answer !== 'not-asked').length;
      const took = await askOffers(list, previewOf(wt, folder, head, clean), ctx, clean, saved, Math.max(0, MAX_ASKED - asked));
      const as = new Map(took.map((o) => {
        const { offer, design, ...f } = o.findings[0]!;
        const { offered, choice: _, ...said } = design!;
        return [o.findings[0]!, { ...f, ready: offer!.edits, design: { ...said, edits: offered! } } as ProvedFinding] as const;
      }));
      if (took.length) results.set('itten', { ...p!, findings: p!.findings.map((f) => as.get(f) ?? f) });
      return {
        taken: new Set(as.values()),
        settle: (fixes: Map<ProvedFinding, NonNullable<ProvedFinding['fix']>> | undefined) => {
          for (const o of took) {
            const fix = fixes?.get(as.get(o.findings[0]!)!);
            if (fix?.state === 'fixed' || fix?.part) o.change = { ...o.change, held: true, after: { how: 'pages', found: fix.state !== 'fixed' } };
            else o.change.offer = { ...o.change.offer, reason: fix?.state === 'open' ? fix.reason : 'the run was stopped before it was tried' };
          }
          saved();
        },
      };
    };

    // The offers, once the fixes stand: asked about one after another, so nobody waits on a VM between two questions, and
    // then each one taken is tried alone on top of what holds, and kept or taken back.
    type Trial = { list: Offered[]; proving: Proving; attempt: (head: string, trying: Trying) => Promise<Fixed> };
    let offersTried = 0;
    const takeOffers = async (trials: Trial[], wt: RunWorktree, folder: string, head: string, hide: (s: string) => string, found: () => PartResult): Promise<{ head: string; held: { proving: Proving; fixed: Fixed }[] }> => {
      const held: { proving: Proving; fixed: Fixed }[] = [];
      const list = trials.flatMap((t) => t.list);
      if (!list.length) return { head, held };
      const opts = { home: ctx.home, signal: ctx.signal };
      const before = changes;
      handedOver(list);
      const told = (findings: ProvedFinding[], fixOf: (f: ProvedFinding) => ProvedFinding['fix']) => {
        const fixes = new Map(findings.map((f) => [trailKey(f), fixOf(f)] as const));
        const k = results.get('kerckhoffs');
        if (k) results.set('kerckhoffs', { ...k, findings: k.findings.map((f) => (fixes.get(trailKey(f)) ? { ...f, fix: fixes.get(trailKey(f))! } : f)) });
        fixedByReading(findings.filter((f) => f.inspector === 'erlang').map((f) => ({ ...f, fix: fixes.get(trailKey(f))! })));
      };
      const saved = () => {
        changes = [...before, ...list.map((o) => o.change)];
        for (const o of list) if (!o.change.held) told(o.findings, () => ({ state: 'open', attempts: 0, reason: openSaid(o.change.offer) }));
        save({ findings: recorded(found()), chain, changes });
      };
      const putBack = () => backTo(wt, head);
      const clean = (s: string) => redact(hide(s), ctx.env);
      const taken = await askOffers(list, previewOf(wt, folder, head, clean), ctx, clean, saved);
      for (const o of taken) {
        const trial = trials.find((t) => t.list.includes(o))!;
        const not = (reason: string) => void (o.change.offer = { ...o.change.offer, reason });
        const lost = ctx.signal.aborted ? 'the run was stopped before it was tried' : await putBack().then((e) => e && `it could not be tried: the run's checkout could not be put back: ${e}`);
        if (lost) {
          not(lost);
          saved();
          continue;
        }
        tell('fix');
        const fixed = await trial.attempt(head, { n: ++offersTried, offered: o, also: changes.flatMap((c) => (c.held ? (c.may ?? []) : [])) });
        const became = new Map([...fixed.part.findings, ...fixed.reading].map((f) => [trailKey(f), f.fix] as const));
        const fixes = o.findings.map((f) => became.get(trailKey(f)));
        const mine = fixed.changes[0];
        for (const [key, t] of fixed.trail) trails.set(key, { ...trails.get(key), ...t });
        alsoBy(fixed.by);
        fixNotes.push(...fixed.result.notes);
        if (mine) o.change = { ...o.change, ...mine, kind: 'offer', offer: o.change.offer };
        if (fixed.result.head && fixes.every((f) => f?.state === 'fixed')) {
          head = fixed.result.head;
          chain = [...chain, ...fixed.chain];
          const altered = fixes.flatMap((f) => (f?.state === 'fixed' ? (f.checked?.besides ?? []) : []));
          const nothing = alteredNothing(o.offer.may, altered);
          if (nothing) not(nothing);
          told(o.findings, (f) => became.get(trailKey(f)));
          held.push({ proving: trial.proving, fixed: { ...fixed, fixes: fixed.fixes.map((f) => ({ ...f, offer: o.change.offer.changes })) } });
        } else {
          const { commit: _c, after: _a, ...open } = o.change;
          o.change = { ...open, held: false };
          const why = fixes.flatMap((f) => (f?.state === 'open' ? [f.reason] : []))[0];
          not(fixed.result.untried !== undefined ? `it could not be tried: ${fixed.result.untried}` : `it was taken back: ${why ?? 'it did not hold'}`);
        }
        saved();
      }
      // The checkout is left as the branch will stand, for the locks.
      const lost = await putBack();
      if (lost !== undefined && !ctx.signal.aborted) {
        // What stands on the checkout is not the branch then, so no reading of it may write a lock.
        first = undefined;
        fixNotes.push(`The run's checkout could not be put back at ${short(head)}, so no lock was written: ${lost}.`);
      }
      return { head, held };
    };

    // Several apps: each finding goes to the app whose folder holds it, and each app with findings is started in a
    // VM of its own, those with a server first and then the most findings; then each app's fixes are made on top of the last app's.
    const proveApps = async (read: PartResult, wt: RunWorktree, folder: string, rel: string, base: string) => {
      tell('prove');
      const salt = newSalt();
      const examples = examplesFor(folder, routes);
      const dirs = provings.map((p) => p.app!.dir);
      const counts = countables().filter((f) => !toRead.includes(f) && provings.some(countsOn));
      const shared = shareOut([...read.findings, ...toRead, ...counts], provings, rel, skipped);
      const { order } = shared;
      const only = (f: ProvedFinding, inspector: Inspector) => f.inspector === inspector;
      const groups = new Map([...shared.groups].map(([dir, list]) => [dir, list.filter((f) => only(f, 'kerckhoffs'))]));
      const readIn = (dir: string) => shareOut(toRead, provings, rel, skipped).groups.get(dir) ?? [];
      const nowhere = shared.nowhere.filter((f) => only(f, 'kerckhoffs'));
      fixedByReading(shared.nowhere.filter((f) => only(f, 'erlang') && toRead.some((x) => findingKey(x) === findingKey(f))).map((f) => ({ ...f, fix: { state: 'open', attempts: 0, reason: f.proof.state === 'couldnt-test' ? `not tried: ${f.proof.reason}` : 'it was not tried' } })));
      const idle = provings.filter((p) => !groups.has(p.app!.dir));
      if (idle.length) shown.push(`${names(idle.map((p) => appName(p.app!.dir)))} had no findings to prove, so ${idle.length === 1 ? 'it was' : 'they were'} not started.`);
      type AppRun = { p: Proving; part: PartResult; report?: string; unprobed?: string; control?: string; lacking?: string; left: Left[]; brief?: PolicyBrief };
      const runs: AppRun[] = [];
      const current = (): PartResult => {
        const notRun = order.filter((p) => !runs.some((r) => r.p === p)).flatMap((p) => groups.get(p.app!.dir)!.map((f) => ({ ...f, app: p.app!.dir, proof: { state: 'couldnt-test' as const, reason: `the run stopped before ${appName(p.app!.dir)} was started` } })));
        const partial = runs.flatMap((r) => (r.part.partial ? [`${appName(r.p.app!.dir)}: ${r.part.partial}`] : []));
        const unfinished = runs.flatMap((r) => (r.part.unfinished ? [`${appName(r.p.app!.dir)}: ${r.part.unfinished}`] : []));
        return { ...read, ...(unfinished.length ? { unfinished: unfinished.join('; ') } : {}), findings: [...runs.flatMap((r) => r.part.findings.map((f) => ({ ...f, app: r.p.app!.dir }))), ...notRun, ...nowhere], ...(partial.length ? { partial: partial.join('; ') } : {}) };
      };
      for (const p of order) {
        if (ctx.signal.aborted) break;
        const part = { ...read, findings: groups.get(p.app!.dir)! };
        const baseline = fixing ? provingControl(part.findings, [...routes, ...pagesFor(p, folder, rel)], examples, salt) : undefined;
        p.places = places;
        const proved = await proveOnCopy(part, located, p, wt, folder, rel, ctx, baseline && weighing(baseline.input), undefined, countingOn(p));
        provedByCount(p, proved);
        // From here on each finding says whose it is, so no other app's of the same rule and place is taken for it.
        proved.part = { ...proved.part, findings: proved.part.findings.map((f, i, all) => ({ ...guided(f, i, all), app: p.app!.dir })) };
        const brief = fixing ? policyBrief(p, folder, rel, proved.addresses) : undefined;
        if (proved.ask) asks.push(proved.ask);
        if (proved.report || proved.unprobed) remember(p);
        else if (p.startLog) shown.push(`What ${appName(p.app!.dir)} printed as it failed to start is in ${p.startLog}.`);
        runs.push({ p, part: proved.part, ...(proved.report ? { report: proved.report } : {}), ...(proved.unprobed ? { unprobed: proved.unprobed } : {}), ...(proved.control ? { control: proved.control } : {}), ...(proved.lacking ? { lacking: proved.lacking } : {}), left: baseline?.left ?? [], ...(brief ? { brief } : {}) });
        const seen = proved.report ? seenLive(proved.report, proved.part.findings, shownAsOnMac(folder, located, proved.report, ctx.env)) : [];
        const found = new Set(part.findings.map((f) => findingKey({ ...f, app: p.app!.dir })));
        proved.part.findings.forEach((f, i) => trails.set(findingKey(f), { ...(f.proof.state === 'proved' && seen[i] ? { seen: seen[i] } : {}), ...(found.has(findingKey(f)) ? {} : { live: true }) }));
        // Only one app runs in each VM, so what an app does with another's answers is not probed.
        if (proved.report) for (const t of p.app!.talksTo) if (dirs.includes(t)) shown.push(`${appName(p.app!.dir)} calls ${appName(t)}, which was not running in ${appName(p.app!.dir)}'s VM, so what it does with ${appName(t)}'s answers was not probed.`);
        results.set('kerckhoffs', current());
        const so = current();
        save({ proved: runs.some((r) => r.report), findings: recorded(so), ...(so.partial ? { partial: so.partial } : {}) });
      }
      const fixable = runs.filter((r) => worthFixing(r, readIn(r.p.app!.dir), r.part));
      if (!fixing || !fixable.length || ctx.signal.aborted) return;
      // Each app's secrets read while the checkout is still at the base commit: one app's fix can move another's.
      const hides = new Map(fixable.map((r) => [r, projectHider(folder, located, r.report ?? '')]));
      tell('fix');
      let head = base;
      const fixes: FixRecord[] = [];
      // By app, so that what an offer's VM compared takes the place of what the fixes' did.
      const comparisons = new Map<Proving, ComparedSummary>();
      const proofs = new Map<Proving, BranchProof>();
      const trials: Trial[] = [];
      for (const r of fixable) {
        if (ctx.signal.aborted) break;
        // Each app's fixes start from the last app's: the checkout is put there if a fix loop left it elsewhere.
        const at = await headOfRunWorktree(wt, { home: ctx.home, signal: ctx.signal });
        if ('error' in at || at.head !== head) {
          const back = await rebuildRunWorktree(wt, head, [], { home: ctx.home, signal: ctx.signal });
          if ('error' in back) {
            fixNotes.push(`The run's checkout could not be put back at ${short(head)}, so ${appName(r.p.app!.dir)} was not fixed: ${back.error}.`);
            break;
          }
        }
        const attempt = (at: string, part: PartResult, reading: ProvedFinding[], settled?: (so: FixSoFar) => void, trying?: Trying) => fixOnCopy(part, located, r.report ?? '', { ...(r.unprobed ? { unprobed: r.unprobed } : {}), ...(r.control ? { baselines: r.control } : {}), ...(r.lacking ? { lacking: r.lacking } : {}), left: r.left, salt, examples, ...(r.brief ? { brief: r.brief } : {}), hide: hides.get(r)! }, r.p, fixing, { ...wt, head: at }, folder, rel, project, () => tell('fix'), ctx, besidesFor(r.p, reading, wt, folder, base), undefined, settled, trying);
        const fixed = await attempt(head, r.part, readIn(r.p.app!.dir), (so) => {
          for (const [key, t] of so.trail) trails.set(key, { ...trails.get(key), ...t });
          r.part = so.part;
          fixedByReading(so.reading);
          save({ findings: recorded(current()), chain: [...chain, ...so.chain], changes: [...changes, ...so.changes] });
        });
        r.part = fixed.part;
        fixedByReading(fixed.reading);
        changes = [...changes, ...fixed.changes];
        alsoBy(fixed.by);
        for (const [key, t] of fixed.trail) trails.set(key, { ...trails.get(key), ...t });
        chain = [...chain, ...fixed.chain];
        if (fixed.compared) comparisons.set(r.p, fixed.compared);
        const ofThis = (f: ProvedFinding) => f.app === r.p.app!.dir;
        trials.push({ list: fixed.offers, proving: r.p, attempt: (at, trying) => attempt(at, { ...r.part, findings: results.get('kerckhoffs')!.findings.filter(ofThis) }, trying.offered.findings.filter((f) => f.inspector === 'erlang').map((f) => asTaken(f) as ProvedFinding), undefined, trying) });
        fixNotes.push(...fixed.result.notes.map((n) => `${appName(r.p.app!.dir)}: ${n}`));
        patched ||= fixed.result.outcomes.some((o) => o.state === 'open' && o.patches.length > 0);
        fixes.push(...fixed.fixes);
        if (fixed.result.head) {
          head = fixed.result.head;
          proofs.set(r.p, fixed.result.proof);
        }
      }
      results.set('kerckhoffs', current());
      const hideAll = (s: string) => [...hides.values()].reduce((t, h) => h(t), s);
      const offered = await takeOffers(trials, wt, folder, head, hideAll, () => results.get('kerckhoffs')!);
      head = offered.head;
      for (const { proving: p, fixed } of offered.held) {
        if (fixed.compared) comparisons.set(p, fixed.compared);
        proofs.set(p, worstProof(proofs.get(p), fixed.result.proof));
        fixes.push(...fixed.fixes);
      }
      compared = mergeCompared([...comparisons.values()], [...provings.filter((p) => !comparisons.has(p)).map((p) => p.app!.dir), ...beside]);
      if (head === base) return;
      head = await withLocks(wt, folder, head, hideAll);
      fixHead = head;
      // Each app's fixes were reproved in its own VM before the next app's were made, so with fixes in more than
      // one app no single VM ran the branch as it ends.
      const tipProof = branchProofOf([...proofs.values()], [...provings.filter((p) => !comparisons.has(p)).map((p) => p.app!.dir), ...beside]);
      if (proofs.size > 1) fixNotes.push(`Each app's fixes were reproved in its own VM, one app after another, so no one VM ran ${names([...proofs.keys()].map((p) => appName(p.app!.dir)))} with all the fixes together.`);
      const made = await branchFromRunWorktree(wt, fixing.branch, head, { home: ctx.home, signal: ctx.signal });
      if ('error' in made) {
        fixNotes.push(`The fixes that held could not be put on a branch: ${made.error}.`);
        return;
      }
      const notKept = recordBranch(ctx.agents!.trimatesHome, { branch: made.branch, commit: head, repo: repo!.root, proof: tipProof, fixes, ...(compared ? { compared } : {}) });
      if (notKept) fixNotes.push(`Trimates could not keep a record of ${made.branch}, so merge_run will not take it: ${notKept}.`);
      branch = made.branch;
      proven = tipProof;
      const k = plan.parts.find((x) => x.inspector === 'kerckhoffs');
      if (k) k.branch = branch;
      crossChecks.push(...(await crossCheck(runnable, results, wt, folder, base, scope, ctx)));
    };
    // The folder is real in the working tree, but the commit can hold a link in its place that leads anywhere.
    const inCheckout = wt && real(join(wt.path, repo!.rel));
    const top = wt && real(wt.path);
    // Not there at all; a link that leads nowhere is there, and leads out.
    const missing = wt !== undefined && !lexists(join(wt.path, repo!.rel));
    const astray = !missing && inCheckout !== undefined && !inside(inCheckout, top!);
    // A link to another folder of the project would be read under the name asked for.
    const elsewhere = !missing && !astray && inCheckout !== undefined && inCheckout !== join(top!, repo!.rel) ? relative(top!, inCheckout) : undefined;
    try {
      await Promise.all(
        runnable.map(async (p) => {
          const not = p.page
            ? undefined
            : missing
              ? `${repo!.rel} is not in the last commit, ${short(repo!.head)}, so there is nothing of it to read. Commit it, or use run_inspector to read it as it is now`
              : astray
                ? 'the folder to inspect leads out of the run’s checkout in the last commit'
                : elsewhere !== undefined
                  ? `${repo!.rel} is a link to ${elsewhere || 'the top of the project'} in the last commit. Start the run on ${elsewhere || 'the project'}`
                  : undefined;
          if (not) {
            results.set(p.inspector, { inspector: p.inspector, findings: [], couldntTest: not });
            live.set(p.inspector, { inspector: p.inspector, state: 'done', result: results.get(p.inspector)! });
            tell('read');
            return;
          }
          const folder = p.page || !wt ? target : inCheckout!;
          const where = p.page ? p.page.url : `${scope} at ${short(repo!.head)}`;
          live.set(p.inspector, { inspector: p.inspector, state: 'reading' });
          tell('read');
          const inWt = wt && !missing && !astray && elsewhere === undefined ? inCheckout : undefined;
          const code = wt && !inWt ? undefined : committed;
          const r = p.pages ? await lookAtApp({ close: { adapter: ITTEN_CLOSE, path: p.path! }, script: p.pages, page: p.page!, target, held: (dir) => (provings.find((x) => x.app?.dir === posix.join(repo?.rel ?? '', dir).replace(/^\.$/, ''))?.app?.holds ?? []).map((h) => posix.relative(repo?.rel ?? '', h.dir)), ...(inWt ? { checkout: inWt } : {}), ...(code ? { committed: code } : {}) }, (on) => inspectIn(p, on.folder, wt, on.url, ctx, undefined, on), ctx) : await inspectIn(p, folder, wt, where, ctx);
          results.set(p.inspector, toldApart(partResult(p.inspector, r)));
          if (p.inspector === 'kerckhoffs') {
            located = r.located ?? [];
            places = r.places;
            routes = r.routes ?? [];
          }
          live.set(p.inspector, { inspector: p.inspector, state: 'done', result: results.get(p.inspector)! });
          tell('read');
          if (r.status !== 'error') said.set(p.inspector, findingsForModel(p.adapter.name, where, r, [...(p.pages ? [ITTEN_PAGES.scope!, pagesForModel(r, fixing !== undefined)].filter(Boolean) : p.adapter.scope ? [p.adapter.scope] : []), ...(p.page ? [PAGE_REACH(p.page.port)] : [])]));
        }),
      );
      first = readingOf([...results.values()].flatMap((p) => p.findings));
      prepare();
      const read = results.get('kerckhoffs');
      if (read && !read.couldntTest && (read.findings.length || toRead.length || toMeasureDesign() || (provings.some(countsOn) && countables().length)) && !ctx.signal.aborted) {
        // What the run it continues proved stands in for the VM, when Kerckhoffs finds the same here.
        // The project's own checks are read here, before any fix the earlier run kept goes back on the checkout.
        if (from && proving && wt && fixing) proving.checks = checksOf(proving, wt, repo!.rel);
        const reused = from ? reuseProof(read, from, fixing !== undefined, proving?.checks?.list.length ? checksKey(proving.checks.list) : undefined) : undefined;
        if (reused && 'why' in reused) shown.push(`${reused.why[0]!.toUpperCase()}${reused.why.slice(1)}.`);
        const several = provings.length > 1;
        if (several && reused && 'part' in reused) shown.push(`Run ${from!.id}'s proof was not reused: this run starts ${provings.length} apps, each in a VM of its own, and proves them again.`);
        const reuse = reused && 'part' in reused && !several ? reused : undefined;
        if (reuse?.control?.checks && proving?.checks) proving.checks.before = reuse.control.checks.before.map((c) => c ?? undefined);
        if (reuse) continued.push(`This run continued run ${from!.id}: the security findings (Kerckhoffs) were not proved again; their proof is the one run ${from!.id}'s VM gave.`);
        if (proving && wt && several) {
          if (toMeasureDesign()) shown.push(`The design fixes were not put in, since this run started ${provings.length} apps and the pages are of one of them: start the run on that app's folder to have them measured.`);
          await proveApps(read, wt, inCheckout!, repo!.rel, repo!.head);
        } else if (proving && wt) {
          tell('prove');
          const salt = reuse?.control?.salt ?? newSalt();
          const examples = examplesFor(inCheckout!, routes);
          const baseline = fixing && !reuse ? provingControl(read.findings, [...routes, ...pagesFor(proving, inCheckout!, repo!.rel)], examples, salt) : undefined;
          proving.places = places;
          const pagesSeen: PagesSeen = {};
          const pagesToSee = lookScript && toMeasureDesign() ? { pages: results.get('itten')!.pages?.read ?? [], script: lookScript, look: lookAt, proving, wt, folder: inCheckout!, rel: repo!.rel } : undefined;
          const proved: Proof = reuse ? { part: reuse.part } : await proveOnCopy(read, located, proving, wt, inCheckout!, repo!.rel, ctx, baseline && weighing(baseline.input), pagesToSee && readingPages(pagesToSee, WITHOUT, pagesSeen, ctx), countingOn(proving));
          if (reuse) countedAs(countables(proving).flatMap((f) => ((was) => (was ? [[f, was] as [ProvedFinding, CountProof]] : []))(from!.findings.find((r) => r.inspector === 'erlang' && findingKey(r) === findingKey(f))?.counted)));
          else provedByCount(proving, proved);
          // A continued run keeps the earlier baseline, which recorded no addresses Trimates can read again.
          const brief = fixing ? policyBrief(proving, inCheckout!, repo!.rel, proved.addresses, reuse ? 'a continued run does not read again what the app ships' : undefined) : undefined;
          proved.part = { ...proved.part, findings: proved.part.findings.map(guided) };
          results.set('kerckhoffs', proved.part);
          if (proved.ask) asks.push(proved.ask);
          if (proved.report || proved.unprobed) remember(proving);
          else if (proving.startLog) shown.push(`What the app printed as it failed to start is in ${proving.startLog}.`);
          const seen = reuse ? reuse.seen : proved.report ? seenLive(proved.report, proved.part.findings, shownAsOnMac(inCheckout!, located, proved.report, ctx.env)) : [];
          const found = new Set(read.findings.map(findingKey));
          proved.part.findings.forEach((f, i) => trails.set(findingKey(f), { ...(f.proof.state === 'proved' && seen[i] ? { seen: seen[i] } : {}), ...(found.has(findingKey(f)) ? {} : { live: true }) }));
          const baselines = proved.control ? readBaselines(proved.control) : undefined;
          const control = reuse ? reuse.control : baseline && baselines ? { salt, left: baseline.left, baselines, ...(proving.checks?.list.length ? { checks: { key: checksKey(proving.checks.list), before: Array.from(proving.checks.before ?? [], (c) => c ?? null) } } : {}), ...(weighedIn(proved.control) ? { sizes: weighedIn(proved.control)! } : {}) } : undefined;
          save({ proved: !!(reuse || proved.report), findings: recorded(proved.part), ...(proved.part.partial ? { partial: proved.part.partial } : {}), ...(control ? { control } : {}) });
          // A design edit is judged by its pages and by the app answering as before, so a security check that did not finish
          // keeps none back. What a model writes has no one's reading behind it, and waits for that check.
          const heard = baselines && baseline ? comparedSet(baselines, baseline.left, examples, new Set()).targets.length > 0 : false;
          const noDesign = proved.report || reuse ? undefined : proved.unprobed === undefined ? (proved.part.unproved ?? 'the app was not proved in the VM') : heard ? undefined : NOT_HEARD;
          const mayDesign = noDesign === undefined;
          const mayWrite = proved.report !== undefined || reuse !== undefined;
          const untriedDesign = noDesign !== undefined ? toDesign() : mayWrite ? [] : undesigned();
          if (fixing) designFixed(new Map(untriedDesign.map((f) => [f, { state: 'open' as const, attempts: 0, reason: `not tried: ${noDesign ?? proved.unprobed}` }])));
          if (fixing && (worthFixing(reuse ? { report: 'reused' } : proved, toRead, proved.part) || (mayDesign && toMeasureDesign())) && !ctx.signal.aborted) {
            tell('fix');
            // Read before the fixes a continued run carries go back on the checkout, which can move its secrets.
            const hide = projectHider(inCheckout!, located, proved.report ?? '');
            // The fixes that held in the run it continues go back on the checkout first, and are not tried again.
            let fixWt: RunWorktree | undefined = wt;
            let carried: ProvedFinding[] = [];
            let carriedRead: ProvedFinding[] = [];
            if (reuse?.chain.length) {
              const back = await rebuildRunWorktree(wt, repo!.head, reuse.chain, { home: ctx.home, signal: ctx.signal });
              if (!('error' in back) && !back.dropped.length) {
                fixWt = { ...wt, head: back.head };
                carried = proved.part.findings.filter((f) => f.fix?.state === 'fixed');
                chain = back.kept;
                const earlier = (f: ProvedFinding) => from!.findings.find((r) => r.inspector === f.inspector && findingKey(r) === findingKey(f))?.fix;
                carriedRead = toRead.flatMap((f) => {
                  const was = earlier(f);
                  return was?.state === 'fixed' && (was.checked?.read || was.checked?.counted) ? [{ ...f, fix: { state: 'fixed' as const, checked: was.checked } }] : [];
                });
                toRead = toRead.filter((f) => !carriedRead.some((c) => findingKey(c) === findingKey(f)));
                fixedByReading(carriedRead);
                changes = (from!.changes ?? []).filter((c) => c.held && c.commit && reuse.chain.includes(c.commit)).map((c) => ({ ...c, commit: back.kept[reuse.chain.indexOf(c.commit!)]! }));
                for (const f of [...carried, ...carriedRead]) {
                  const was = earlier(f);
                  const at = was?.commit ? reuse.chain.indexOf(was.commit) : -1;
                  trails.set(trailKey(f), { ...trails.get(trailKey(f)), ...(at >= 0 ? { commit: back.kept[at]! } : {}), ...(was?.patch ? { patch: was.patch } : {}) });
                }
                fixNotes.push(`The fixes for ${names([...carried, ...carriedRead].map((f) => `${f.rule} at ${f.file}${f.line ? `:${f.line}` : ''}`))} were made and ${carriedRead.length ? 'checked' : 'reproved'} in run ${from!.id}; this run did not check them again one by one.`);
              } else {
                shown.push(`The fixes run ${from!.id} kept, up to ${short(reuse.chain.at(-1)!)}, could not be put back, so they are tried again: ${'error' in back ? back.error : `${back.dropped.length} of their ${back.dropped.length === 1 ? 'commit is' : 'commits are'} gone or no longer ${back.dropped.length === 1 ? 'applies' : 'apply'}`}.`);
                const reset = await rebuildRunWorktree(wt, repo!.head, [], { home: ctx.home, signal: ctx.signal });
                if ('error' in reset) fixNotes.push(`The run's checkout could not be put back at ${short(repo!.head)}, so nothing was fixed: ${reset.error}.`);
                proved.part = { ...proved.part, findings: proved.part.findings.map(({ fix: _f, ...f }) => f) };
                results.set('kerckhoffs', proved.part);
                if ('error' in reset) fixWt = undefined;
              }
            }
            const open = { ...proved.part, findings: proved.part.findings.filter((f) => !carried.includes(f)) };
            const attempt = (at: RunWorktree, part: PartResult, reading: ProvedFinding[], partSeen?: (SeenLive | undefined)[], settled?: (so: FixSoFar) => void, trying?: Trying) =>
              fixOnCopy(part, located, proved.report ?? '', reuse?.control ? { baselines: JSON.stringify({ format: 'trimates-control/1', mode: 'baseline', answers: reuse.control.baselines, ...(reuse.control.sizes ? { sizes: reuse.control.sizes } : {}) }), left: reuse.control.left, salt, examples, brief: brief!, hide } : { ...(proved.unprobed ? { unprobed: proved.unprobed } : {}), ...(proved.control ? { baselines: proved.control } : {}), ...(proved.lacking ? { lacking: proved.lacking } : {}), left: baseline!.left, salt, examples, brief: brief!, hide }, proving, fixing, at, inCheckout!, repo!.rel, project, () => tell('fix'), ctx, besidesFor(proving, reading, wt, inCheckout!, repo!.head), partSeen, settled, trying);
            const fixed = fixWt
              ? await attempt(fixWt, open, toRead, reuse ? open.findings.map((f) => reuse.seen[proved.part.findings.indexOf(f)]) : undefined, (so) => {
                  // Kept as it goes, so a run that ends here without finishing still carries what held.
                  for (const [key, t] of so.trail) trails.set(key, { ...trails.get(key), ...t });
                  const now = proved.part.findings.map((f) => (carried.includes(f) ? f : so.part.findings[open.findings.indexOf(f)]!));
                  fixedByReading(so.reading);
                  save({ findings: recorded({ ...so.part, findings: now }), chain: [...chain, ...so.chain], changes: [...changes, ...so.changes] });
                })
              : undefined;
            if (fixed) {
              results.set('kerckhoffs', { ...fixed.part, findings: proved.part.findings.map((f) => (carried.includes(f) ? f : fixed.part.findings[open.findings.indexOf(f)]!)) });
              for (const [key, t] of fixed.trail) trails.set(key, { ...trails.get(key), ...t });
              fixedByReading(fixed.reading);
              chain = [...chain, ...fixed.chain];
              changes = [...changes, ...fixed.changes];
              alsoBy(fixed.by);
              compared = mergeCompared(fixed.compared ? [fixed.compared] : [], beside);
              fixNotes.push(...fixed.result.notes);
              patched = fixed.result.outcomes.some((o) => o.state === 'open' && o.patches.length > 0);
            }
            fixHead = fixed?.result.head ?? (carried.length || carriedRead.length ? fixWt?.head : undefined);
            const stood = fixHead;
            const offered = fixed && fixWt && (await takeOffers([{ list: fixed.offers, proving, attempt: (at, trying) => attempt({ ...wt, head: at }, results.get('kerckhoffs')!, trying.offered.findings.filter((f) => f.inspector === 'erlang').map((f) => asTaken(f) as ProvedFinding), reuse?.seen, undefined, trying) }], wt, inCheckout!, fixHead ?? repo!.head, hide, () => results.get('kerckhoffs')!));
            if (offered?.held.length) {
              fixHead = offered.head;
              const last = offered.held.findLast((h) => h.fixed.compared)?.fixed.compared;
              if (last) compared = mergeCompared([last], beside);
            }
            if (fixed && fixHead) fixHead = await withLocks(wt, inCheckout!, fixHead, hide);
            // This run's reproofs judge only the fixes it made, so a fix carried from the run it continues could
            // be undone by one made on top of it unseen: such a branch is never called proved as a whole.
            const codeProof: BranchProof | undefined = !fixHead ? undefined : !carried.length && !carriedRead.length && fixed ? branchProofOf([[...(stood ? [fixed.result.proof] : []), ...(offered?.held ?? []).map((h) => h.fixed.result.proof)].reduce((a, b) => worstProof(a, b))], beside) : 'not-reproved';
            // Last, so that what is measured is the branch as it ends.
            const baselinesThen = reuse?.control?.baselines ?? (proved.control ? readBaselines(proved.control) : undefined);
            const measuredFrom = fixHead ?? repo!.head;
            const chosen = mayDesign && fixed && fixWt && !ctx.signal.aborted ? await takeDesign(wt, inCheckout!, measuredFrom, hide, proved.unprobed) : undefined;
            const toMeasure = mayDesign && fixed && fixWt && !ctx.signal.aborted ? designed() : [];
            const toWrite = mayWrite && fixed && fixWt && !ctx.signal.aborted ? undesigned() : [];
            const design = toMeasure.length || toWrite.length
              ? await putDesignIn({
                  findings: toMeasure,
                  ...(chosen ? { taken: chosen.taken } : {}),
                  ...(toWrite.length ? { open: { findings: toWrite, fixing, project } } : {}),
                  pages: results.get('itten')!.pages?.read ?? [],
                  script: lookScript!,
                  look: lookAt,
                  ...(proved.ran && !proved.lacking ? { proof: { ...proved.ran, ...(proved.report ? { report: proved.report } : {}), seen: pagesSeen } } : {}),
                  proving,
                  wt: { ...wt, head: measuredFrom },
                  folder: inCheckout!,
                  rel: repo!.rel,
                  located,
                  ...(baselinesThen ? { control: { baselines: baselinesThen, left: reuse?.control?.left ?? baseline?.left ?? [], salt, examples } } : {}),
                  hide,
                }, ctx)
              : undefined;
            if (design) designFixed(design.fixes);
            if (design?.apart) fixNotes.push(`Measuring the design edits took longer: they could not be tried one after the other in one VM, because ${design.apart}.`);
            if (design?.recheck) fixNotes.push(`One more VM measured the app without the design edits: with them, ${design.recheck}. Only a VM like the one with them tells whether they did it.`);
            chosen?.settle(design?.fixes);
            if (design?.head) {
              fixHead = design.head;
              compared ??= mergeCompared(design.compared ? [design.compared] : [], beside);
              alsoBy(design.by);
              const locked = await lockDesign({
                findings: results.get('itten')!.findings.filter((f) => toMeasure.some((m) => m.rule === f.rule && m.ready === f.ready)),
                wt: { ...wt, head: measuredFrom },
                before: measuredFrom,
                head: design.head,
                folder: inCheckout!,
                own: target,
                rel: repo!.rel,
                itten: itten!.path!,
                read: (r, onReport) => inspectIn({ ...itten!, adapter: r.adapter, page: undefined }, r.folder, wt, 'the code for the locks', ctx, onReport, r),
                ctx,
              });
              fixHead = locked.head;
              designFixed(locked.rest);
              fixNotes.push(...locked.notes);
            }
            // Nothing is counted again with the design edits in.
            const uncounted = Boolean(design?.head) && results.get('erlang')?.findings.some((f) => f.fix?.state === 'fixed' && f.fix.checked?.counted) === true;
            const tipProof: BranchProof = !design?.head ? (codeProof ?? 'not-reproved') : uncounted ? 'not-reproved' : codeProof ? worstProof(codeProof, design.proof!) : branchProofOf([design.proof!], beside);
            if (fixed && fixHead) {
              const made = await branchFromRunWorktree(wt, fixing.branch, fixHead, { home: ctx.home, signal: ctx.signal });
              if ('error' in made) fixNotes.push(`The fixes that held could not be put on a branch: ${made.error}.`);
              else {
                const earlier = [...carried, ...carriedRead].flatMap((f) => (f.fix?.state === 'fixed' && f.fix.checked ? [{ rule: f.rule, where: `${f.file}${f.line ? `:${f.line}` : ''}`, checked: f.fix.checked }] : []));
                const notKept = recordBranch(ctx.agents!.trimatesHome, { branch: made.branch, commit: fixHead, repo: repo!.root, proof: tipProof, fixes: [...earlier, ...fixed.fixes, ...(offered?.held ?? []).flatMap((h) => h.fixed.fixes), ...designRecords(results.get('itten'))], ...(compared ? { compared } : {}) });
                if (notKept) fixNotes.push(`Trimates could not keep a record of ${made.branch}, so merge_run will not take it: ${notKept}.`);
                branch = made.branch;
                proven = tipProof;
                const k = plan.parts.find((x) => x.inspector === 'kerckhoffs');
                if (k) k.branch = branch;
                crossChecks.push(...(await crossCheck(runnable, results, wt, inCheckout!, repo!.head, scope, ctx)));
              }
            }
          }
        } else if (reuse && !fixing) results.set('kerckhoffs', reuse.part);
        else if (noProof) results.set('kerckhoffs', { ...read, unproved: noProof, findings: read.findings.map((f) => ({ ...f, proof: { state: 'couldnt-test', reason: noProof! } })) });
      }
      saveWorked();
    } finally {
      // Whatever ends the run, its record no longer reads as live, so a run that threw can be continued.
      RUNNING.delete(id);
      if (wt) {
        const removed = await removeRunWorktree(wt, { home: ctx.home });
        if ('error' in removed) shown.push(`Trimates could not remove the run's checkout at ${tidy(wt.path, ctx.home)}: ${removed.error}. It is under ${RUNS}.`);
      }
    }

    const tried = provings.filter((p) => p.answered || p.notUp);
    const answered = tried.flatMap((p) => (p.answered ? [p.answered] : []));
    const serverUp = answered.some(isServer);
    if (answered.some((a) => !isServer(a))) {
      const real = (dir: string) => !standsIn(dir, repo!.rel);
      const down = [
        ...provings.filter((p) => !p.answered && !p.app?.page && !p.app?.mayBe && real(p.app?.dir ?? '')).map((p) => ({ dir: p.app?.dir ?? repo!.rel, ...(p.notUp ? { why: p.notUp } : { idle: true as const }) })),
        ...skipped.filter((s) => blockers([s]).length && real(s.dir)).map((s) => ({ dir: s.dir, why: s.why, idle: true as const })),
      ];
      const files = commitFiles(repo!.root, repo!.head);
      shown.push(...answersSaid(answered, down, files && !serverUp ? spokenOf(files, repo!.rel) : []));
    }

    // What a check found and this run did not is told, as what it is: seen once, elsewhere, and not proved here.
    for (const p of handed ? results.values() : []) {
      const extra = handed!.findings.filter((h) => h.inspector === p.inspector && !oneOf(p.findings, h, handed!.findings));
      if (extra.length && !p.couldntTest) results.set(p.inspector, { ...p, findings: [...p.findings, ...extra.map(({ ready: _, plan: _p, offer: _o, ...h }): ProvedFinding => ({ ...h, proof: { state: 'couldnt-test', reason: `check ${handedId} found it, and this run did not find it again` } }))] });
    }
    const secrets = fixing && results.get('kerckhoffs');
    if (secrets && !secrets.couldntTest) {
      const inCommit = new Set(commitFiles(repo!.root, repo!.head)?.files);
      const seen = (f: ProvedFinding) => (f.fix ? undefined : keySeenSaid(f, inCommit.has(repo!.rel ? `${repo!.rel}/${f.file}` : f.file)));
      results.set('kerckhoffs', { ...secrets, findings: secrets.findings.map((f) => ((reason) => (reason ? { ...f, fix: { state: 'open' as const, attempts: 0, reason } } : f))(seen(f))) });
    }
    // Read again at the end, since the person can commit while a run goes on.
    const nowAt = repo && probeRepo(target, ctx.home);
    fixNotes.push(...offersSaid(changes, !(nowAt?.kind === 'git' && nowAt.head === repo!.head)));
    const spent = fixing && usedSaid(fixing.name, fixing.used);
    if (spent) fixNotes.push(spent);
    // Again, since the running app may have shown one of them, and a check may have handed one over.
    const done: PartResult[] = parts.map((p) => toldApart(results.get(p.inspector) ?? notRun(p)));
    const stoppedIn = now;
    for (const r of done) live.set(r.inspector, { inspector: r.inspector, state: 'done', result: r });
    tell('prove');
    const all = done.flatMap((p) => (p.couldntTest ? [] : p.findings));
    const found = all.filter((f) => !f.standsIn);
    const stopped = ctx.signal.aborted;
    const ran = provings.flatMap((p) => p.ran ?? []);
    save({ state: stopped ? 'stopped' : 'finished', ended: endingOf(done, ran, stopped), ...(ran.length ? { vms: ran } : {}), ...(stopped ? {} : { phase: 'result' }), findings: recordedFindings(done, trailOf), ...(branch ? { branch } : {}), ...(fixHead ? { fixHead, chain } : {}), ...(changes.length ? { changes } : {}) });
    if (record && !notKept && unkeptOf(record)) shown.push(`The record of this run keeps ${record.findings.length - unkeptOf(record)} of its ${record.findings.length} findings: what was fixed, then the most serious${all.some((f) => f.standsIn) ? ', with those in tests and examples last' : ''}. A run that continues it, and questions about it, know of those only.`);
    if (notKept) shown.push(`Trimates could not keep the run's record, so it cannot be continued or explained later: ${notKept}.`);
    const fixed = fixing ? fixesForModel(fixing, fixedBy, done, branch, proven, patched, fixNotes, crossChecks, compared, ctx) : [];
    return {
      output: forModel(plan, done, said, [...continued, ...fixed, ...shown.map((n) => `${n} Tell the user.`), ...asks]),
      ...(stopped ? { isError: true, failed: true } : {}),
      verb: 'Ran',
      target: what,
      summary: stopped ? 'stopped' : countsText(countOf(found)),
      detail: shown,
      run: { plan, parts: done, ...(shown.length || fixNotes.length || continued.length ? { notes: [...continued, ...fixNotes, ...shown] } : {}), ...(compared ? { compared } : {}), ...(savedStart ? { savedStart } : {}), ...(tried.length ? { started: serverUp, ...(answered.length ? { answered } : {}) } : {}), ...(stopped ? { stopped: { phase: stoppedIn, vms: proving?.made ?? [] } } : {}) },
    };
  },
};

export const RUN_TOOLS = [startRun];
