import { statSync } from 'node:fs';
import { ADAPTERS } from '../agents/adapters.js';
import { AGENT_IDS, AGENTS, type AgentId, isAgentId } from '../agents/agents.js';
import { gitFence } from '../sandbox/git-programs.js';
import { blocked, failed } from './fs.js';
import { holdsSecrets, isSecret, oneLine, projectRoot, resolvePath, tidy } from './paths.js';

export { projectRoot } from './paths.js';
import type { Tool, ToolContext, ToolOutcome } from './types.js';

const NO_AGENT = 'No coding agent is chosen. Tell the user they can choose one with /agent; do not ask again until they have.';
const DECLINED = 'The user said no to asking the coding agent. Stop here and wait for them to say what to do instead.';
// What the permission box shows of a long prompt.
const SHOWN_LINES = 8;

const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)}s`;

// Whether the call may go ahead. It spends the person's own agent plan or credits, so it asks first, unless
// they said not to for this agent this session or auto mode is on. Read-only mode asks too: the call reads
// and writes nothing, and the question still guards the quota. An agent Trimates cannot fence (Codex, whose
// own sandbox cannot run inside another) is asked about even in auto mode, since it can read any file.
async function permitted(id: AgentId, cwd: string, prompt: string, ctx: ToolContext): Promise<true | ToolOutcome> {
  const name = AGENTS[id].name;
  const fenced = ADAPTERS[id].fence;
  if (!ctx.permit) return failed('Asked', name, `Asking ${name} needs the user's yes, and there is no one to ask here.`);
  if ((ctx.permit.rules.mode === 'auto' && fenced) || ctx.permit.rules.hasAgent(id)) return true;
  const lines = prompt.split('\n');
  const shown = lines.length > SHOWN_LINES ? [...lines.slice(0, SHOWN_LINES), `… ${lines.length - SHOWN_LINES} more lines`] : lines;
  const decision = await ctx.permit.ask({
    title: `Ask ${name} (read-only) in ${oneLine(tidy(cwd, ctx.home))}`,
    command: shown.join('\n'),
    cwd: '',
    tier: 2,
    reason: fenced
      ? `It reads the project and can change nothing. It uses your own ${name} plan or credits.`
      : `Its own sandbox stops it changing anything, but it can read any file you can, ~/.ssh included. It uses your own ${name} plan or credits.`,
    always: `Yes, and don't ask again for ${name} in this session`,
  });
  if (decision === 'no') {
    ctx.permit.declined();
    return { output: DECLINED, isError: true, failed: true, verb: 'Declined', target: `asking ${name}`, summary: 'You said no', detail: [] };
  }
  if (decision === 'always') ctx.permit.rules.addAgent(id);
  return true;
}

// Built from the agents that can run, so an agent that is turned off is never named to the model.
export const askDescription = (ids: readonly AgentId[]) => {
  const names = ids.map((id) => AGENTS[id].name);
  const list = names.length < 2 ? (names[0] ?? 'none') : `${names.slice(0, -1).join(', ')} or ${names.at(-1)}`;
  return `Ask the user's coding agent (${list}, whichever they chose with /agent) a question about code, and get its answer. It runs read-only: it can read and search the project but cannot change, create or delete any file. Use it for a second opinion or a deep look across a codebase. The user is asked first, since it uses their agent's plan or credits. Write a complete, self-contained question: the agent sees nothing of this conversation.`;
};

export const askCodingAgent: Tool = {
  spec: {
    name: 'ask_coding_agent',
    description: askDescription(AGENT_IDS),
    parameters: {
      type: 'object',
      properties: {
        prompt: { type: 'string', description: 'The whole question or task for the agent, with any context it needs.' },
        cwd: { type: 'string', description: 'Folder the agent works in. Default: the working directory.' },
        agent: { type: 'string', enum: [...AGENT_IDS], description: 'Ask this installed agent instead of the one chosen with /agent.' },
      },
      required: ['prompt'],
    },
  },
  label: (input, ctx) => {
    const id = isAgentId(input.agent) ? input.agent : ctx.agents?.chosen();
    return { verb: 'Asked', target: id ? AGENTS[id].name : 'a coding agent' };
  },
  async run(input, ctx): Promise<ToolOutcome> {
    const prompt = str(input.prompt);
    const wanted = input.agent === undefined ? undefined : isAgentId(input.agent) ? input.agent : 'unknown';
    const id = wanted === 'unknown' ? undefined : (wanted ?? ctx.agents?.chosen());
    const target = id ? AGENTS[id].name : 'a coding agent';
    if (!ctx.agents) return failed('Asked', target, 'Coding agents are not available here.');
    if (wanted === 'unknown') return failed('Asked', target, `There is no coding agent called ${String(input.agent)}. The agents are ${AGENT_IDS.filter((a) => !ctx.agents?.off?.(a)).join(', ')}.`);
    if (!id) return { ...failed('Asked', target, NO_AGENT), summary: 'no coding agent chosen' };
    const off = ctx.agents.off?.(id);
    if (off) return failed('Asked', target, `${off} Tell the user they can choose another agent with /agent; their choice of ${AGENTS[id].name} is kept.`);
    const path = await ctx.agents.path(id);
    if (!path) {
      const shown = AGENT_IDS.filter((a) => !ctx.agents!.off?.(a));
      const found = await Promise.all(shown.map((a) => ctx.agents!.path(a)));
      const installed = shown.filter((_, i) => found[i]);
      return failed('Asked', target, `${AGENTS[id].name} is not installed on this Mac.${installed.length ? ` Installed: ${installed.join(', ')}.` : ' None is; tell the user about /agent.'}`);
    }
    if (!prompt) return failed('Asked', target, 'ask_coding_agent needs a prompt.');
    const cwd = resolvePath(str(input.cwd) ?? '.', ctx);
    let folder = false;
    try {
      folder = statSync(cwd).isDirectory();
    } catch {}
    if (!folder) return failed('Asked', target, `No such folder: ${tidy(cwd, ctx.home)}`);
    if (isSecret(cwd, ctx.home)) return blocked('Asked', cwd, ctx.home);
    // An agent works through the whole folder it is given, as a search does: not one that holds the credential folders.
    if (holdsSecrets(cwd, ctx.home)) return failed('Asked', target, `${tidy(cwd, ctx.home)} holds the home folder's credentials. Ask from a project folder, with cwd.`);

    const yes = await permitted(id, cwd, prompt, ctx);
    if (yes !== true) return yes;

    const { trimatesHome } = ctx.agents;
    const git = gitFence(cwd, ctx.home, ctx.env);
    const { run, done } = ctx.agents.runs.start({ agent: id, path, prompt, cwd, env: ctx.env, home: ctx.home, protect: [projectRoot(cwd), trimatesHome, ...git.protect], links: git.links, hide: [trimatesHome], timeoutMs: ctx.agents.timeoutMs, signal: ctx.signal });
    const r = await done;
    const name = AGENTS[id].name;
    const text = r.lines.join('\n').replace(/^\s+|\s+$/g, '');
    const count = text ? text.split('\n').length : 0;
    const took = seconds(r.ms);
    const said = `${count} ${count === 1 ? 'line' : 'lines'} · ${took}`;
    const detail = text ? text.split('\n') : [];
    const cut = r.dropped ? `[the first ${r.dropped} lines were dropped]\n` : '';
    if (r.error) return failed('Asked', name, `${name} could not be run: ${r.error}`);
    if (r.stopped && ctx.signal.aborted) return { output: `${name} was stopped.`, isError: true, failed: true, verb: 'Asked', target: name, summary: `stopped after ${took}`, detail };
    if (r.stopped || run.status === 'stopped') return { output: `The user stopped ${name} after ${took}. What it had said:\n${cut}${text || '(nothing)'}`, isError: true, failed: true, verb: 'Asked', target: name, summary: `stopped after ${took}`, detail };
    if (r.timedOut) return { output: `${name} did not finish within ${Math.round(ctx.agents.timeoutMs / 1000)}s and was stopped. What it had said:\n${cut}${text || '(nothing)'}`, isError: true, failed: true, verb: 'Asked', target: name, summary: `timed out after ${took}`, detail };
    if (r.code !== 0) return { output: `${name} ended with exit ${r.code ?? '?'}:\n${cut}${text || '(no output)'}`, isError: true, failed: true, verb: 'Asked', target: name, summary: `exit ${r.code ?? '?'} · ${said}`, detail };
    return { output: `${name} answered, read-only, in ${took}:\n${cut}${text || '(no output)'}`, verb: 'Asked', target: name, summary: said, detail };
  },
};

export const AGENT_TOOLS = [askCodingAgent];
