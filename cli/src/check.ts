import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { trimatesHome } from './config/store.js';
import { detectInspectors, INSPECTORS, notReady } from './inspectors/index.js';
import { besideInspect, ITTEN_HELD } from './inspectors/itten.js';
import { inspect, reportText } from './inspectors/runner.js';
import type { Judge } from './run/held.js';
import { DESIGN_NOT_LOCKED, LOCK_FILE, readLock, type ReadLock } from './run/lock.js';
import { partResult } from './run/proof.js';
import { readGit } from './tools/shell.js';
import { onlyTold } from './run/unread.js';
import { capital, type Inspector, tradeNamed } from './ui/theme.js';

// It runs in people's CI, where a busy machine can take long to start a program, and nobody waits at a screen.
const ANSWERS_MS = 20_000;
type Asked = { folder: string; env: NodeJS.ProcessEnv; home: string; trimatesHome: string; bundled?: string };
export type LocksChecked = { lines: string[]; exit: 0 | 1 | 2 };

export const check = (): Promise<LocksChecked> => checkLocks({ folder: realpathSync(process.cwd()), env: process.env, home: homedir(), trimatesHome: trimatesHome() });

// The locks of a folder read against its code as it stands: 0 when every one holds, 1 when one is broken, else 2 when of
// one nothing could tell. The app is not started, and no model and no network is asked.
export async function checkLocks(o: Asked): Promise<LocksChecked> {
  const file = join(o.folder, LOCK_FILE);
  if (!lstatSync(file, { throwIfNoEntry: false })) return { lines: [`There is no ${LOCK_FILE} in this folder, so nothing was checked.`], exit: 2 };
  const got = lstatSync(file).isFile() ? await readLock(readFileSync(file, 'utf8')) : { wrong: 'it is not a plain file' };
  if ('wrong' in got) return { lines: [`${LOCK_FILE} is wrong: ${got.wrong}. No lock was checked.`], exit: 2 };
  const { read, tries } = got.lock;
  const found = read.length ? await detectInspectors(o.env, ANSWERS_MS, o.bundled) : [];
  const parts = await Promise.all(
    INSPECTORS.map(async (adapter) => {
      const label = capital(tradeNamed(adapter.id as Inspector));
      const mine = read.filter((l) => l.by === adapter.id);
      if (!mine.length) return { lines: [`${label}: no locks.`], broken: 0, unsure: 0 };
      const at = found.find((f) => f.id === adapter.id);
      let judge: Judge | undefined;
      const design = adapter.id === 'itten' ? designReader(o.folder, at?.status === 'found' ? at.path : undefined, mine) : undefined;
      const part = at?.status === 'found' && !design?.lost ? partResult(adapter.id as ReadLock['by'], await inspect({ adapter, path: at.path!, ...design?.asks, target: o.folder, env: o.env, home: o.home, trimatesHome: o.trimatesHome, onReport: (j) => void (judge = j) }).done) : undefined;
      const lost = part ? part.couldntTest : at?.status === 'found' && design?.lost ? design.lost : notReady(adapter, at);
      const told = new Set<string>();
      const broken: string[] = [];
      const unsure: string[] = [];
      for (const l of mine) {
        const held = judge?.(l);
        const file = reportText(l.file, o.env);
        const see = held?.state === 'unsure' && held.at ? `, see ${held.at.file === l.file ? '' : `${reportText(held.at.file, o.env)}, `}line ${held.at.line}` : '';
        const known = part?.partial !== undefined && onlyTold(part.notRead, l.unread ?? []);
        const short = part?.partial && !known ? `Trimates read only part of the code: ${part.partial}` : undefined;
        const why = away(o.folder, l) ?? lost ?? short ?? (held?.state === 'holds' ? undefined : held?.state === 'unsure' ? `${held.why}${see}` : 'the check gave no report');
        // Seen in a part of the code, it is there, whatever else was left unread.
        if (held?.state === 'broken') broken.push(`  ${l.check} is back in ${file}${held.line ? `, line ${held.line}` : ''}`);
        else if (why) unsure.push(`  ${l.check} in ${file}: ${why}`);
        else if (known) for (const u of part.notRead ?? []) told.add(u.why);
      }
      const n = (count: number, one: string, more: string) => (count ? [`${count} ${count === 1 ? one : more}`] : []);
      const holds = mine.length - broken.length - unsure.length;
      const said = [...n(holds, 'lock holds', 'locks hold'), ...n(broken.length, 'lock is broken', 'locks are broken'), ...(unsure.length ? [`Trimates could not tell of ${unsure.length}`] : [])].join(', ');
      return { lines: [`${label}: ${said}.`, ...broken, ...unsure, ...[...told].map((w) => `  not read, as when the lock was written: ${w}`)], broken: broken.length, unsure: unsure.length };
    }),
  );
  return {
    lines: [...parts.flatMap((p) => p.lines), ...(tries.length ? [`Not tried, since that takes a running copy of the app: ${tries.map((t) => t.plan.id).join(', ')}.`] : []), ...(read.some((l) => l.by === 'itten') ? [DESIGN_NOT_LOCKED] : [])],
    exit: parts.some((p) => p.broken) ? 1 : parts.some((p) => p.unsure) ? 2 : 0,
  };
}

// Itten's reader of the code, with the files it may read: the fence starts no git that could say what is ignored.
function designReader(folder: string, path: string | undefined, locks: ReadLock[]) {
  const script = path && besideInspect(path, 'held.js');
  if (!script) return { lost: 'Trimates cannot read the code for it: that part is missing from this copy' };
  const listed = readGit(['-c', 'core.quotePath=false', 'ls-files', '-z', '--cached', '--others', '--exclude-standard'], folder);
  if (listed === undefined) return { lost: 'git could not list the files of this folder' };
  const files = [...new Set(listed.split('\0'))].filter((f) => f && lstatSync(join(folder, f), { throwIfNoEntry: false })?.isFile());
  return { asks: { adapter: ITTEN_HELD, path: script, files, locks: locks.map(({ check, file }) => ({ check, file })) } };
}

// Why the tool did not come to the file, though it may have read all it was to read.
function away(folder: string, l: ReadLock): string | undefined {
  const at = join(folder, l.file);
  const st = lstatSync(at, { throwIfNoEntry: false });
  if (!st) return 'it is gone or has another name';
  if (!st.isFile() || realpathSync(at) !== join(realpathSync(folder), l.file)) return 'it is not a plain file';
  const config = `${l.by}.config.json`;
  let exclude: unknown;
  try {
    exclude = (JSON.parse(readFileSync(join(folder, config), 'utf8').replace(/^\uFEFF/, '')) as { exclude?: unknown } | null)?.exclude;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'ENOENT' ? undefined : `${config} could not be read, and it may leave it out`;
  }
  const out = (Array.isArray(exclude) ? exclude : []).some((e) => {
    const p = typeof e === 'string' ? e.replace(/^(?:\.\/)+/, '').replace(/\/+$/, '') : '';
    return p !== '' && (l.file === p || l.file.startsWith(`${p}/`));
  });
  return out ? `${config} leaves it out` : undefined;
}
