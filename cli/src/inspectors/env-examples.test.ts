import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { exampleValues, hiding, isEnvExample, unchanged } from './env-examples.js';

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
  const read = (text: string) => {
    const dir = temp();
    writeFileSync(join(dir, '.env.example'), text);
    const r = exampleValues(dir);
    if (!('values' in r)) throw new Error('unsafe');
    return r.values;
  };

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
    if (!('values' in r)) throw new Error('unsafe');
    expect(r.files.map((f) => f.name)).toEqual(['.env.example', '.env.local.sample']);
    expect(r.values[0]).toBe('postgresql://postgres.qwertyuiopasdfghjklz:Xk9-pT2v@db.qwertyuiopasdfghjklz.supabase.co:5432/postgres?sslmode=require&apikey=abcdef0123456789');
    for (const v of ['db.qwertyuiopasdfghjklz.supabase.co', '8f2c1e9a7b6d5c4e3f2a1b0c9d8e7f6a', 'postgres.qwertyuiopasdfghjklz', 'correcthorsebattery', 'abcdef0123456789', 'production', 'Xk9-pT2v']) expect(r.values).toContain(v);
    // What a report may name, and what cannot be told from ordinary text, is left: the keys, the file names,
    // plain words, a port.
    for (const v of ['DATABASE_URL', 'SESSION_SECRET', '.env.local', 'password', 'postgres', 'require', '3000', 'never-read-by-this-reader', 'not-at-the-top-level']) expect(r.values).not.toContain(v);
    expect([...r.values].sort((a, b) => b.length - a.length)).toEqual(r.values);
  });

  it('take in what another grammar or a careless inspector would read: a commented-out line, KEY: value, an inline comment, a value over several lines, a key with a dot', () => {
    const values = read(
      [
        '# OLD_STRIPE_KEY=rk_live_0123456789abcdefABCDEF',
        'API_TOKEN: tok_9f8e7d6c5b4a39281706',
        'WEBHOOK_SECRET=whsec_aaaaBBBB1111 # rotate monthly',
        'PRIVATE_KEY="-----BEGIN PRIVATE KEY-----',
        'MIIEvQIBADANBgkqhkiG9w0BAQEFAASC',
        '-----END PRIVATE KEY-----"',
        'app.secret.salt=s4lt-s4lt-s4lt',
        '# the old one was Zm9vYmFyYmF6cXV4',
      ].join('\n'),
    );
    for (const v of ['rk_live_0123456789abcdefABCDEF', 'tok_9f8e7d6c5b4a39281706', 'whsec_aaaaBBBB1111', 'MIIEvQIBADANBgkqhkiG9w0BAQEFAASC', 's4lt-s4lt-s4lt', 'Zm9vYmFyYmF6cXV4']) expect(values).toContain(v);
    for (const key of ['OLD_STRIPE_KEY', 'API_TOKEN', 'WEBHOOK_SECRET', 'PRIVATE_KEY', 'app.secret.salt']) expect(values).not.toContain(key);
    expect(hiding(values)('WEBHOOK_SECRET=whsec_aaaaBBBB1111 and MIIEvQIBADANBgkqhkiG9w0BAQEFAASC')).toBe('WEBHOOK_SECRET=[hidden] and [hidden]');
  });

  it('are hidden even when shaped like a key name: only the names the file assigns are left', () => {
    const values = read(['AWS_ACCESS_KEY_ID=AKIAQWERTYUIOPASDFGHJ', 'S3_URL=https://ADMINUSER01:Pw12@bucket.example.co/?Signature=ABCDEF0123456789XY', '# also AKIAZXCVBNMLKJHGFDSA', 'ALIAS=AWS_ACCESS_KEY_ID'].join('\n'));
    for (const v of ['AKIAQWERTYUIOPASDFGHJ', 'ADMINUSER01', 'ABCDEF0123456789XY', 'AKIAZXCVBNMLKJHGFDSA']) expect(values).toContain(v);
    for (const key of ['AWS_ACCESS_KEY_ID', 'S3_URL', 'ALIAS']) expect(values).not.toContain(key);
    expect(hiding(values)('AWS_ACCESS_KEY_ID is AKIAQWERTYUIOPASDFGHJ')).toBe('AWS_ACCESS_KEY_ID is [hidden]');
  });

  it('are hidden wherever they appear, the whole value before its parts', () => {
    const hide = hiding(['postgresql://app:Xk9-pT2v@db.example.co:5432/shop', 'db.example.co', 'Xk9-pT2v']);
    expect(hide('DATABASE_URL is postgresql://app:Xk9-pT2v@db.example.co:5432/shop, in .env.example')).toBe('DATABASE_URL is [hidden], in .env.example');
    expect(hide('direct connection (db.example.co, port 5432) with Xk9-pT2v')).toBe('direct connection ([hidden], port 5432) with [hidden]');
    expect(hiding([])('unchanged')).toBe('unchanged');
  });

  it('cannot be all known when a file is a link, too big, not a file or unreadable, and then the run does without them', () => {
    const linked = temp();
    writeFileSync(join(linked, 'shared.txt'), 'TOKEN=linked-value-0123456789\n');
    symlinkSync(join(linked, 'shared.txt'), join(linked, '.env.example'));
    expect(exampleValues(linked)).toEqual({ unsafe: '.env.example is a link' });
    const big = temp();
    writeFileSync(join(big, '.env.example'), `A=${'x'.repeat(300 * 1024)}\n`);
    expect(exampleValues(big)).toEqual({ unsafe: '.env.example is larger than 256 KB' });
    const folder = temp();
    mkdirSync(join(folder, '.env.sample'));
    expect(exampleValues(folder)).toEqual({ unsafe: '.env.sample is not a file' });
    const unreadable = temp();
    writeFileSync(join(unreadable, '.env.template'), 'A=b\n');
    chmodSync(join(unreadable, '.env.template'), 0o000);
    expect(exampleValues(unreadable)).toEqual({ unsafe: '.env.template could not be read (EACCES)' });
    expect(exampleValues(join(temp(), 'absent'))).toEqual({ values: [], files: [] });
  });

  it('are pinned: a file changed, added or taken away after they were read is told apart', () => {
    const dir = temp();
    writeFileSync(join(dir, '.env.example'), 'A=first-value-0001\n');
    const r = exampleValues(dir);
    if (!('files' in r)) throw new Error('unsafe');
    expect(unchanged(dir, r.files)).toBe(true);
    writeFileSync(join(dir, '.env.example'), 'A=first-value-0002\n');
    expect(unchanged(dir, r.files)).toBe(false);
    writeFileSync(join(dir, '.env.example'), 'A=first-value-0001\n');
    writeFileSync(join(dir, '.env.sample'), 'B=added\n');
    expect(unchanged(dir, r.files)).toBe(false);
    rmSync(join(dir, '.env.sample'));
    rmSync(join(dir, '.env.example'));
    expect(unchanged(dir, r.files)).toBe(false);
  });
});
