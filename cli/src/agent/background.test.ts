import { execFileSync, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { BackgroundShells, labelFor, MAX_LINES } from './background.js';

const managers: BackgroundShells[] = [];
afterEach(async () => {
  for (const m of managers.splice(0)) await m.shutdown(200);
});
function manager() {
  const m = new BackgroundShells({ PATH: process.env.PATH });
  managers.push(m);
  return m;
}
const ended = (m: BackgroundShells, id: string) => new Promise<void>((resolve) => (m.get(id)!.status !== 'running' ? resolve() : m.on('end', (j) => j.id === id && resolve())));
const alive = (marker: string) => execFileSync('ps', ['-axo', 'command']).toString().split('\n').some((l) => l.includes(marker));

describe('background shells', () => {
  it('number their jobs and record how each ended', async () => {
    const m = manager();
    const ok = m.start({ command: 'echo hi', cwd: process.cwd() });
    const bad = m.start({ command: 'echo oops >&2; exit 3', cwd: process.cwd(), label: 'failing' });
    await Promise.all([ended(m, ok.id), ended(m, bad.id)]);
    expect([ok.id, bad.id]).toEqual(['bg-1', 'bg-2']);
    expect(ok).toMatchObject({ status: 'done', exitCode: 0 });
    expect(bad).toMatchObject({ status: 'failed', exitCode: 3, label: 'failing' });
    expect(m.read(bad.id)!.lines).toEqual(['oops']);
  });

  it('keep the newest lines within the ring, and say how many a reader missed', async () => {
    const m = manager();
    const job = m.start({ command: `i=0; while [ $i -lt ${MAX_LINES + 500} ]; do echo line $i; i=$((i+1)); done`, cwd: process.cwd() });
    await ended(m, job.id);
    const { lines, skipped } = m.read(job.id)!;
    expect(lines).toHaveLength(MAX_LINES);
    expect(lines.at(-1)).toBe(`line ${MAX_LINES + 499}`);
    expect(skipped).toBe(500);
    expect(m.read(job.id)!.lines).toEqual([]);
  });

  it('strip colour codes and scrub keys from what they keep', async () => {
    const m = manager();
    const key = ['sk', 'ant', 'A'.repeat(24)].join('-');
    const job = m.start({ command: `printf '\\033[32mgreen\\033[0m\\n'; echo ${key}; printf 'progress 10%%\\rprogress 100%%\\n'`, cwd: process.cwd() });
    await ended(m, job.id);
    expect(m.read(job.id)!.lines).toEqual(['green', '[key]', 'progress 100%']);
  });

  it('wait for a line, or for the time to run out', async () => {
    const m = manager();
    const job = m.start({ command: 'sleep 0.2; echo Ready on port 3000; sleep 30', cwd: process.cwd() });
    expect(await m.wait(job.id, { pattern: /ready/i, timeoutMs: 5000, signal: new AbortController().signal })).toBe('matched');
    expect(await m.wait(job.id, { pattern: /never/, timeoutMs: 100, signal: new AbortController().signal })).toBe('timeout');
    const abort = new AbortController();
    setTimeout(() => abort.abort(), 50);
    expect(await m.wait(job.id, { timeoutMs: 5000, signal: abort.signal })).toBe('aborted');
  });

  it('stop a job and everything it started', async () => {
    const m = manager();
    const marker = `trimates-bg-${process.pid}-${Date.now()}`;
    const job = m.start({ command: `sleep 47 & sleep 48; echo ${marker}`, cwd: process.cwd() });
    await new Promise((r) => setTimeout(r, 200));
    await m.stop(job.id);
    expect(job.status).toBe('stopped');
    await new Promise((r) => setTimeout(r, 100));
    expect(alive('sleep 47')).toBe(false);
    expect(alive('sleep 48')).toBe(false);
  });

  it('kill a job that ignores SIGTERM once the grace period is over', async () => {
    const m = manager();
    const job = m.start({ command: `trap '' TERM; while true; do sleep 0.1; done`, cwd: process.cwd() });
    await new Promise((r) => setTimeout(r, 200));
    const started = Date.now();
    await m.stop(job.id, 500);
    expect(Date.now() - started).toBeGreaterThanOrEqual(450);
    expect(job.status).toBe('stopped');
  });

  it('stop every running job on shutdown and say how many', async () => {
    const m = manager();
    m.start({ command: 'sleep 30', cwd: process.cwd() });
    m.start({ command: 'sleep 31', cwd: process.cwd() });
    const done = m.start({ command: 'true', cwd: process.cwd() });
    await ended(m, done.id);
    expect(await m.shutdown(200)).toBe(2);
    expect(m.running()).toEqual([]);
  });

  it('leave nothing behind when Trimates exits without stopping them', async () => {
    const built = join(process.cwd(), 'dist', 'agent', 'background.js');
    if (!existsSync(built)) return;
    const marker = `sleep 4${process.pid % 10}${Date.now() % 1000}`;
    const script = `import { BackgroundShells } from ${JSON.stringify(built)}; const m = new BackgroundShells(process.env); m.start({ command: ${JSON.stringify(marker)}, cwd: '/' }); setTimeout(() => process.exit(0), 300);`;
    await new Promise<void>((resolve) => spawn(process.execPath, ['--input-type=module', '-e', script], { stdio: 'ignore' }).on('close', () => resolve()));
    await new Promise((r) => setTimeout(r, 200));
    expect(alive(marker)).toBe(false);
  });

  it('name jobs after their command', () => {
    expect(labelFor('npm run dev -- --port 3000')).toBe('npm run dev');
    expect(labelFor('pytest -x tests/')).toBe('pytest tests/');
    expect(labelFor('PORT=1 node server.js')).toBe('node server.js');
  });
});
