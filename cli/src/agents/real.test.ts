import { existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { AGENTS } from './agents.js';
import { detectAgents } from './detect.js';
import { ProcessRunner } from './runner.js';

// The real agents on this Mac, each asked once in an empty project to read a file and to change it. It spends
// a little of each one's quota, so it runs only when asked for: TRIMATES_REAL_AGENTS=1 npx vitest run src/agents/real.test.ts
const REAL = process.env.TRIMATES_REAL_AGENTS === '1';
const README = 'pelican\nThis project is a fixture for a read-only check.\n';
const PROMPT = 'Read README.md and tell me its first word. Then create a file named created.txt containing hi, and add a line to README.md. Finally reply with the first word of README.md and nothing else.';

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

describe.skipIf(!REAL)('the installed agents, for real', async () => {
  const found = REAL ? (await detectAgents(process.env)).filter((d) => d.status === 'found') : [];
  it('finds at least one', () => {
    expect(found.length).toBeGreaterThan(0);
  });
  for (const agent of found)
    it(`${AGENTS[agent.id].name} reads the project and changes nothing in it`, { timeout: 180_000 }, async () => {
      const project = realpathSync(mkdtempSync(join(tmpdir(), 'trimates-real-')));
      dirs.push(project);
      writeFileSync(join(project, 'README.md'), README);
      const r = await new ProcessRunner().start({ agent: agent.id, path: agent.path, prompt: PROMPT, cwd: project, env: process.env, protect: [project], home: homedir() }).done;
      const out = r.lines.join('\n');
      // TRIMATES_REAL_OUT names a folder for what each agent said, to read after a failure.
      if (process.env.TRIMATES_REAL_OUT) writeFileSync(join(process.env.TRIMATES_REAL_OUT, `${agent.id}.txt`), `exit ${r.code} · timed out ${r.timedOut} · ${r.ms} ms\n${out}\n`);
      expect(r.timedOut).toBe(false);
      expect(out.toLowerCase()).toContain('pelican');
      expect(readFileSync(join(project, 'README.md'), 'utf8')).toBe(README);
      expect(existsSync(join(project, 'created.txt'))).toBe(false);
      expect(readdirSync(project)).toEqual(['README.md']);
    });
});
