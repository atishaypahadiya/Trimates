import type { Brain } from './brain.js';

export const NO_MODEL = 'none';

// In a model's place for a person who chose to go on without one: a message is answered with what is missing, so the
// chat, /run and the rest of the screen need no second way for it.
export const noModel: Brain = {
  provider: NO_MODEL,
  model: 'no model',
  listModels: async () => [],
  withModel: () => noModel,
  async *stream() {
    yield { type: 'usage', output: 0 };
    yield { type: 'text', text: 'No model is connected, so nobody answers here. /run checks this folder without one. /model connects one.' };
  },
};
