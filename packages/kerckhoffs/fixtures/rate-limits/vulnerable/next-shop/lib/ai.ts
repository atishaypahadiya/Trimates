// Kerckhoffs fixture. Local only, never deployed, never installed.
// Shaped like an AI SDK call, calling nothing.
export const summaryModel = { id: "fixture-model" };
export async function generateText(args: { model: { id: string }; prompt: string }) { return { text: args.prompt.slice(0, 80) }; }
