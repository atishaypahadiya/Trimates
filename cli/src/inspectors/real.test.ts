import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { onPath } from '../agents/detect.js';
import { detectInspectors } from './index.js';
import { KERCKHOFFS } from './kerckhoffs.js';
import { inspect } from './runner.js';

// The real Kerckhoffs, on a throwaway project, only when asked for: TRIMATES_REAL_INSPECTORS=1. It is found on
// PATH, or at TRIMATES_KERCKHOFFS (its bin/kerckhoffs.js), which is linked from a folder of the test's own.
const REAL = process.env.TRIMATES_REAL_INSPECTORS === '1';
const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'trimates-real-inspect-')));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

function program(): string | undefined {
  const given = process.env.TRIMATES_KERCKHOFFS;
  if (!given) return onPath('kerckhoffs', process.env);
  const bin = join(scratch, 'bin');
  mkdirSync(bin, { recursive: true });
  if (!existsSync(join(bin, 'kerckhoffs'))) symlinkSync(given, join(bin, 'kerckhoffs'));
  return join(bin, 'kerckhoffs');
}

// Every file under dir with the hash of its bytes, its mode and when it last changed.
function snapshot(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else {
        const st = statSync(p);
        out[relative(dir, p)] = `${createHash('sha256').update(readFileSync(p)).digest('hex')} ${st.mode} ${st.mtimeMs}`;
      }
    }
  };
  walk(dir);
  return out;
}

describe.skipIf(!REAL)('the real Kerckhoffs', () => {
  it('scans a throwaway project, finds the committed key, and changes no file there or in its own checkout', async () => {
    const path = program();
    expect(path, 'kerckhoffs is not on PATH; set TRIMATES_KERCKHOFFS to its bin/kerckhoffs.js').toBeTruthy();
    const env = { ...process.env, PATH: `${dirname(path!)}:${process.env.PATH}` };
    const [found] = await detectInspectors(env);
    expect(found).toMatchObject({ id: 'kerckhoffs', status: 'found' });

    const project = join(scratch, 'shop');
    mkdirSync(join(project, 'supabase', 'migrations'), { recursive: true });
    // Made up here, so no key-shaped text sits in the source.
    const key = `sk_test_${randomBytes(18).toString('base64url').replace(/[-_]/g, 'a')}`;
    writeFileSync(join(project, '.env'), `STRIPE_SECRET_KEY=${key}\n`);
    writeFileSync(join(project, 'package.json'), JSON.stringify({ name: 'shop', dependencies: { '@supabase/supabase-js': '^2.0.0' } }));
    writeFileSync(join(project, 'supabase', 'migrations', '001_payouts.sql'), 'create table public.payouts (id bigint primary key, amount int);\n');
    const before = snapshot(project);
    // Where it writes a report when not given --out; Trimates always gives it one.
    const reports = join(dirname(dirname(realpathSync(path!))), 'dist', 'reports');
    const reportsBefore = existsSync(reports) ? readdirSync(reports).sort() : [];

    const r = await inspect({ adapter: KERCKHOFFS, path: path!, target: project, env, home: homedir(), trimatesHome: join(homedir(), '.trimates') }).done;
    expect(r.error).toBeUndefined();
    expect(r.status).toBe('findings');
    expect(r.findings.some((f) => f.rule === 'secret-in-repo' && f.file === '.env' && f.line === 1)).toBe(true);
    expect(JSON.stringify(r)).not.toContain(key);

    expect(snapshot(project)).toEqual(before);
    expect(existsSync(reports) ? readdirSync(reports).sort() : []).toEqual(reportsBefore);
  }, 60_000);
});
