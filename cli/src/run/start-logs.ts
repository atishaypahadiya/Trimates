import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';

// What an app printed in the VM when it did not start, whole, on this Mac: the VM is gone after the run, and one line
// of it is often not the one that says why. The secrets Trimates knows of are hidden before it comes here.
const FOLDER = 'start-logs';
const KEEP = 20;
export type FailedStart = { start: string; why?: string; log?: string };

// The file it is kept in, or undefined when nothing was printed or it could not be written.
export function keepStartLog(trimatesHome: string, app: string, tries: FailedStart[], now = new Date()): string | undefined {
  if (!tries.some((t) => t.log?.trim())) return undefined;
  const dir = join(trimatesHome, FOLDER);
  const name = (basename(app) || 'app').replace(/[^A-Za-z0-9._-]+/g, '-').slice(0, 60);
  const file = join(dir, `${now.toISOString().replace(/[:.]/g, '-')}-${name}.txt`);
  const text = tries.map((t, i) => [`Try ${i + 1}: ${t.start}`, ...(t.why ? [`What stopped it: ${t.why}`] : []), '', t.log?.trim() || '(it printed nothing)', ''].join('\n')).join('\n');
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    writeFileSync(file, text, { mode: 0o600, flag: 'wx' });
    for (const old of readdirSync(dir).filter((f) => f.endsWith('.txt')).sort().slice(0, -KEEP)) rmSync(join(dir, old), { force: true });
    return file;
  } catch {
    return undefined;
  }
}
