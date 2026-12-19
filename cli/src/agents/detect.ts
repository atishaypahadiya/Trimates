import { spawn } from 'node:child_process';
import { accessSync, constants, statSync } from 'node:fs';
import { join } from 'node:path';
import { AGENT_IDS, AGENTS, type AgentId } from './agents.js';
import { agentEnv } from './env.js';

// The most one program's --version may take: a hung one must not hold up anything.
export const DETECT_TIMEOUT_MS = 2000;

export type Detected = Probe & { id: AgentId };

// The first executable file of that name on PATH, as a shell would find it.
export function onPath(binary: string, env: NodeJS.ProcessEnv): string | undefined {
  for (const dir of (env.PATH ?? '').split(':')) {
    if (!dir) continue;
    const candidate = join(dir, binary);
    try {
      if (statSync(candidate).isFile()) {
        accessSync(candidate, constants.X_OK);
        return candidate;
      }
    } catch {}
  }
  return undefined;
}

// "2.1.352 (Claude Code)", "codex-cli 0.9.1", "1.5.25": the first thing shaped like a version.
export function parseVersion(text: string): string | undefined {
  const first = text.split('\n').find((l) => l.trim())?.trim();
  if (!first) return undefined;
  return /\bv?(\d+\.\d+(?:\.\d+)?(?:[-+][0-9A-Za-z.-]+)?)/.exec(first)?.[1] ?? (first.length <= 24 ? first : undefined);
}

function version(path: string, env: NodeJS.ProcessEnv, timeoutMs: number): Promise<{ version?: string } | 'hung'> {
  return new Promise((resolve) => {
    let out = '';
    let settled = false;
    const child = spawn(path, ['--version'], { stdio: ['ignore', 'pipe', 'pipe'], detached: true, env: agentEnv(env) });
    // Its own group, so a hung one goes with anything it started.
    const kill = () => {
      try {
        process.kill(-child.pid!, 'SIGKILL');
      } catch {}
    };
    const done = (result: { version?: string } | 'hung') => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      kill();
      resolve(result);
    };
    const timer = setTimeout(() => done('hung'), timeoutMs);
    const take = (chunk: Buffer) => {
      if (out.length < 4096) out += chunk.toString('utf8');
    };
    child.stdout.on('data', take);
    child.stderr.on('data', take);
    child.on('error', () => done({}));
    child.on('close', () => {
      const v = parseVersion(out);
      done(v ? { version: v } : {});
    });
  });
}

// found: on PATH and answered --version. hung: on PATH, but gave no answer in time. missing: not on PATH.
export type Probe = { status: 'found'; path: string; version?: string } | { status: 'hung'; path: string } | { status: 'missing' };

// One program: where it is on PATH and what --version says, within the time limit.
export async function probe(binary: string, env: NodeJS.ProcessEnv, timeoutMs = DETECT_TIMEOUT_MS): Promise<Probe> {
  const path = onPath(binary, env);
  if (!path) return { status: 'missing' };
  const answer = await version(path, env, timeoutMs);
  return answer === 'hung' ? { status: 'hung', path } : { status: 'found', path, ...answer };
}

// Every agent at once, each within the time limit; nothing here reads an agent's own files.
export async function detectAgents(env: NodeJS.ProcessEnv, timeoutMs = DETECT_TIMEOUT_MS): Promise<Detected[]> {
  return Promise.all(AGENT_IDS.map(async (id): Promise<Detected> => ({ id, ...(await probe(AGENTS[id].binary, env, timeoutMs)) })));
}
