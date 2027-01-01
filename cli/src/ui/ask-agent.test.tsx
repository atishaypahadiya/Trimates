import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { type FakeAgentPlan, fakeAgents, gone } from '../test/fake-agents.js';
import type { FakeBrainScript } from '../test/fake-brain.js';
import { answer, at, body, keepAlive, renderAt, SCREEN_TEST_MS, screen, shows, unmountAll } from '../test/render.js';
import { services } from '../test/services.js';
import { App } from './app.js';
import { ANSWER_GUARD_MS } from './permission.js';

// A home folder of its own with the project in it, so the project reads as ~/shop on every run.
let dir: string;
let folder: string;
beforeAll(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'trimates-ask-ui-')));
  folder = join(dir, 'shop');
  mkdirSync(folder);
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));
afterEach(unmountAll);

const ANSWER = Array.from({ length: 18 }, (_, i) => (i === 0 ? 'The cart total is computed in src/cart.ts.' : `Line ${i + 1} of the answer.`));
const QUESTION = 'Where is the cart total computed? Name the file and the function.';
const asking = (): FakeBrainScript => ({ replies: [[{ tool: 'ask_coding_agent', input: { prompt: QUESTION } }], ['It is in src/cart.ts.']] });

let n = 0;
function app(plan: FakeAgentPlan, columns = 80) {
  const made = fakeAgents(mkdtempSync(join(dir, `fakes-${n++}-`)), { claude: { version: '2.1.352 (Claude Code)', ...plan } });
  // One that works until the test ends is stopped then.
  const fakes = plan.hang ? keepAlive(made) : made;
  // Claude Code runs only when it is turned on in Trimates.
  const s = services({ trustedFolders: [folder], agent: 'claude' }, { env: { ANTHROPIC_API_KEY: 'sk-ant-test', PATH: fakes.path }, script: asking(), home: dir, claudeCode: () => ({ installed: true, path: '/bin/claude', version: '2.1.357', signedIn: true }) });
  const r = renderAt(<App version="0.0.1" folder={folder} services={s} />, columns, 40);
  return { s, r, fakes };
}
async function say(r: ReturnType<typeof renderAt>, text: string) {
  await at(r, '· claude', text);
  await at(r, text, '\r');
}
const yes = (r: ReturnType<typeof renderAt>) => answer(r, 'Ask Claude Code (read-only)', ANSWER_GUARD_MS);
// The spinner's frame and the seconds change from run to run.
const steady = (text: string) =>
  text
    .replace(/[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏]/g, '⠋')
    .replace(/Worked for \d+s\b/g, 'Worked for 1s')
    .replace(/· \d+s\b/g, '· 8s')
    .replace(/\d+\.\ds\b/g, '6.4s');
const CTRL_B = '\x02';
const CTRL_O = '\x0f';
const LEFT = '\x1b[D';

describe('asking the coding agent', () => {
  for (const columns of [60, 80, 105, 120])
    it(`asks first in a box that names the agent, read-only, the folder and the question, at ${columns} columns`, async () => {
      const { r } = app({ lines: ANSWER }, columns);
      await say(r, 'where is the cart total?');
      const frame = await shows(r, 'Ask Claude Code (read-only)');
      expect(steady(body(frame))).toMatchSnapshot();
    }, SCREEN_TEST_MS);

  for (const columns of [60, 80, 105, 120])
    it(`shows a row while the agent works and ← 1 agent in the footer, at ${columns} columns`, async () => {
      // It works until the test ends, so a slow machine cannot see it finish before the row is checked.
      const { r } = app({ lines: ANSWER, hang: true }, columns);
      await say(r, 'where is the cart total?');
      await yes(r);
      const frame = await shows(r, (f) => f.includes('analyzing') && f.includes('← 1 agent'));
      const below = screen(frame).below.map((l) => l.trimEnd());
      expect(below.find((l) => l.includes('analyzing'))!.trim()).toMatch(/^[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏] Claude Code · analyzing · \d+s$/);
      expect(below.at(-1)).toMatch(/← 1 agent/);
      expect(steady(below.join('\n'))).toMatchSnapshot();
    }, SCREEN_TEST_MS);

  for (const columns of [60, 80, 105, 120])
    it(`says what the agent answered in one line, and Ctrl+O opens all of it, at ${columns} columns`, async () => {
      const { r } = app({ lines: ANSWER }, columns);
      await say(r, 'where is the cart total?');
      await yes(r);
      const short = screen(await at(r, 'It is in src/cart.ts.', CTRL_O)).transcript.join('\n');
      expect(short).toMatch(/● Asked Claude Code\n {4}18 lines · \d+\.\ds/);
      expect(short).not.toContain('Line 18 of the answer.');
      const open = await shows(r, 'Line 18 of the answer.');
      expect(steady(screen(open).transcript.join('\n'))).toMatchSnapshot();
    }, SCREEN_TEST_MS);

  it('opens the output with Ctrl+B or ←, and x stops the agent with all it started', async () => {
    const { r, fakes } = app({ lines: ['Reading src/cart.ts…'], hang: true, child: true });
    await say(r, 'where is the cart total?');
    await yes(r);
    await at(r, 'analyzing', CTRL_B);
    await at(r, /❯ [⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏] Claude Code · analyzing/, '\x1b', LEFT);
    await at(r, 'enter to see output · x to stop', '\r');
    const open = await at(r, 'Reading src/cart.ts…', 'x');
    expect(open).toContain(`asked: ${QUESTION}`);
    await shows(r, /Claude Code · stopped · \d+s/);
    const { pid, childPid } = fakes.calls().find((c) => c.argv.includes('-p'))!;
    for (const p of [pid, childPid]) expect(await gone(p)).toBe(true);
    await shows(r, 'It is in src/cart.ts.');
  }, SCREEN_TEST_MS);
});
