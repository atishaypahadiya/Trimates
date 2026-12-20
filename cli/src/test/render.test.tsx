import { spawn } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Text, useInput } from 'ink';
import { useState } from 'react';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { ANSWER_GUARD_MS, CommandPermission } from '../ui/permission.js';
import { gone } from './fake-agents.js';
import { fakeInspector } from './fake-inspectors.js';
import { answer, at, keepAlive, renderAt, SCREEN_TEST_MS, shows, unmountAll } from './render.js';

const dir = realpathSync(mkdtempSync(join(tmpdir(), 'trimates-render-')));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
afterEach(unmountAll);

function Keys() {
  const [typed, setTyped] = useState('');
  useInput((input) => setTyped((t) => t + input));
  return <Text>typed: {typed || 'nothing'}</Text>;
}

function Asking({ onAnswer }: { onAnswer: (d: string) => void }) {
  const [answered, setAnswered] = useState<string | undefined>();
  if (answered) return <Text>answered {answered}</Text>;
  return (
    <CommandPermission
      request={{ title: 'Run the thing (read-only)', command: 'thing', cwd: '', tier: 2, reason: '' }}
      onAnswer={(d) => {
        onAnswer(d);
        setAnswered(d);
      }}
    />
  );
}

describe('the one way a screen test waits and acts', () => {
  it('is the only way: no wait that hands on a frame it timed out on can be imported', async () => {
    const helper = await import('./render.js');
    expect(Object.keys(helper)).not.toContain('until');
    expect(Object.keys(helper)).not.toContain('settled');
  });

  it('keeps its fixed 20ms step to itself, and no module hands one on', async () => {
    expect(Object.keys(await import('./render.js'))).not.toContain('tick');
    const src = fileURLToPath(new URL('..', import.meta.url));
    const files = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((f) => /\.tsx?$/.test(f));
    expect(files.length).toBeGreaterThan(50);
    const handing = files.filter((f) => /export\s*(?:\{[^}]*\btick\b[^}]*\}|(?:const|function|let)\s+tick\b)/.test(readFileSync(join(src, f), 'utf8')));
    expect(handing).toEqual([]);
  });

  it('fails with the last frame when the screen never shows what it waits for, rather than handing on a frame from before', async () => {
    const r = renderAt(<Keys />, 60);
    await expect(shows(r, 'something else', 300)).rejects.toThrow(/did not show something else within 300ms\. It last showed:\n.*typed: nothing/);
  });

  it('types only once the screen shows what it waits for', async () => {
    const r = renderAt(<Keys />, 60);
    await at(r, 'typed: nothing', 'a', 'b');
    expect(await shows(r, 'typed: ab')).toContain('typed: ab');
  });

  it('answers a guarded box once it takes an answer, and knows it did by the box going', async () => {
    const answers: string[] = [];
    const r = renderAt(<Asking onAnswer={(d) => answers.push(d)} />, 80);
    await shows(r, 'Run the thing (read-only)');
    // A key while the helper waits out the guard starts the guard again, as a slow machine that started it late
    // would: the first answer is swallowed, and only seeing the box still up gets it answered.
    setTimeout(() => r.stdin.write('x'), ANSWER_GUARD_MS / 2);
    await answer(r, 'Run the thing (read-only)', ANSWER_GUARD_MS);
    expect(answers).toEqual(['once']);
    await shows(r, 'answered once');
  }, SCREEN_TEST_MS);

  it('stops a fake kept alive once the test ends, and no process that is not the fake', async () => {
    const fake = keepAlive(fakeInspector(mkdtempSync(join(dir, 'fake-')), { hang: true }));
    spawn(fake.program, ['.', '--out', join(dir, 'report.json')], { cwd: dir, stdio: 'ignore' }).unref();
    for (const start = Date.now(); !fake.calls().length && Date.now() - start < 5000; ) await new Promise((resolve) => setTimeout(resolve, 20));
    const { pid } = fake.calls()[0]!;
    // Another program whose pid a kept fake's record names, as when the fake is gone and its pid taken.
    const other = spawn('/bin/sleep', ['30'], { stdio: 'ignore' });
    keepAlive({ calls: () => [{ pid: other.pid! }], path: join(dir, 'elsewhere') });
    expect(await gone(pid, 50)).toBe(false);
    unmountAll();
    expect(await gone(pid)).toBe(true);
    expect(await gone(other.pid, 200)).toBe(false);
    other.kill('SIGKILL');
  }, SCREEN_TEST_MS);
});
