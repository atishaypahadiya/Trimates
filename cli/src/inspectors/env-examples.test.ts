import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { envFileValues, exampleValues, hiding, hidingShapes, isEnvExample, locatedValues, unchanged } from './env-examples.js';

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
  const read = (text: string | string[]) => {
    const dir = temp();
    writeFileSync(join(dir, '.env.example'), Array.isArray(text) ? text.join('\n') : text);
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
    // The line whole first, then the value whole, then its parts.
    expect(r.values.slice(0, 2)).toEqual(['DATABASE_URL="postgresql://postgres.qwertyuiopasdfghjklz:Xk9-pT2v@db.qwertyuiopasdfghjklz.supabase.co:5432/postgres?sslmode=require&apikey=abcdef0123456789"', 'postgresql://postgres.qwertyuiopasdfghjklz:Xk9-pT2v@db.qwertyuiopasdfghjklz.supabase.co:5432/postgres?sslmode=require&apikey=abcdef0123456789']);
    for (const v of ['db.qwertyuiopasdfghjklz.supabase.co', '8f2c1e9a7b6d5c4e3f2a1b0c9d8e7f6a', 'postgres.qwertyuiopasdfghjklz', 'correcthorsebattery', 'abcdef0123456789', 'Xk9-pT2v']) expect(r.values).toContain(v);
    // What a report may name, and what cannot be told from ordinary text, is left: the keys, the file names,
    // plain words, a port, a setting that only says which kind of place it is.
    for (const v of ['DATABASE_URL', 'SESSION_SECRET', '.env.local', 'password', 'postgres', 'require', '3000', 'production', 'NODE_ENV=production', 'never-read-by-this-reader', 'not-at-the-top-level']) expect(r.values).not.toContain(v);
    expect([...r.values].sort((a, b) => b.length - a.length)).toEqual(r.values);
  });

  it('take in what another grammar or a careless inspector would read: a commented-out line, KEY: value, an inline comment, a value over several lines, a key with a dot', () => {
    // Made up here, so no key-shaped text sits in the source.
    const [stripe, token, webhook, body, salt, old] = ['rk_live_', 'tok_', 'whsec_', '', 's4lt-', ''].map((prefix) => `${prefix}${randomBytes(12).toString('base64url').replace(/[-_]/g, 'a')}9`);
    const values = read(
      [`# OLD_STRIPE_KEY=${stripe}`, `API_TOKEN: ${token}`, `WEBHOOK_SECRET=${webhook} # rotate monthly`, 'PRIVATE_KEY="-----BEGIN-----', body, '-----END-----"', `app.secret.salt=${salt}`, `# the old one was ${old}`].join('\n'),
    );
    for (const v of [stripe, token, webhook, body, salt, old]) expect(values).toContain(v);
    for (const key of ['API_TOKEN', 'WEBHOOK_SECRET', 'PRIVATE_KEY']) expect(values).not.toContain(key);
    // A name on a commented-out line is no key the file assigns, and one after a value left open, as the
    // private key's is, may be inside it: both are hidden.
    expect(values).toContain('OLD_STRIPE_KEY');
    expect(values).toContain('app.secret.salt');
    expect(hiding(values)(`WEBHOOK_SECRET=${webhook} and ${body}`)).toBe('WEBHOOK_SECRET=[hidden] and [hidden]');
  });

  it('are hidden even when shaped like a key name: only the names the file assigns on lines of their own are left', () => {
    // Made up here, so no key-shaped text sits in the source.
    const id = () => `AKIA${Array.from(randomBytes(16), (b) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'[b % 32]).join('')}`;
    const [assigned, inComment, asKey] = [id(), id(), id()];
    const sig = randomBytes(9).toString('hex').toUpperCase();
    const values = read(
      [
        `AWS_ACCESS_KEY_ID=${assigned}`,
        `S3_URL=https://ADMINUSER01:Pw12@bucket.example.co/?Signature=${sig}`,
        `# also ${inComment}`,
        // A name taken from a comment, a value spanning lines, or a value that is a name, is no key.
        `# ${asKey}=old`,
        'CERT="-----BEGIN-----',
        'INNER_NAME_0123=x',
        '-----END-----"',
        `ALIAS=${asKey}`,
        'ALIAS_TO_KEY=AWS_ACCESS_KEY_ID',
      ].join('\n'),
    );
    for (const v of [assigned, 'ADMINUSER01', sig, inComment, asKey, 'INNER_NAME_0123', 'AWS_ACCESS_KEY_ID']) expect(values).toContain(v);
    for (const key of ['S3_URL', 'ALIAS', 'CERT']) expect(values).not.toContain(key);
    expect(values).toContain('ALIAS_TO_KEY');
    expect(hiding(values)(`S3_URL signed with ${sig}`)).toBe('S3_URL signed with [hidden]');
  });

  it('do not stop at a quoted value with a comment after it: the lines after it are read in full and still name their keys', () => {
    const values = read(['TOKEN="short-one" # not a value that goes on', 'DB_URL=postgres://app:pw12@db.example.co/x', 'PHRASE=open sesame please', 'DATABASE_URL=x']);
    for (const v of ['pw12', 'db.example.co', 'open sesame please', 'short-one', 'PHRASE=open sesame please']) expect(values).toContain(v);
    expect(values).not.toContain('DATABASE_URL');
  });

  it('name no key after a quoted value that does not plainly end on its line, an escaped quote included, so a guess about where it ends can only hide more', () => {
    for (const opening of ['CERT="first line', 'CERT="ends in an escaped quote \\"', "CERT='closed later' and \"not\" here"]) {
      const values = read([opening, 'MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSj=', 'last line"', 'AFTER_THE_CERT=pw-after-cert']);
      for (const v of ['MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSj', 'last line"', 'pw-after-cert', 'AFTER_THE_CERT']) expect(values, opening).toContain(v);
    }
    // Every line is hidden whole as well.
    expect(read(['A=1', 'SECRET_PHRASE=two words'])).toContain('SECRET_PHRASE=two words');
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

describe('a path of the repository, written in an env file', () => {
  // apps/web/.env.example names apps/resolver in a comment, as Grosher's does.
  function grosher() {
    const dir = temp();
    for (const f of ['apps/resolver/package.json', 'apps/resolver/bin/start.mjs', 'apps/web/package.json']) {
      mkdirSync(join(dir, f, '..'), { recursive: true });
      writeFileSync(join(dir, f), '{}\n');
    }
    writeFileSync(join(dir, '.env.example'), ['# The resolver lives in apps/resolver; the site reads apps/web/package.json', 'RESOLVER_BIN=apps/resolver/bin', 'apps/resolver', 'TOKEN=apps/resolvers-but-not-a-folder'].join('\n'));
    execFileSync('git', ['init', '-q'], { cwd: dir });
    execFileSync('git', ['add', 'apps'], { cwd: dir });
    return dir;
  }

  it('is not hidden when it is a file or folder the repository tracks, in a file at the top or below', () => {
    const dir = grosher();
    const r = exampleValues(dir);
    if (!('values' in r)) throw new Error('unsafe');
    for (const hide of [hiding(r.values), hiding(envFileValues(dir))]) {
      expect(hide('apps/resolver/package.json:18')).toBe('apps/resolver/package.json:18');
      expect(hide('apps/web/package.json:3')).toBe('apps/web/package.json:3');
    }
  });

  it('is hidden when a key is given it, and any other text stays hidden, though it looks like a path', () => {
    const dir = grosher();
    const r = exampleValues(dir);
    if (!('values' in r)) throw new Error('unsafe');
    for (const hide of [hiding(r.values), hiding(envFileValues(dir))]) {
      expect(hide('RESOLVER_BIN is apps/resolver/bin')).toBe('RESOLVER_BIN is [hidden]');
      expect(hide('apps/resolver/bin/start.mjs')).toBe('[hidden]/start.mjs');
      expect(hide('apps/resolvers-but-not-a-folder')).toBe('[hidden]');
      expect(hide('apps/resol')).toBe('apps/resol');
      expect(hide('see apps/web/missing.ts')).toBe('see apps/web/missing.ts');
    }
  });

  it("is read without running a program the repository's own git config names", () => {
    const dir = grosher();
    const mark = join(dir, 'MARK');
    writeFileSync(join(dir, '.git', 'hook.sh'), `#!/bin/sh\ntouch '${mark}'\n`);
    chmodSync(join(dir, '.git', 'hook.sh'), 0o755);
    execFileSync('git', ['config', 'core.fsmonitor', join(dir, '.git', 'hook.sh')], { cwd: dir });
    const r = exampleValues(dir);
    if (!('values' in r)) throw new Error('unsafe');
    expect(hiding(r.values)('apps/resolver/package.json')).toBe('apps/resolver/package.json');
    envFileValues(dir);
    expect(existsSync(mark)).toBe(false);
  });

  it('is hidden in a folder that is no repository, as any other text is', () => {
    const dir = temp();
    writeFileSync(join(dir, '.env.example'), '# The resolver lives in apps/resolver\n');
    const r = exampleValues(dir);
    if (!('values' in r)) throw new Error('unsafe');
    expect(hiding(r.values)('apps/resolver/package.json')).toBe('[hidden]/package.json');
  });
});

describe('the values an inspector that reads credentials may say back', () => {
  const secret = () => `${randomBytes(12).toString('base64url').replace(/[-_]/g, 'Q')}9`;

  it('are every value of every env file in the folder and below, not under node_modules or .git, and never through a link', () => {
    const dir = temp();
    const outside = temp();
    const [top, local, nested, vercel, deps, git, linked, composed, direnv] = Array.from({ length: 9 }, secret);
    mkdirSync(join(dir, 'apps', 'web', '.vercel'), { recursive: true });
    mkdirSync(join(dir, 'node_modules', 'pkg'), { recursive: true });
    mkdirSync(join(dir, '.git'), { recursive: true });
    writeFileSync(join(dir, '.env'), `STRIPE_SECRET_KEY=${top}\n`);
    writeFileSync(join(dir, '.env.local'), `export DB_PASSWORD="${local}"\n`);
    writeFileSync(join(dir, 'apps', 'web', '.env.production'), `API_TOKEN: ${nested}\n`);
    writeFileSync(join(dir, 'apps', 'web', '.vercel', '.env.development.local'), `VERCEL_TOKEN=${vercel}\n`);
    writeFileSync(join(dir, 'node_modules', 'pkg', '.env'), `X=${deps}\n`);
    writeFileSync(join(dir, '.git', '.env'), `X=${git}\n`);
    // What a compose file's env_file often names, and direnv's.
    writeFileSync(join(dir, 'apps', 'web', 'app.env'), `MAIL_KEY=${composed}\n`);
    writeFileSync(join(dir, '.envrc'), `export GH_TOKEN=${direnv}\n`);
    writeFileSync(join(outside, '.env'), `X=${linked}\n`);
    symlinkSync(join(outside, '.env'), join(dir, 'apps', '.env'));
    symlinkSync(outside, join(dir, 'linked-folder'));
    const values = envFileValues(dir);
    for (const v of [top, local, nested, vercel, composed, direnv]) expect(values).toContain(v);
    for (const v of [deps, git, linked]) expect(values).not.toContain(v);
    for (const key of ['STRIPE_SECRET_KEY', 'DB_PASSWORD', 'API_TOKEN', 'VERCEL_TOKEN']) expect(values).not.toContain(key);
  });

  it('include the value at each place a finding gives: the exact span, or every value on the line when there is no span to trust', () => {
    const dir = temp();
    const [inCode, onLine, wrongSpan] = [`sk_live_${secret()}`, secret(), secret()];
    mkdirSync(join(dir, 'src'));
    const code = `const client = new StripeClient('${inCode}');`;
    writeFileSync(join(dir, 'src', 'pay.ts'), `import StripeClient from 'stripe';\n${code}\n`);
    writeFileSync(join(dir, 'docker-compose.yml'), `services:\n  db:\n    environment:\n      POSTGRES_PASSWORD: ${onLine}\n      OTHER: ${wrongSpan}\n`);
    const values = locatedValues(dir, [
      { file: 'src/pay.ts', line: 2, column: code.indexOf(inCode) + 1, length: inCode.length, prefix: 'sk_live_' },
      { file: 'docker-compose.yml', line: 4 },
      // A span that does not open with its prefix is not trusted: the line is read whole instead.
      { file: 'docker-compose.yml', line: 5, column: 1, length: 8, prefix: 'sk_live_' },
    ]);
    expect(values).toContain(inCode);
    expect(values).toContain(onLine);
    expect(values).toContain(wrongSpan);
    // The span alone: the code around it stays readable, though read whole the line would hide it.
    expect(values).not.toContain('StripeClient');
    expect(values).not.toContain('POSTGRES_PASSWORD');
  });

  it('are read only from a plain file inside the folder: never through a link, above it or at an absolute path', () => {
    const dir = temp();
    const outside = temp();
    const away = secret();
    writeFileSync(join(outside, 'keys.txt'), `TOKEN=${away}\n`);
    mkdirSync(join(dir, 'sub'));
    symlinkSync(join(outside, 'keys.txt'), join(dir, 'keys.txt'));
    symlinkSync(outside, join(dir, 'sub', 'out'));
    const values = locatedValues(join(dir, 'sub'), [
      { file: '../keys.txt', line: 1 },
      { file: join(outside, 'keys.txt'), line: 1 },
      { file: 'out/keys.txt', line: 1 },
    ]);
    expect(values).toEqual([]);
    expect(locatedValues(dir, [{ file: 'keys.txt', line: 1 }, { file: 'missing.txt', line: 1 }, { file: 'sub', line: 1 }])).toEqual([]);
  });
});

describe('a value Trimates did not read, from an inspector that reads credentials', () => {
  const run = (n: number, alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789') => Array.from(randomBytes(n), (b) => alphabet[b % alphabet.length]).join('');

  it("is hidden by its issuer's documented shape, and the words around it are not", () => {
    // Made up here, so no key-shaped text sits in the source.
    const keys = [`sk_live_${run(24)}`, `rk_test_${run(24)}`, `whsec_${run(32)}`, `AKIA${run(16, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567')}`, `ghp_${run(36)}`, `github_pat_${run(40)}`, `xoxb-${run(12, '0123456789')}-${run(24)}`, `glpat-${run(20)}`, `SG.${run(22)}.${run(43)}`, `sb_secret_${run(32)}`, `sbp_${run(40, '0123456789abcdef')}`, `re_${run(24)}`];
    for (const key of keys) expect(hidingShapes(`found ${key} in src/pay.ts`), key).toBe('found [hidden] in src/pay.ts');
    expect(hidingShapes('STRIPE_SECRET_KEY and AWS_ACCESS_KEY_ID stay; so does re_run and sk_live_.')).toBe('STRIPE_SECRET_KEY and AWS_ACCESS_KEY_ID stay; so does re_run and sk_live_.');
  });

  it("is hidden as a URL's password, whole, though it holds an @ or a / of its own", () => {
    const pw = run(12);
    expect(hidingShapes(`postgres://app:${pw}@db.example.co:5432/app`)).toBe('postgres://app:[hidden]@db.example.co:5432/app');
    expect(hidingShapes(`connect redis://:${pw}@cache:6379 now`)).toBe('connect redis://:[hidden]@cache:6379 now');
    for (const odd of [`${pw}@x`, `${pw}/x@y`, `a@b/${pw}`]) {
      const out = hidingShapes(`postgres://app:${odd}@db.example.co/app`);
      expect(out, odd).toBe('postgres://app:[hidden]@db.example.co/app');
    }
    expect(hidingShapes('https://example.co/a@b and mailto:x@y.co')).toBe('https://example.co/a@b and mailto:x@y.co');
  });
});
