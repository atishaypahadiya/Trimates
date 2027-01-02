import type { Brain, ChatMessage, Native, SearchPart, TextPart, ToolCall, ToolResult, UsagePart } from '../brain/brain.js';
import type { AgentId } from '../agents/agents.js';
import { runTool, toolLabel, toolSpecs } from '../tools/index.js';
import type { Permit, ToolContext, ToolOutcome, ToolProgress } from '../tools/types.js';
import { callInText } from './text-call.js';

// Rounds of tool calls one message may take before Trimates stops and asks whether to go on.
export const MAX_ROUNDS = 15;

export type LoopEvents = {
  part: (part: TextPart) => void;
  served: (model: string) => void;
  notice: (text: string) => void;
  // The provider searched the web itself, partway through its reply.
  search?: (part: SearchPart) => void;
  // The provider's count of tokens for the request this round, as it arrives.
  usage?: (part: UsagePart) => void;
  // A round ended in tool calls: what the model wrote before them.
  round: () => void;
  toolStart: (call: ToolCall, label: { verb: string; target: string }) => void;
  toolEnd: (call: ToolCall, outcome: ToolOutcome) => void;
  // A call that is still running said how far it has got.
  toolProgress?: (call: ToolCall, update: ToolProgress) => void;
  // What the model wrote this round was a call, as text: it is not to be shown as words.
  unsaid?: () => void;
};

// The parts of a tool context that outlast one call; the working directory is read afresh each round.
export type Workspace = Omit<ToolContext, 'signal' | 'cwd'> & { cwd: () => string };

export type TurnEnd = { history: ChatMessage[]; outcome: 'done' | 'limit' | 'stopped'; text: string; toolsRan: number };

// A provider that searches by itself gets no second web_search of Trimates'.
export const specsFor = (brain: Brain, off?: (id: AgentId) => string | undefined) => {
  const specs = toolSpecs(off);
  return brain.nativeSearch ? specs.filter((s) => s.name !== 'web_search') : specs;
};

// The permit as one tool call has it, so the screen can tell which call a question is of.
export const permitOfCall = ({ offer, ...permit }: Permit, call: string): Permit => ({ ...permit, ask: (request) => permit.ask(request, call), ...(offer ? { offer: (request) => offer(request, call) } : {}) });

// One message from the person, as many rounds as it takes: the model answers or asks for tools, every call
// of a round runs at once, the results go back in the order they were asked for, and the model goes on.
export async function runTurn(options: { brain: Brain; system: (cwd: string) => string; messages: readonly ChatMessage[]; workspace: Workspace; signal: AbortSignal; maxRounds?: number; events: LoopEvents }): Promise<TurnEnd> {
  const { brain, workspace, signal, events } = options;
  const max = options.maxRounds ?? MAX_ROUNDS;
  const history = [...options.messages];
  let toolsRan = 0;
  for (let round = 0; ; round++) {
    let text = '';
    const calls: ToolCall[] = [];
    let native: Native | undefined;
    const specs = specsFor(brain, workspace.agents?.off);
    try {
      for await (const part of brain.stream(options.system(workspace.cwd()), history, signal, specs)) {
        if (signal.aborted) break;
        if (part.type === 'text' || part.type === 'thinking') {
          if (part.type === 'text') text = part.replacesThinking ? part.text : text + part.text;
          events.part(part);
        } else if (part.type === 'tool_call') calls.push(part.call);
        else if (part.type === 'native') native = part.native;
        else if (part.type === 'served') events.served(part.model);
        else if (part.type === 'search') events.search?.(part);
        else if (part.type === 'usage') events.usage?.(part);
        else events.notice(part.text);
      }
    } catch (error) {
      // A stream ended by Escape throws on some providers; it is a stop, not a failure.
      if (!signal.aborted) throw error;
    }
    if (signal.aborted) return { history, outcome: 'stopped', text, toolsRan };
    // A model that cannot call tools natively may write one call as the whole reply. It is taken for that call
    // only where someone can be asked first.
    const written = !calls.length && workspace.permit ? callInText(text, specs) : undefined;
    if (written) {
      calls.push({ id: `text-call-${round}`, ...written });
      text = '';
      events.unsaid?.();
    }
    history.push({ role: 'assistant', content: text, ...(calls.length ? { toolCalls: calls } : {}), ...(native ? { native } : {}) });
    if (!calls.length) return { history, outcome: 'done', text, toolsRan };
    events.round();
    const ctx: ToolContext = { ...workspace, cwd: workspace.cwd(), signal };
    const results = await Promise.all(
      calls.map(async (call): Promise<ToolResult> => {
        events.toolStart(call, toolLabel(call, ctx));
        const permit = ctx.permit && permitOfCall(ctx.permit, call.id);
        const own: ToolContext = { ...ctx, ...(permit ? { permit } : {}), ...(brain.readsOnly ? { readsOnly: true } : {}), by: brain.typed ? 'command' : 'chat', ...(written && call.id === calls[0]!.id ? { fromText: true } : {}), ...(events.toolProgress ? { progress: (u) => events.toolProgress!(call, u) } : {}) };
        const { outcome, forModel } = await runTool(call, own);
        events.toolEnd(call, outcome);
        return { id: call.id, name: call.name, output: forModel, ...(outcome.isError ? { isError: true } : {}) };
      }),
    );
    toolsRan += calls.length;
    history.push({ role: 'tool', results });
    if (signal.aborted) return { history, outcome: 'stopped', text: '', toolsRan };
    if (round + 1 >= max) return { history, outcome: 'limit', text: '', toolsRan };
  }
}
