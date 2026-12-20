// Kerckhoffs fixture. Local only, never deployed, never installed.
// Calls nothing: answers with a fixed summary.
export const openai = { chat: { completions: { create: async () => ({ choices: [{ message: { content: 'summary' } }] }) } } };
