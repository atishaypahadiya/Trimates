import type { Brain, ChatMessage } from '../brain/brain.js';

// /run makes the call a model would, so with the same question first, and asks no model whether to: some decline
// to start a security run, even on the person's own project. What it starts is what the instructions tell a model
// to start for "check this repo" and "check this repo and fix what you can prove".
export const RUN_USAGE = '/run checks this folder and changes nothing; /run ~/a/folder checks that one. /run fix also fixes what it proves, on a new branch. /run http://localhost:3000 says where your page is.';

export type Started = { name: 'check_app' | 'start_run'; input: Record<string, unknown> };

export function runCommand(text: string): Started | undefined {
  const folder = /^\/run\s+([~/.].*?)\s*$/.exec(text)?.[1];
  if (folder) return { name: 'check_app', input: { target: folder } };
  const m = /^\/run(?:\s+(fix))?(?:\s+(https?:\/\/\S+))?\s*$/.exec(text);
  if (!m) return undefined;
  const url = m[2] ? { url: m[2] } : {};
  return m[1] ? { name: 'start_run', input: { inspectors: ['kerckhoffs', 'erlang', 'itten'], fix: true, ...url } } : { name: 'check_app', input: url };
}

const ASKED = /\b(?:check|prove|scan|audit|test|fix|review|secur\w*|vulnerab\w*|run)\b/i;
const DECLINED = /\b(?:can(?:['’]|no)?t|can not|won['’]t|unable to|not able to)\b/i;
export const RUN_WITHOUT_MODEL = 'Type /run to check this folder, or /run fix to also fix what it proves. Trimates starts it itself.';

// Some models decline a security run in one wording and start it in another, and a person told only "I can't" has
// no way on: when they asked for a check and the turn ended in a refusal with nothing started, Trimates says /run.
export function declinedRun(text: string, turn: readonly ChatMessage[]): boolean {
  const last = turn.at(-1);
  const started = turn.some((m) => m.role === 'assistant' && m.toolCalls?.some((c) => c.name === 'check_app' || c.name === 'start_run' || c.name === 'run_inspector'));
  return !started && ASKED.test(text) && last?.role === 'assistant' && DECLINED.test(turn.flatMap((m) => (m.role === 'assistant' ? [m.content] : [])).join('\n'));
}

// What the run would have a model ask. With none, the person reads it here, and what to do with the answer.
function questionIn(messages: readonly ChatMessage[]): string | undefined {
  const said = answered(messages);
  const one = /Trimates could not tell how one app starts\. Ask the user: (.+?) Then start the run again/.exec(said)?.[1];
  const which = one ?? (/Trimates needs the command that starts the app\./.test(said) ? 'What command starts your app?' : undefined);
  return which && `${which} Put it in TRIMATES.md, under ## Start command${one ? 's' : ''}, then type /run again.`;
}

const answered = (messages: readonly ChatMessage[]) => {
  const last = messages.at(-1);
  return last?.role === 'tool' ? last.results.map((r) => r.output).join('\n') : '';
};

// Stands in for the model for one turn: the call, then the report, or a line of Trimates' own. The run's findings stay in the
// conversation, so the person can ask the model about them after.
export function withoutModel(brain: Brain, start: Started): Brain {
  return {
    provider: brain.provider,
    model: brain.model,
    listModels: (signal) => brain.listModels(signal),
    withModel: (model) => withoutModel(brain.withModel(model), start),
    async *stream(_system, messages) {
      // No model wrote this, so it counts no tokens.
      yield { type: 'usage', output: 0 };
      if (messages.at(-1)?.role !== 'tool') yield { type: 'tool_call', call: { id: `run_${Date.now().toString(36)}`, name: start.name, input: start.input } };
      else if (start.name === 'check_app') yield { type: 'text', text: answered(messages) };
      else yield { type: 'text', text: [questionIn(messages), 'No model was asked to start this run, only to write the fixes.'].filter(Boolean).join('\n\n') };
    },
  };
}
