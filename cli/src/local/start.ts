import { type ChildProcess, spawn } from 'node:child_process';
import { accessSync, constants } from 'node:fs';
import { createServer } from 'node:net';
import { delimiter, join } from 'node:path';

export function findLlamaServer(env: NodeJS.ProcessEnv = process.env): string | undefined {
  for (const dir of (env.PATH ?? '').split(delimiter).filter(Boolean)) {
    const path = join(dir, 'llama-server');
    try {
      accessSync(path, constants.X_OK);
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

export type Starting = { url: string; ready: Promise<void>; stop: () => void };

const LOG_LINES = 60;
const children = new Set<ChildProcess>();
// A server Trimates started lives only as long as Trimates.
process.once('exit', () => {
  for (const child of children) child.kill();
});

export async function startLlamaServer(binary: string, file: string): Promise<Starting> {
  const port = await freePort();
  const url = `http://127.0.0.1:${port}`;
  // Arguments as a list, never through a shell: the file name comes from the disk.
  const child = spawn(binary, ['-m', file, '--host', '127.0.0.1', '--port', String(port)], { stdio: ['ignore', 'pipe', 'pipe'] });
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
        if (res.ok) return resolve();
      } catch {}
      if (child.exitCode === null && !stopped) timer = setTimeout(poll, 250);
    };
    timer = setTimeout(poll, 100);
  });

  return {
    url,
    ready,
    stop: () => {
      stopped = true;
      child.kill();
    },
  };
}
