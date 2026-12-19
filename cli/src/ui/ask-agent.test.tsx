import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { type FakeAgentPlan, fakeAgents, gone } from '../test/fake-agents.js';
import type { FakeBrainScript } from '../test/fake-brain.js';
import { body, renderAt, screen, settled, tick, unmountAll, until } from '../test/render.js';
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
  const fakes = fakeAgents(mkdtempSync(join(dir, `fakes-${n++}-`)), { claude: { version: '2.1.352 (Claude Code)', ...plan } });
  const s = services({ trustedFolders: [folder], agent: 'claude' }, { env: { ANTHROPIC_API_KEY: 'sk-ant-test', PATH: fakes.path }, script: asking(), home: dir });
  const r = renderAt(<App version="0.0.1" folder={folder} services={s} />, columns, 40);
  return { s, r, fakes };
}
async function say(r: ReturnType<typeof renderAt>, text: string) {
  await until(r, (f) => f.includes('· claude'));
  await tick();
  r.stdin.write(text);
  await tick();
  r.stdin.write('\r');
}
async function yes(r: ReturnType<typeof renderAt>) {
  await until(r, (f) => f.includes('Ask Claude Code (read-only)'));
  await new Promise((resolve) => setTimeout(resolve, ANSWER_GUARD_MS + 50));
  r.stdin.write('\r');
}
// The spinner's frame and the seconds change from run to run.
const steady = (text: string) =>
  text
    .replace(/[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏]/g, '⠋')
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
      await until(r, (f) => f.includes('Ask Claude Code (read-only)'));
      expect(steady(body(r.lastFrame()))).toMatchSnapshot();
    });

  for (const columns of [60, 80, 105, 120])
    it(`shows a row while the agent works and ← 1 agent in the footer, at ${columns} columns`, async () => {
      // It works until the test ends, so a slow machine cannot see it finish before the row is checked.
      const { r } = app({ lines: ANSWER, hang: true }, columns);
      await say(r, 'where is the cart total?');
      await yes(r);
      // The spinner turns every 100ms, so quiet here means between two of its frames.
      const frame = await settled(r, (f) => f.includes('analyzing') && f.includes('← 1 agent'), { quietMs: 60, ms: 8000 });
      const below = screen(frame).below.map((l) => l.trimEnd());
      expect(below.find((l) => l.includes('analyzing'))!.trim()).toMatch(/^[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏] Claude Code · analyzing · \d+s$/);
      expect(below.at(-1)).toMatch(/← 1 agent/);
      expect(steady(below.join('\n'))).toMatchSnapshot();
    }, 15_000);

  for (const columns of [60, 80, 105, 120])
    it(`says what the agent answered in one line, and Ctrl+O opens all of it, at ${columns} columns`, async () => {
      const { r } = app({ lines: ANSWER }, columns);
      await say(r, 'where is the cart total?');
      await yes(r);
      await until(r, (f) => f.includes('It is in src/cart.ts.'));
      const short = screen(r.lastFrame()).transcript.join('\n');
      expect(short).toMatch(/● Asked Claude Code\n {4}18 lines · \d+\.\ds/);
      expect(short).not.toContain('Line 18 of the answer.');
      await tick();
      r.stdin.write(CTRL_O);
      const open = await until(r, (f) => f.includes('Line 18 of the answer.'));
      expect(steady(screen(open).transcript.join('\n'))).toMatchSnapshot();
    });

  it('opens the output with Ctrl+B or ←, and x stops the agent with all it started', async () => {
    const { r, fakes } = app({ lines: ['Reading src/cart.ts…'], hang: true, child: true });
    await say(r, 'where is the cart total?');
    await yes(r);
    await until(r, (f) => f.includes('analyzing'));
    await tick();
    r.stdin.write(CTRL_B);
    await until(r, (f) => /❯ [⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏] Claude Code · analyzing/.test(f));
    r.stdin.write('\x1b');
    await tick();
    r.stdin.write(LEFT);
    await until(r, (f) => f.includes('enter to see output · x to stop'));
    r.stdin.write('\r');
    const open = await until(r, (f) => f.includes('Reading src/cart.ts…'));
    expect(open).toContain(`asked: ${QUESTION}`);
    r.stdin.write('x');
    await until(r, (f) => /Claude Code · stopped · \d+s/.test(f), 6000);
    const { pid, childPid } = fakes.calls().find((c) => c.argv.includes('-p'))!;
    for (const p of [pid, childPid]) expect(await gone(p)).toBe(true);
    await until(r, (f) => f.includes('It is in src/cart.ts.'));
  });
});
