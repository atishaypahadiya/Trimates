import { statSync } from 'node:fs';
import { branchState, FIX_BRANCH, mergeEnv, mergeLocally, openPullRequest, pushBranch } from '../run/merge.js';
import { gitIdentity, probeRepo } from '../run/repo.js';
import { findProgram } from '../run/vm.js';
import { failed } from './fs.js';
import { oneLine, projectRoot, tidy } from './paths.js';
import type { Tool, ToolContext, ToolOutcome } from './types.js';

const DECLINED = 'The user said no. Stop here and wait for them to say what to do instead.';
const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
const commits = (n: number) => `${n} ${n === 1 ? 'commit' : 'commits'}`;

async function asked(title: string, command: string, cwd: string, reason: string, target: string, ctx: ToolContext): Promise<true | ToolOutcome> {
  const decision = await ctx.permit!.ask({ title, command, cwd: oneLine(tidy(cwd, ctx.home)), tier: 2, reason });
  if (decision !== 'no') return true;
  ctx.permit!.declined();
  return { output: DECLINED, isError: true, failed: true, verb: 'Declined', target, summary: 'You said no', detail: [] };
}

export const mergeRun: Tool = {
  spec: {
    name: 'merge_run',
    description:
      "Bring the fixes from a fix run's branch (trimates/kerckhoffs/…) into the user's work: open a pull request for it with gh, under the user's own GitHub login (pr, the default), or merge it into the branch checked out in their folder with a merge commit (merge, only when that folder has no uncommitted changes). Use it only when the user asks for one of these after seeing the run's result; it asks them first.",
    parameters: {
      type: 'object',
      properties: {
        branch: { type: 'string', description: 'The branch the fix run made, as its result named it.' },
        how: { type: 'string', enum: ['pr', 'merge'], description: 'pr opens a pull request (the default); merge merges it locally.' },
      },
      required: ['branch'],
    },
  },
  label: (input) => ({ verb: input.how === 'merge' ? 'Merged' : 'Opened', target: input.how === 'merge' ? 'the fixes' : 'a pull request' }),
  async run(input, ctx): Promise<ToolOutcome> {
    const how = input.how === 'merge' ? 'merge' : 'pr';
    if (input.how !== undefined && input.how !== 'pr' && input.how !== 'merge') return failed('Merged', 'the fixes', 'how is pr or merge.');
    const target = how === 'merge' ? 'the fixes' : 'a pull request';
    const fail = (message: string) => failed(how === 'merge' ? 'Merged' : 'Opened', target, message);
    const branch = str(input.branch) ?? '';
    if (!FIX_BRANCH.test(branch)) return fail('merge_run takes only a branch a fix run made, named trimates/kerckhoffs/ and the run’s id.');
    if (!ctx.permit) return fail("This needs the user's yes, and there is no one to ask here.");
    if (ctx.permit.rules.mode === 'read-only') return fail('Read-only mode changes nothing; the user can leave it with shift+tab.');
    const root = projectRoot(ctx.cwd);
    try {
      if (!statSync(root).isDirectory()) return fail(`No such folder: ${tidy(root, ctx.home)}`);
    } catch {
      return fail(`No such folder: ${tidy(root, ctx.home)}`);
    }
    const repo = probeRepo(root, ctx.home);
    if (repo.kind === 'none') return fail(`${tidy(root, ctx.home)} is not in a git repository.`);
    if (repo.kind === 'unsafe') return fail(`Trimates will not run git here: ${repo.why}.`);
    const env = mergeEnv(ctx.env, ctx.home);
    const state = await branchState(repo.root, branch, env, ctx.signal);
    if ('error' in state) return fail(`${state.error[0]!.toUpperCase()}${state.error.slice(1)}.`);
    if (!state.subjects.length) return fail(`${branch} has nothing that is not already on the branch checked out here.`);
    if (!state.current) return fail('The folder is not on a branch (HEAD is detached), so there is nothing to merge into or open a pull request against. Ask the user to check out the branch the fixes are for.');
    const list = state.subjects.map((s) => `- ${oneLine(s).slice(0, 200)}`).join('\n');

    if (how === 'merge') {
      if (state.dirty) return fail(`${state.current} has uncommitted changes in this folder, and a merge goes only into a clean one. Ask the user to commit or stash them first, or open a pull request instead.`);
      const who = gitIdentity(repo.root, ctx.home);
      if (!who) return fail('git has no user.name and user.email set for this repository, so the merge commit would have no name of the user’s. Ask the user to set them.');
      const yes = await asked(
        `Merge ${branch} into ${state.current}`,
        `git merge --no-ff ${branch}`,
        repo.root,
        `It makes a merge commit on ${state.current}, as ${who.name} <${who.email}>, bringing in ${commits(state.subjects.length)}:\n${list}\ngit's hooks stay off. No tracked file in your folder has uncommitted changes, so none is touched; if the branch conflicts, nothing is merged.`,
        target,
        ctx,
      );
      if (yes !== true) return yes;
      const r = await mergeLocally(repo.root, branch, env, ctx.signal);
      if ('error' in r) return fail(`Nothing was merged: ${r.error}.`);
      return { output: `Merged ${branch} into ${state.current} with a merge commit, ${r.merged.slice(0, 7)}. The branch is still there; deleting it is the user's choice.`, verb: 'Merged', target: branch, summary: `into ${state.current}`, detail: state.subjects };
    }

    if (!state.remote) return fail('This repository has no remote named origin, and not exactly one other, so Trimates cannot tell where to push. Ask the user which remote to use, or to merge it locally instead.');
    const gh = findProgram('gh', ctx.env, [repo.root, root, ctx.cwd]);
    if (!gh) return fail('gh, the GitHub command line, is not installed, so no pull request can be opened. The user can install it (brew install gh) and sign in with gh auth login, or merge locally instead.');
    const title = state.subjects.length === 1 ? state.subjects[0]!.slice(0, 200) : `Fix ${state.subjects.length} security findings`;
    const body = ['Each fix below was checked on a running copy of the app: the finding was seen before the change and not after it.', '', list].join('\n');
    const yes = await asked(
      `Open a pull request for ${branch}`,
      `git push ${state.remote.name} ${branch}\ngh pr create --base ${state.current} --head ${branch}`,
      repo.root,
      `It pushes ${branch} to ${state.remote.name} (${state.remote.url}), with git's hooks off, and opens a pull request into ${state.current} with your own GitHub login, titled "${title}", from ${commits(state.subjects.length)}:\n${list}\nNothing in your folder changes.`,
      target,
      ctx,
    );
    if (yes !== true) return yes;
    const pushed = await pushBranch(repo.root, state.remote.name, branch, env, ctx.signal);
    if ('error' in pushed) return fail(`No pull request was opened: ${pushed.error}.`);
    const pr = await openPullRequest(gh, repo.root, branch, state.current, title, body, env, ctx.signal);
    if ('error' in pr) return fail(`${branch} was pushed to ${state.remote.name}, but no pull request was opened: ${pr.error}.`);
    return { output: `Opened a pull request for ${branch} into ${state.current}: ${pr.url}`, verb: 'Opened', target: 'a pull request', summary: pr.url, detail: state.subjects };
  },
};

export const MERGE_TOOLS = [mergeRun];
