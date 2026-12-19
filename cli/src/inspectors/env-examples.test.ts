import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { exampleValues, hiding, isEnvExample } from './env-examples.js';

const dirs: string[] = [];
const temp = () => {
  const d = realpathSync(mkdtempSync(join(tmpdir(), 'trimates-examples-')));
  dirs.push(d);
  return d;
};
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

describe('an example env file', () => {
  it('is a .env name ending in .example, .sample or .template, whatever comes between, in any case', () => {
    for (const name of ['.env.example', '.env.prod.example', '.env.local.example', '.env.sample', '.env.template', '.env.staging.template', '.ENV.EXAMPLE', '.env.Example']) expect(isEnvExample(name), name).toBe(true);
  });

  it('is never .env itself or any other env file, nor a name that only looks like one', () => {
    for (const name of ['.env', '.env.local', '.env.production', '.env.development', '.env.dist', '.env.example.bak', '.env.example.local', '.envexample', '.env-example', 'env.example', 'x.env.example', '.env.example/', '.env.examples']) expect(isEnvExample(name), name).toBe(false);
  });
});

describe('the values Trimates hides', () => {
  it('are every value at the top of the folder, whole, and the private parts of a URL, longest first', () => {
    const dir = temp();
    writeFileSync(
      join(dir, '.env.example'),
      [
        '# Copy to .env.local and fill in the password.',
        'DATABASE_URL="postgresql://postgres.qwertyuiopasdfghjklz:Xk9-pT2v@db.qwertyuiopasdfghjklz.supabase.co:5432/postgres?sslmode=require&apikey=abcdef0123456789"',
        "export SESSION_SECRET='8f2c1e9a7b6d5c4e3f2a1b0c9d8e7f6a'",
        'PORT=3000',
        'NODE_ENV=production',
      ].join('\n'),
    );
    writeFileSync(join(dir, '.env.local.sample'), 'SMTP_PASSWORD=correcthorsebattery\n');
    writeFileSync(join(dir, '.env'), 'REAL=never-read-by-this-reader\n');
    mkdirSync(join(dir, 'api'));
    writeFileSync(join(dir, 'api', '.env.example'), 'NESTED=not-at-the-top-level\n');
    const r = exampleValues(dir);
    expect(r).toEqual({
      values: [
        'postgresql://postgres.qwertyuiopasdfghjklz:Xk9-pT2v@db.qwertyuiopasdfghjklz.supabase.co:5432/postgres?sslmode=require&apikey=abcdef0123456789',
        'db.qwertyuiopasdfghjklz.supabase.co',
        '8f2c1e9a7b6d5c4e3f2a1b0c9d8e7f6a',
        'postgres.qwertyuiopasdfghjklz',
        'correcthorsebattery',
        'abcdef0123456789',
        'production',
        'Xk9-pT2v',
      ],
    });
    // A port, a plain word in a URL (postgres, require) and anything shorter than 8 are left: they cannot be
    // told from ordinary text.
    expect('values' in r && r.values).not.toContain('3000');
    expect('values' in r && r.values).not.toContain('require');
  });

  it('are hidden wherever they appear, the whole value before its parts', () => {
    const hide = hiding(['postgresql://app:Xk9-pT2v@db.example.co:5432/shop', 'db.example.co', 'Xk9-pT2v']);
    expect(hide('DATABASE_URL is postgresql://app:Xk9-pT2v@db.example.co:5432/shop, in .env.example')).toBe('DATABASE_URL is [hidden], in .env.example');
    expect(hide('direct connection (db.example.co, port 5432) with Xk9-pT2v')).toBe('direct connection ([hidden], port 5432) with [hidden]');
    expect(hiding([])('unchanged')).toBe('unchanged');
  });

  it('come through a link, as the inspector would read it', () => {
    const dir = temp();
    writeFileSync(join(dir, 'shared.txt'), 'TOKEN=linked-value-0123456789\n');
    symlinkSync(join(dir, 'shared.txt'), join(dir, '.env.example'));
    expect(exampleValues(dir)).toEqual({ values: ['linked-value-0123456789'] });
  });

  it('cannot be all known when a file is too big, not a file or unreadable, and then the run does without them', () => {
    const big = temp();
    writeFileSync(join(big, '.env.example'), `A=${'x'.repeat(300 * 1024)}\n`);
    expect(exampleValues(big)).toEqual({ unsafe: '.env.example is larger than 256 KB' });
    const folder = temp();
    mkdirSync(join(folder, '.env.sample'));
    expect(exampleValues(folder)).toEqual({ unsafe: '.env.sample is not a file' });
    const dangling = temp();
    symlinkSync(join(dangling, 'gone'), join(dangling, '.env.template'));
    expect(exampleValues(dangling)).toEqual({ unsafe: '.env.template could not be read (ENOENT)' });
    expect(exampleValues(join(temp(), 'absent'))).toEqual({ values: [] });
  });
});
