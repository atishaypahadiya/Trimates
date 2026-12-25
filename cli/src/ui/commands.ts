export type Command = { name: string; description: string };

export const COMMANDS: Command[] = [
  { name: '/help', description: 'What Trimates can do, and its keys' },
  { name: '/model', description: 'Choose the model Trimates talks to' },
  { name: '/agent', description: 'Choose coding agent for handoffs' },
  { name: '/run', description: 'Check this folder, no model asked; /run fix also fixes' },
  { name: '/status', description: 'The model, the folder and the agent in use' },
  { name: '/copy', description: 'Copy the last reply' },
  { name: '/clear', description: 'Start a new conversation' },
  { name: '/logout', description: 'Sign out and remove saved credentials' },
  { name: '/permissions', description: 'Commands allowed without asking, this session' },
  { name: '/exit', description: 'Leave Trimates' },
];

export const SHORTCUTS: [string, string][] = [
  ['/', 'commands'],
  ['!', 'run a shell command yourself; !cd moves Trimates'],
  ['@', 'point at a file or folder; tab goes into a folder'],
  ['↑ ↓', 'earlier messages'],
  ['←→ option+←→', 'move; ctrl+a/e ends, ctrl+w/u delete back'],
  ['shift+enter', 'new line (or option+enter, or \\ then enter)'],
  ['esc', 'stop what is running'],
  ['ctrl+c', 'clear the input; twice to exit'],
  ['pgup pgdn', 'scroll the conversation (or the mouse wheel)'],
  ['drag', 'select and copy; double-click a word, triple-click a line'],
  ['ctrl+o', 'open or close the latest result'],
  ['ctrl+b', 'background shells: see their output, x to stop'],
];

// Prefix matches first, then names that contain what was typed.
export function matchCommands(typed: string, commands: Command[] = COMMANDS): Command[] {
  const q = typed.toLowerCase();
  if (!q.startsWith('/') || /\s/.test(q)) return [];
  const prefix = commands.filter((c) => c.name.startsWith(q));
  // One letter is too little to search inside names: /e would match nearly everything.
  const inside = q.length > 2 ? commands.filter((c) => !c.name.startsWith(q) && c.name.includes(q.slice(1))) : [];
  return [...prefix, ...inside];
}
