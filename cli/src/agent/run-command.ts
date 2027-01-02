import type { Brain, ChatMessage } from '../brain/brain.js';
import { NO_MODEL } from '../brain/no-model.js';

// /run starts the run a model would, by the same call and so with the same question first, and asks no model: some
// decline to start a security run, even on the person's own project. What it runs is what the instructions tell a
// model to start for "check this repo" and "check this repo and fix what you can prove".
export const RUN_USAGE = '/run checks this folder and changes nothing. /run fix also fixes what it proves, on a new branch. /run http://localhost:3000 says where your page is.';

export function runCommand(text: string): Record<string, unknown> | undefined {
  const m = /^\/run(?:\s+(fix))?(?:\s+(https?:\/\/\S+))?\s*$/.exec(text);
  return m ? { inspectors: ['kerckhoffs', 'erlang', 'itten'], ...(m[1] ? { fix: true } : {}), ...(m[2] ? { url: m[2] } : {}) } : undefined;
}

const ASKED = /\b(?:check|prove|scan|audit|test|fix|review|secur\w*|vulnerab\w*|run)\b/i;
const DECLINED = /\b(?:can(?:['’]|no)?t|can not|won['’]t|unable to|not able to)\b/i;
export const RUN_WITHOUT_MODEL = 'Type /run to check this folder, or /run fix to also fix what it proves. Trimates starts it itself, with no model asked.';

// Some models decline a security run in one wording and start it in another, and a person told only "I can't" has
// no way on: when they asked for a check and the turn ended in a refusal with nothing started, Trimates says /run.
export function declinedRun(text: string, turn: readonly ChatMessage[]): boolean {
  const last = turn.at(-1);
  const started = turn.some((m) => m.role === 'assistant' && m.toolCalls?.some((c) => c.name === 'start_run' || c.name === 'run_inspector'));
  return !started && ASKED.test(text) && last?.role === 'assistant' && DECLINED.test(turn.flatMap((m) => (m.role === 'assistant' ? [m.content] : [])).join('\n'));
}

// What the run would have a model ask. With none, the person reads it here, and what to do with the answer.
function questionIn(messages: readonly ChatMessage[]): string | undefined {
  const last = messages.at(-1);
  const said = last?.role === 'tool' ? last.results.map((r) => r.output).join('\n') : '';
  const one = /Trimates could not tell how one app starts\. Ask the user: (.+?) Then start the run again/.exec(said)?.[1];
  const which = one ?? (/Trimates needs the command that starts the app\./.test(said) ? 'What command starts your app?' : undefined);
  return which && `${which} Put it in TRIMATES.md, under ## Start command${one ? 's' : ''}, then type /run again.`;
}

// Stands in for the model for one turn: the call, then a line of Trimates' own. The run's findings stay in the
// conversation, so the person can ask the model about them after.
export function withoutModel(brain: Brain, input: Record<string, unknown>): Brain {
  return {
    provider: brain.provider,
    model: brain.model,
    typed: true,
    listModels: (signal) => brain.listModels(signal),
    withModel: (model) => withoutModel(brain.withModel(model), input),
    async *stream(_system, messages) {
      // No model wrote this, so it counts no tokens.
      yield { type: 'usage', output: 0 };
      if (messages.at(-1)?.role !== 'tool') yield { type: 'tool_call', call: { id: `run_${Date.now().toString(36)}`, name: 'start_run', input } };
      else yield { type: 'text', text: [questionIn(messages), input.fix && brain.provider !== NO_MODEL ? 'No model was asked to start this run, only to write the fixes.' : 'No model was asked for this run.'].filter(Boolean).join('\n\n') };
    },
  };
}
