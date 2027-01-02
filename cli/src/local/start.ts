import { type ChildProcess, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { accessSync, constants, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { delimiter, isAbsolute, join, relative, sep } from 'node:path';

// The folder Trimates runs in is code under inspection: a llama-server inside it, or one found
// through a relative PATH entry such as ".", could be anything.
export function findLlamaServer(env: NodeJS.ProcessEnv = process.env, project = process.cwd()): string | undefined {
  let root = project;
  try {
    root = realpathSync.native(project);
  } catch {}
  // A folder named "..tools" inside the project is still inside it.
  const within = (path: string) => {
    const rel = relative(root, path);
    return !(rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel));
  };
  for (const dir of (env.PATH ?? '').split(delimiter)) {
    if (!isAbsolute(dir)) continue;
    try {
      // Neither the PATH entry nor the file a link there leads to may be in the project.
      if (within(realpathSync.native(dir))) continue;
      const path = realpathSync.native(join(dir, 'llama-server'));
      accessSync(path, constants.X_OK);
      if (within(path)) continue;
      return path;
    } catch {}
  }
  return undefined;
}

export function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

export class StartError extends Error {
  constructor(
    message: string,
    readonly log: string[],
  ) {
    super(message);
  }
  // llama-server ends with generic shutdown lines; the cause is in its first error lines.
  get reason(): string[] {
    const plain = this.log.map((line) => line.replace(/^\d+\.\d+\.\d+\.\d+ [A-Z] /, ''));
    const errors = [...new Set(plain.filter((_, i) => / E |error|failed/i.test(this.log[i]!)))];
    return errors.length ? errors.slice(0, 3) : plain.slice(-4);
  }
  get outOfMemory(): boolean {
    return this.log.some((line) => /out of memory|failed to allocate|insufficient memory|not enough memory|cannot allocate/i.test(line));
  }
}

export type Starting = { url: string; apiKey: string; ready: Promise<void>; stop: () => void };

// Another process could take the port between freePort() and llama-server binding it, and answer
// /health. Only the server Trimates started knows the key, and it reports the file it was given.
export async function isOurServer(url: string, apiKey: string, file: string): Promise<boolean> {
  try {
    const res = await fetch(`${url}/props`, { headers: { authorization: `Bearer ${apiKey}` }, signal: AbortSignal.timeout(1000), redirect: 'error' });
    if (!res.ok) return false;
    const props = (await res.json()) as { model_path?: unknown };
    return props.model_path === file;
  } catch {
    return false;
  }
}

// Left to itself llama-server takes the longest context the model knows, and a 2 GB model fills a Mac of 24 GB.
// The instructions, a run's answer and some turns fit in this, the least that windowNote advises too.
export const CONTEXT = 16_384;
// One conversation, so one slot, and no earlier ones kept in memory. Given as the environment, since an older
// llama-server stops at a flag it does not know; what the person has set themselves goes first.
const ROOM = { LLAMA_ARG_CTX_SIZE: String(CONTEXT), LLAMA_ARG_N_PARALLEL: '1', LLAMA_ARG_CACHE_RAM: '0' };

const LOG_LINES = 60;
const children = new Set<ChildProcess>();
// A server Trimates started lives only as long as Trimates.
process.once('exit', () => {
  for (const child of children) child.kill();
});

// name: what the server calls the model. Without it llama-server uses the file path, and Ollama's
// files are named by their hash.
export async function startLlamaServer(binary: string, file: string, name: string): Promise<Starting> {
  const port = await freePort();
  const url = `http://127.0.0.1:${port}`;
  // The key goes in a file only this user can read, never on the command line, where ps shows it.
  const apiKey = randomBytes(24).toString('base64url');
  const keyDir = mkdtempSync(join(tmpdir(), 'trimates-'));
  const keyFile = join(keyDir, 'key');
  writeFileSync(keyFile, `${apiKey}\n`, { mode: 0o600 });
  const forgetKey = () => rmSync(keyDir, { recursive: true, force: true });
  // Arguments as a list, never through a shell: the file name comes from the disk.
  const child = spawn(binary, ['-m', file, '--host', '127.0.0.1', '--port', String(port), '--alias', name, '--api-key-file', keyFile], { env: { ...ROOM, ...process.env }, stdio: ['ignore', 'pipe', 'pipe'] });
  children.add(child);
  const log: string[] = [];
  const keep = (chunk: Buffer) => {
    log.push(...chunk.toString().split('\n').filter((l) => l.trim()));
    log.splice(0, Math.max(0, log.length - LOG_LINES));
  };
  child.stdout?.on('data', keep);
  child.stderr?.on('data', keep);
  let stopped = false;

  const ready = new Promise<void>((resolve, reject) => {
    let timer: NodeJS.Timeout | undefined;
    const exited = new Promise<never>((_, fail) => {
      child.once('exit', (code, signal) => {
        children.delete(child);
        forgetKey();
        fail(new StartError(stopped ? 'stopped' : `llama-server stopped${code !== null ? ` with exit code ${code}` : ` on ${signal}`}`, log));
      });
      child.once('error', (error) => fail(new StartError(error.message, log)));
    });
    exited.catch((error: unknown) => {
      clearTimeout(timer);
      reject(error);
    });
    // /health answers 503 while the model loads and 200 once it can serve.
    const poll = async () => {
      try {
        const res = await fetch(`${url}/health`, { signal: AbortSignal.timeout(1000) });
        if (res.ok && child.exitCode === null && (await isOurServer(url, apiKey, file))) {
          forgetKey();
          return resolve();
        }
      } catch {}
      if (child.exitCode === null && !stopped) timer = setTimeout(poll, 250);
    };
    timer = setTimeout(poll, 100);
  });

  return {
    url,
    apiKey,
    ready,
    stop: () => {
      stopped = true;
      child.kill();
    },
  };
}
