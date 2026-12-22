import { spawn } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { agentEnv } from '../agents/env.js';

// What Itten needs before it can measure a page: the browsers Playwright installs for chromium, as Itten's own
// setup installs them (npx playwright install chromium), from the Playwright that copy of Itten runs with.
export type Chromium = { status: 'ready' } | { status: 'missing'; cli: string; folders: string[] } | { status: 'unknown'; why: string };

// The size the install takes on disk for Playwright 1.65.1, measured, for the question that asks for it.
export const CHROMIUM_SIZE = 'about 590 MB';
const CHECK_TIMEOUT_MS = 30_000;
export const INSTALL_TIMEOUT_MS = 20 * 60_000;

// Playwright's command line, resolved from Itten's script as Itten resolves playwright itself.
export function playwrightCli(ittenScript: string): string | undefined {
  try {
    const cli = join(dirname(createRequire(realpathSync.native(ittenScript)).resolve('playwright')), 'cli.js');
    return existsSync(cli) ? cli : undefined;
  } catch {
    return undefined;
  }
}

type Ran = { code: number | null; out: string; error?: string };
function run(args: string[], env: NodeJS.ProcessEnv, timeoutMs: number, signal?: AbortSignal): Promise<Ran> {
  return new Promise((resolve) => {
    let out = '';
    const child = spawn(process.execPath, args, { env: agentEnv(env), stdio: ['ignore', 'pipe', 'pipe'], detached: true });
    const kill = () => {
      try {
        process.kill(-child.pid!, 'SIGKILL');
      } catch {}
    };
    const timer = setTimeout(kill, timeoutMs);
    signal?.addEventListener('abort', kill, { once: true });
    const take = (d: Buffer) => {
      out = (out + d.toString('utf8')).slice(-20_000);
    };
    child.stdout.on('data', take);
    child.stderr.on('data', take);
    child.on('error', (e) => resolve({ code: null, out, error: e.message }));
    child.on('close', (code) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', kill);
      resolve({ code, out });
    });
  });
}

// Whether every browser Playwright would install for chromium is there and finished: Playwright writes
// INSTALLATION_COMPLETE in each folder last, so a download cut short does not count. It asks Playwright where
// they go (install --dry-run downloads nothing), in the environment Itten runs in, so PLAYWRIGHT_BROWSERS_PATH
// counts as it does for Itten.
export async function chromiumFor(ittenScript: string, env: NodeJS.ProcessEnv): Promise<Chromium> {
  const cli = playwrightCli(ittenScript);
  if (!cli) return { status: 'unknown', why: 'Playwright could not be found beside Itten' };
  const r = await run([cli, 'install', '--dry-run', 'chromium'], env, CHECK_TIMEOUT_MS);
  const folders = [...r.out.matchAll(/^\s*Install location:\s+(\S.*)$/gm)].map((m) => m[1]!.trim());
  if (r.code !== 0 || !folders.length) return { status: 'unknown', why: 'Playwright did not say where its browsers go' };
  const missing = folders.filter((f) => !existsSync(join(f, 'INSTALLATION_COMPLETE')));
  return missing.length ? { status: 'missing', cli, folders: missing } : { status: 'ready' };
}

export async function installChromium(cli: string, env: NodeJS.ProcessEnv, signal?: AbortSignal): Promise<{ installed: true } | { error: string }> {
  const r = await run([cli, 'install', 'chromium'], env, INSTALL_TIMEOUT_MS, signal);
  if (r.code === 0) return { installed: true };
  const last = r.error ?? r.out.trim().split('\n').filter(Boolean).at(-1) ?? 'it gave no reason';
  return { error: signal?.aborted ? 'it was stopped' : r.code === null ? `it did not finish (${last.slice(0, 200)})` : last.slice(0, 300) };
}
