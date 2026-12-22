import { createHash, randomBytes } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { onPath } from '../agents/detect.js';
import { ERLANG } from './erlang.js';
import { detectInspectors } from './index.js';
import { ITTEN } from './itten.js';
import { KERCKHOFFS } from './kerckhoffs.js';
import { inspect } from './runner.js';

// The real Kerckhoffs, Itten and Erlang, on throwaway projects, only when asked for: TRIMATES_REAL_INSPECTORS=1.
// Each is found on PATH, or at TRIMATES_KERCKHOFFS (its bin/kerckhoffs.js), TRIMATES_ITTEN (its
// inspector/inspect.js) or TRIMATES_ERLANG (its bin/erlang.js), linked from a folder of the test's own.
// npm run test:real sets all of that up from a fresh clone, with the ones in packages/.
const REAL = process.env.TRIMATES_REAL_INSPECTORS === '1';
// Made on first use: with every test skipped, as without TRIMATES_REAL_INSPECTORS, afterAll never runs.
let made: string | undefined;
const scratch = () => (made ??= realpathSync(mkdtempSync(join(tmpdir(), 'trimates-real-inspect-'))));
afterAll(() => {
  if (made) rmSync(made, { recursive: true, force: true });
});

function program(name = 'kerckhoffs', given = process.env.TRIMATES_KERCKHOFFS, script = false): string | undefined {
  if (!given) return onPath(name, process.env, { readable: script });
  const bin = join(scratch(), `bin-${name}`);
  mkdirSync(bin, { recursive: true });
  if (!existsSync(join(bin, name))) symlinkSync(given, join(bin, name));
  return join(bin, name);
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

    const project = join(scratch(), 'shop');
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

describe.skipIf(!REAL)('the real Itten', () => {
  it('checks a throwaway page on this computer, finds what sticks out, and changes no file: not the project, the page, its own checkout or its lock folder', async () => {
    const path = program('itten', process.env.TRIMATES_ITTEN, true);
    expect(path, 'itten is not on PATH; set TRIMATES_ITTEN to its inspector/inspect.js').toBeTruthy();
    const env = { ...process.env, PATH: `${dirname(path!)}:${process.env.PATH}` };
    const found = (await detectInspectors(env)).find((f) => f.id === 'itten');
    expect(found).toMatchObject({ status: 'found' });

    const project = join(scratch(), 'landing');
    const site = join(project, 'dist');
    mkdirSync(site, { recursive: true });
    writeFileSync(join(project, 'package.json'), JSON.stringify({ name: 'landing', private: true }));
    writeFileSync(
      join(site, 'index.html'),
      '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Landing</title>' +
        '<style>body{font-family:sans-serif;margin:16px}.hero{width:520px;padding:8px}</style></head>' +
        '<body><h1>Ship faster</h1><div class="hero">A box wider than a phone</div><p>Short copy.</p></body></html>',
    );
    const server = createServer((req, res) => {
      if (req.url === '/' || req.url === '/index.html') {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        res.end(readFileSync(join(site, 'index.html')));
      } else {
        res.writeHead(404);
        res.end();
      }
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as { port: number }).port;

    // In its own checkout it writes dist/timings.json unless told not to; the rest of dist/ is its test runs,
    // some made unreadable on purpose, so the folder is compared by its names.
    const checkout = dirname(dirname(realpathSync(path!)));
    const own = () => ({ names: existsSync(join(checkout, 'dist')) ? readdirSync(join(checkout, 'dist')).sort() : [], timings: existsSync(join(checkout, 'dist', 'timings.json')) ? createHash('sha256').update(readFileSync(join(checkout, 'dist', 'timings.json'))).digest('hex') : 'none' });
    const ownBefore = own();
    const locks = join(homedir(), '.local', 'state', 'itten', 'locks');
    const locksBefore = existsSync(locks) ? readdirSync(locks).sort() : [];
    const before = snapshot(project);
    try {
      const r = await inspect({ adapter: ITTEN, path: path!, target: project, url: `http://127.0.0.1:${port}/`, env, home: homedir(), trimatesHome: join(homedir(), '.trimates'), timeoutMs: 110_000 }).done;
      expect(r.error).toBeUndefined();
      expect(r.status).toBe('findings');
      expect(r.findings.some((f) => f.rule === 'overflow' && f.file.includes('div'))).toBe(true);
    } finally {
      server.close();
    }
    expect(snapshot(project)).toEqual(before);
    expect(own()).toEqual(ownBefore);
    expect(existsSync(locks) ? readdirSync(locks).sort() : []).toEqual(locksBefore);
  }, 120_000);
});

describe.skipIf(!REAL)('the real Erlang', () => {
  const erlang = () => {
    const path = program('erlang', process.env.TRIMATES_ERLANG);
    expect(path, 'erlang is not on PATH; set TRIMATES_ERLANG to its bin/erlang.js').toBeTruthy();
    return { path: path!, env: { ...process.env, PATH: `${dirname(path!)}:${process.env.PATH}` }, checkout: dirname(dirname(realpathSync(path!))) };
  };
  // Where it writes a report when not given --out; Trimates always gives it one.
  const reportsIn = (checkout: string) => (existsSync(join(checkout, 'dist', 'reports')) ? readdirSync(join(checkout, 'dist', 'reports')).sort() : []);

  it('reads a throwaway service with only a .env.example, finds the call with no deadline in a complete report, and changes no file there or in its own checkout', async () => {
    const { path, env, checkout } = erlang();
    expect((await detectInspectors(env)).find((f) => f.id === 'erlang')).toMatchObject({ status: 'found' });
    const project = join(scratch(), 'service');
    mkdirSync(join(project, 'src'), { recursive: true });
    writeFileSync(join(project, 'package.json'), JSON.stringify({ name: 'service', private: true, type: 'module' }));
    writeFileSync(join(project, 'src', 'payments.js'), 'export async function charge(amount) {\n  const res = await fetch("https://payments.example.com/charge", { method: "POST", body: JSON.stringify({ amount }) });\n  return res.json();\n}\n');
    writeFileSync(join(project, '.env.example'), 'DATABASE_URL=postgres://localhost:5432/service\n');
    const before = snapshot(project);
    const reportsBefore = reportsIn(checkout);

    const r = await inspect({ adapter: ERLANG, path, target: project, env, home: homedir(), trimatesHome: join(homedir(), '.trimates') }).done;
    expect(r.error).toBeUndefined();
    expect(r.status).toBe('findings');
    expect(r.findings.some((f) => f.rule === 'no-timeout' && f.file === 'src/payments.js' && f.line === 2)).toBe(true);
    // It read the example file, so nothing was left unread.
    expect(r.partial).toBeUndefined();

    expect(snapshot(project)).toEqual(before);
    expect(reportsIn(checkout)).toEqual(reportsBefore);
  }, 60_000);

  it('names the key and the file of a direct database connection in a .env.example holding secrets, and none of their values', async () => {
    const { path, env, checkout } = erlang();
    // Erlang's own fixture for a serverless app with pools, whose findings quote the host of the URL they read.
    const project = join(scratch(), 'serverless');
    cpSync(join(checkout, 'fixtures', 'L13-pool-sizing', 'serverless', 'planted'), project, { recursive: true });
    // Made up here, so no secret-shaped text sits in the source.
    const ref = Array.from(randomBytes(20), (b) => String.fromCharCode(97 + (b % 26))).join('');
    const password = `Pw-${randomBytes(9).toString('base64url')}`;
    const pooled = `postgresql://postgres.${ref}:${password}@aws-0-eu-west-1.pooler.supabase.com:6543/postgres`;
    const direct = `postgresql://postgres:${password}@db.${ref}.supabase.co:5432/postgres`;
    const stripe = `sk_live_${randomBytes(18).toString('base64url').replace(/[-_]/g, 'a')}`;
    writeFileSync(
      join(project, '.env.example'),
      [`POSTGRES_URL="${pooled}"`, `POSTGRES_URL_NON_POOLING="${direct}"`, `REPORTING_DATABASE_URL="${direct}"`, `DATABASE_URL="${pooled}?connection_limit=1"`, `SESSIONS_URL="${pooled}"`, `DIRECT_URL="${direct}"`, `# STRIPE_SECRET_KEY=${stripe}`, ''].join('\n'),
    );
    const values = [pooled, direct, password, `db.${ref}.supabase.co`, `postgres.${ref}`, stripe];
    const lines: string[] = [];

    const r = await inspect({ adapter: ERLANG, path, target: project, env, home: homedir(), trimatesHome: join(homedir(), '.trimates'), onLine: (l) => lines.push(l) }).done;
    expect(r.error).toBeUndefined();
    expect(r.partial).toBeUndefined();
    const direct1 = r.findings.find((f) => f.rule === 'pool-sizing' && f.message.includes('POSTGRES_URL_NON_POOLING'));
    expect(direct1?.message).toContain("POSTGRES_URL_NON_POOLING is Supabase's direct connection ([hidden], port 5432), in .env.example");
    for (const value of values) expect(JSON.stringify(r) + lines.join('\n')).not.toContain(value);
  }, 60_000);
});
