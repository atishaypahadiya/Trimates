import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

// The exit codes the inspectors use (sysexits.h).
export const EXIT = { usage: 64, internal: 70 } as const;

const tty = (stream: NodeJS.WriteStream) => stream.isTTY && !process.env.NO_COLOR;

// The one look of an error everywhere: a red ✗ with what happened, then a dim line with what to try.
export function errorLines(what: string, tryThis: string, stream: NodeJS.WriteStream = process.stderr): string {
  const red = tty(stream) ? ['\x1b[38;2;248;81;73m', '\x1b[39m'] : ['', ''];
  const dim = tty(stream) ? ['\x1b[2m', '\x1b[22m'] : ['', ''];
  return `${red[0]}✗${red[1]} ${what}\n  ${dim[0]}${tryThis}${dim[1]}\n`;
}

export const dimLine = (text: string, stream: NodeJS.WriteStream = process.stdout) => (tty(stream) ? `\x1b[2m${text}\x1b[22m\n` : `${text}\n`);

// A JWT is three base64url parts; ChatGPT's access and identity tokens are JWTs.
const KEY_SHAPES = /sk-(ant-|proj-)?[A-Za-z0-9_-]{20,}|xai-[A-Za-z0-9]{20,}|AIza[0-9A-Za-z_-]{30,}|eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}|(Bearer\s+)[A-Za-z0-9._~+/=-]{16,}/g;
export const KEY_VARS = ['OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'XAI_API_KEY', 'GEMINI_API_KEY'];

// Secrets this process holds that have no known shape, such as a ChatGPT refresh token.
const kept = new Set<string>();
export function keepSecret(secret: string | undefined) {
  if (secret && secret.length >= 8) kept.add(secret);
}

// An error can carry a request with its key in it; nothing key-shaped reaches the screen, a log or a saved conversation.
export function scrub(text: string, env: NodeJS.ProcessEnv = process.env): string {
  let out = text;
  for (const secret of kept) out = out.split(secret).join('[key]');
  out = out.replace(KEY_SHAPES, (_m, _p, bearer: string | undefined) => `${bearer ?? ''}[key]`);
  for (const name of KEY_VARS) {
    const value = env[name];
    if (value && value.length >= 8) out = out.split(value).join('[key]');
  }
  return out;
}

// The stack goes to a file, never the screen. Returns the path with the home folder as ~.
export function writeLog(home: string, error: unknown, now = new Date()): string {
  const dir = join(home, 'logs');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = join(dir, `${now.toISOString().replace(/[:.]/g, '-')}-${process.pid}.log`);
  const detail = error instanceof Error ? (error.stack ?? `${error.name}: ${error.message}`) : String(error);
  writeFileSync(file, scrub(`${now.toISOString()} node ${process.version} ${process.platform}\n${detail}\n`), { mode: 0o600 });
  chmodSync(file, 0o600);
  const h = homedir();
  return file.startsWith(`${h}/`) ? `~${file.slice(h.length)}` : file;
}

export const errorMessage = (error: unknown) => scrub(error instanceof Error ? error.message : String(error)).split('\n')[0]!.slice(0, 200);
