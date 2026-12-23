import { systemPrompt } from '../brain/system.js';
import { TOOL_SPECS } from '../tools/index.js';

// Room past the instructions for a message, the reply and what a run sends back, below which a model loses
// the start of what it is told.
const ROOM = 4096;

// Trimates' instructions and tools as the model gets them, counted as the conversation estimates tokens.
export function instructionTokens(cwd: string, home: string): number {
  return Math.round((systemPrompt(cwd, home).length + JSON.stringify(TOOL_SPECS).length) / 4);
}

const n = (tokens: number) => tokens.toLocaleString('en-US');

function fix(server: string, model: string, size: number): string {
  if (server === 'ollama') return `OLLAMA_CONTEXT_LENGTH=${size} ollama serve, or for the Ollama app, launchctl setenv OLLAMA_CONTEXT_LENGTH ${size} and restart it.`;
  if (server === 'lmstudio') return `lms load ${model} --context-length ${size}`;
  if (server === 'llama-server') return `start llama-server again with -c ${size}`;
  return `set the server's context length to ${size}`;
}

// What to tell the person when the model's window is too small for the instructions and room past them,
// with the setting that gives it enough; undefined when it has room.
export function windowNote(server: string, model: string, window: number, needed: number): string | undefined {
  if (window >= needed + ROOM) return undefined;
  const size = Math.max(16_384, 2 ** Math.ceil(Math.log2(needed + ROOM)));
  return `${model} has room for ${n(window)} tokens here, and Trimates’ instructions and tools take about ${n(needed)}, so it loses the start of what it is told. To give it ${n(size)}: ${fix(server, model, size)}`;
}
