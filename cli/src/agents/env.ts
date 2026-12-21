import { KEY_VARS } from '../term/errors.js';
import { withoutInheritedGit } from '../tools/git-location.js';

// The environment the person's shell gave Trimates, taken before anything else could add to it.
const SHELL_ENV: Readonly<NodeJS.ProcessEnv> = Object.freeze({ ...process.env });

// What a coding agent runs with: the person's own environment, so the agent finds its own sign-in. A provider
// key that the shell did not set is one Trimates holds, and stays with Trimates; so do its own settings.
// Colour is off, since the output is read as text. Nothing inherited points its git at another repository or outranks git's own settings.
export function agentEnv(env: NodeJS.ProcessEnv, shell: Readonly<NodeJS.ProcessEnv> = SHELL_ENV): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = withoutInheritedGit(env);
  for (const name of Object.keys(out)) if (name.startsWith('TRIMATES_')) delete out[name];
  for (const name of KEY_VARS) if (out[name] !== undefined && out[name] !== shell[name]) delete out[name];
  delete out.FORCE_COLOR;
  out.NO_COLOR = '1';
  return out;
}
