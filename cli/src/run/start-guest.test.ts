import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createECDH, createPrivateKey, createPublicKey } from 'node:crypto';
import { describe, expect, it } from 'vitest';
// @ts-expect-error: the guest's own script, plain JavaScript run by node in the VM
import { tries, holding, moreFor, pageOnly, appSockets, askAt, complaints, devVars, madeFor, missingNames, needFrom, placeholder, readMade, sendable, shaped, shapesFrom, staticExport, stoppedSaid, namingMadeUp, verdict, ownPorts } from '../../vmrun/guest/start.mjs';
// @ts-expect-error: the guest's own script, plain JavaScript run by node in the VM
import { errorLine, lastLines, logLines } from '../../vmrun/guest/reasons.mjs';
// @ts-expect-error: the guest's own script, plain JavaScript run by node in the VM
import { plainWords } from '../../vmrun/guest/hide.mjs';

describe('a Next build that made a static export', () => {
  const none = "Started trimates-app.service\nError: Could not find a production build in the '.next-static' directory. Try building your app with 'next build' before starting the production server.";
  const record = (o: object) => () => JSON.stringify({ version: 1, outDirectory: '/srv/app/web/.next-static', success: true, ...o });

  it('is said to have no server, by the words of next start or by the record of an export to a folder of its own', () => {
    expect(staticExport('Error: "next start" does not work with "output: export" configuration. Use "npx serve@latest out" instead.', '/srv/app', () => '')).toContain('a static export');
    expect(staticExport(none, '/srv/app/web', record({}))).toContain('a static export');
  });

  it('is not said of a build that is missing for another reason, nor of a standalone one, which next start serves', () => {
    for (const r of [record({ outDirectory: '/srv/app/web/out' }), record({ success: false }), () => '', () => 'null']) expect(staticExport(none, '/srv/app/web', r)).toBeUndefined();
    expect(staticExport('"next start" does not work with "output: standalone" configuration. Use "node .next/standalone/server.js" instead.', '/srv/app', record({}))).toBeUndefined();
  });
});

describe('when the app in the VM counts as up', () => {
  it('is up on any answer under 500, a 404 included, failing when every answer is a server error, and silent with none', () => {
    expect(verdict([404])).toBe('up');
    expect(verdict([0, 302])).toBe('up');
    expect(verdict([500, 503])).toBe('failing');
    expect(verdict([0, 0])).toBe('silent');
  });

  it('counts only the sockets of the app’s own unit: the databases Trimates starts, and look-alike units, are not the app', () => {
    const ss = [
      'LISTEN 0 244 127.0.0.1:5432 0.0.0.0:* users:(("postgres",pid=40,fd=6))',
      'LISTEN 0 511 127.0.0.1:6379 0.0.0.0:* users:(("redis-server",pid=41,fd=6))',
      'LISTEN 0 511 0.0.0.0:3000 0.0.0.0:* users:(("python3",pid=50,fd=3))',
      'LISTEN 0 511 *:8787 *:* users:(("workerd",pid=60,fd=20))',
      'LISTEN 0 511 127.0.0.1:9229 0.0.0.0:* users:(("node",pid=60,fd=21))',
    ].join('\n');
    const cgroups: Record<string, string> = {
      '40': '0::/system.slice/postgresql@16-main.service\n',
      '41': '0::/system.slice/redis-server.service\n',
      '50': '0::/system.slice/not-trimates-app.service\n',
      '60': '0::/system.slice/trimates-app.service\n',
    };
    expect(appSockets(ss, (pid: string) => cgroups[pid])).toEqual([{ host: '127.0.0.1', port: 8787 }]);
    expect(appSockets(ss, () => undefined)).toEqual([]);
  });

  it('tells a web page’s dev server from the server a start command runs beside it', () => {
    const ss = ['LISTEN 0 511 127.0.0.1:5173 0.0.0.0:* users:(("node",pid=7,fd=3))', 'LISTEN 0 511 127.0.0.1:3001 0.0.0.0:* users:(("node",pid=8,fd=3))', 'LISTEN 0 511 127.0.0.1:4000 0.0.0.0:* users:(("node",pid=9,fd=3))'].join('\n');
    const words: Record<string, string[]> = { 7: ['node', '/srv/app/node_modules/.bin/vite', '--host'], 8: ['node', '/srv/app/node_modules/tsx/dist/cli.mjs', 'api/server.ts'], 9: ['node', '/srv/app/node_modules/vite-node/vite-node.mjs', 'src/main.ts'] };
    const of = (pid: string) => words[pid] ?? [];
    expect([5173, 3001, 4000, 9999].map((p) => pageOnly(ss, p, of))).toEqual([true, false, false, false]);
    // One that answered and was gone when its owner was read is not the app's server either.
    expect([5173, 3001, 9999].map((p) => holding(ss, p).length > 0)).toEqual([true, true, false]);
  });

  it('asks a socket at the address it listens on, and never at Node’s inspector', () => {
    expect(askAt('127.0.0.1:8787')).toEqual({ host: '127.0.0.1', port: 8787 });
    expect(askAt('*:3000')).toEqual({ host: '127.0.0.1', port: 3000 });
    expect(askAt('0.0.0.0:5173')).toEqual({ host: '127.0.0.1', port: 5173 });
    expect(askAt('[::1]:5173')).toEqual({ host: '::1', port: 5173 });
    expect(askAt('[::]:4000')).toEqual({ host: '127.0.0.1', port: 4000 });
    expect(askAt('127.0.0.1:9229')).toBeUndefined();
    expect(askAt('10.0.2.15:3000')).toBeUndefined();
  });
});

describe("what a check of the app's settings refused", () => {
  const ZOD = `ZodError: [
  {
    "code": "invalid_format",
    "format": "starts_with",
    "prefix": "pay_",
    "path": [
      "PAY_KEY"
    ],
    "message": "Invalid string: must start with \\"pay_\\""
  },
  {
    "origin": "string",
    "code": "too_small",
    "minimum": 64,
    "inclusive": true,
    "path": [
      "SESSION_SECRET"
    ],
    "message": "Too small: expected string to have >=64 characters"
  }
]
    at /srv/app/node_modules/zod/v4/core/parse.js:14:19
    at Module._compile (node:internal/modules/cjs/loader:1554:14) {
  name: 'ZodError'
}

Node.js v24.1.0`;
  const INSPECTED = `issues: [
    {
      code: 'too_small',
      minimum: 5,
      type: 'number',
      message: 'Number must be greater than or equal to 5',
      path: [ 'WORKERS' ]
    },
    { code: 'invalid_type', expected: 'string', received: 'undefined', path: [ 'REGION' ], message: 'Required' },
    { validation: { startsWith: 'hook_' }, code: 'invalid_string', message: 'Invalid input: must start with "hook_"', path: [ 'HOOK_SECRET' ] },
    { validation: 'url', code: 'invalid_string', message: 'Invalid url', path: [ 'SITE' ] },
    { code: 'custom', message: 'not good enough', path: [ 'ADMIN_TOKEN' ] }
  ]`;

  it("reads zod's list as JSON and as Node prints it, each setting with its own reason", () => {
    expect(complaints(ZOD)).toEqual([{ name: 'PAY_KEY', prefix: 'pay_' }, { name: 'SESSION_SECRET', min: 64 }]);
    expect(complaints(INSPECTED)).toEqual([{ name: 'WORKERS', shape: 'number:5' }, { name: 'REGION', missing: true }, { name: 'HOOK_SECRET', prefix: 'hook_' }, { name: 'SITE', shape: 'url' }, { name: 'ADMIN_TOKEN', refused: true }]);
  });

  it("reads Prisma's, envalid's, joi's and class-validator's, and nothing in a log without one", () => {
    expect(complaints('error: Environment variable not found: DATABASE_URL.\n  -->  schema.prisma:7')).toEqual([{ name: 'DATABASE_URL', missing: true }]);
    expect(complaints('================================\n Invalid environment variables:\n    MAIL_FROM: Invalid email address\n Missing environment variables:\n    API_KEY: the key (eg. "x")\n    REGION\n================================\n    OTHER: no')).toEqual([{ name: 'MAIL_FROM', refused: true }, { name: 'API_KEY', missing: true }, { name: 'REGION', missing: true }]);
    expect(complaints('Error: Config validation error: "JWT_SECRET" length must be at least 40 characters long')).toEqual([{ name: 'JWT_SECRET', min: 40 }]);
    expect(complaints(' - property SITE has failed the following constraints: isUrl \n - property KEY has failed the following constraints: isString')).toEqual([{ name: 'SITE', shape: 'url' }, { name: 'KEY', missing: true }]);
    expect(complaints('listening on 3000\nGET /path: [\'x\']')).toEqual([]);
  });

  it('says it in one line, three settings of them, never a bracket or a place in the code', () => {
    expect(needFrom(ZOD, [])).toBe('it wants PAY_KEY to start with pay_ and SESSION_SECRET to be 64 characters or more');
    expect(needFrom(INSPECTED, [])).toBe('it wants WORKERS to be a number of 5 or more, REGION to be set, HOOK_SECRET to start with hook_ and 2 more settings');
    expect(needFrom("[server] TypeError: fetch failed\n    at node:internal/deps/undici/undici:13510:13", [])).toMatch(/^a request it sent while starting failed, and the VM is cut off from the internet/);
    // The address, where the log has it.
    // What it was doing is the line before.
    expect(needFrom("[boot] Migrations verified.\n[boot] Downloading official dataset archive...\n[boot] Attempt 1/5 failed: TypeError: fetch failed", [])).toMatch(/runs; the line before says "\[boot\] Downloading official dataset archive\.\.\."$/);
    expect(needFrom("TypeError: fetch failed\n  [cause]: Error: getaddrinfo ENOTFOUND files.example.com", [])).toMatch(/looked up files\.example\.com/);
  });

  it('gives the next try what was asked for, once, and never moves a database the VM runs', () => {
    const env = { PAY_KEY: 'a', SESSION_SECRET: 'b', DATABASE_URL: 'postgresql://app:app@127.0.0.1:5432/app' };
    const seen = { reshaped: new Set(), spared: false };
    const more = moreFor(ZOD, { services: ['postgres'] }, env, seen);
    expect(more.PAY_KEY).toMatch(/^pay_[0-9a-f]{44}$/);
    expect(more.SESSION_SECRET).toMatch(/^[0-9a-f]{64}$/);
    expect(moreFor(ZOD, { services: ['postgres'] }, env, seen)).toEqual({});
    expect(moreFor(INSPECTED, {}, {}, { reshaped: new Set(), spared: false })).toMatchObject({ WORKERS: '5', REGION: 'trimates-made-up-region', SITE: 'http://127.0.0.1:9' });
    expect(moreFor("{ code: 'custom', message: 'no', path: [ 'DATABASE_URL' ] }", { services: ['postgres'] }, env, { reshaped: new Set(), spared: true })).toEqual({});
  });
});

describe('the values made for a run', () => {
  it('makes a secret anew in every run, in the length and with the beginning it needs', () => {
    const recipe = { env: { API_KEY: 'trimates-made-up-0123456789abcdef', APP_NAME: 'trimates-made-up-0123456789abcdef', OWN_KEY: 'theirs' }, shapes: { HOOK: 'text:50:hook_' } };
    const [a, b] = [madeFor(recipe), madeFor(recipe)];
    expect(Object.keys(a).sort()).toEqual(['API_KEY', 'HOOK']);
    expect(a.HOOK).toMatch(/^hook_[0-9a-f]{45}$/);
    expect([a.API_KEY === b.API_KEY, a.HOOK === b.HOOK, a.API_KEY === recipe.env.API_KEY]).toEqual([false, false, false]);
  });

  it('makes the two halves of a pair together, plain or in base64', () => {
    for (const kind of ['rsa', 'ec']) {
      const m = madeFor({ shapes: { PRIV: `${kind}-private`, PUB: `${kind}-public-base64` } });
      const pub = createPublicKey(createPrivateKey(m.PRIV)).export({ type: 'spki', format: 'pem' });
      expect(Buffer.from(m.PUB, 'base64').toString()).toBe(pub);
    }
  });
});

describe('the keys web push takes, and a secret the code may go without', () => {
  it('are the two halves of one key, each in the raw form that library checks', () => {
    const pub = Buffer.from(shaped('vapid-public')!, 'base64url');
    const priv = Buffer.from(shaped('vapid-private')!, 'base64url');
    expect([pub.length, priv.length]).toEqual([65, 32]);
    expect(shaped('vapid-public')).toMatch(/^[A-Za-z0-9_-]+$/);
    const ecdh = createECDH('prime256v1');
    ecdh.setPrivateKey(priv);
    expect(ecdh.getPublicKey()).toEqual(pub);
  });

  it('is given in the form the code decodes only once the app has stopped without it', () => {
    const recipe = { spare: ['MAIL_KEY'], spareShapes: { MAIL_KEY: 'base64:32' } };
    expect(madeFor(recipe)).toEqual({});
    const seen = { reshaped: new Set(), spared: false };
    const more = moreFor('it stopped', recipe, {}, seen);
    expect(Buffer.from(more.MAIL_KEY, 'base64')).toHaveLength(32);
    // Refused all the same, for another reason: the same form again would be no other try.
    expect(moreFor('MAIL_KEY must decode to exactly 32 bytes', recipe, more, seen)).toEqual({});
    expect(Buffer.from(moreFor('MAIL_KEY is required', recipe, {}, seen).MAIL_KEY, 'base64')).toHaveLength(32);
  });
});

const last = (log: string) => lastLines(logLines(log), plainWords);
describe('what the app needed, from its log', () => {
  it('reads the names of missing settings in the shapes common checks print, and nothing that is not a name', () => {
    const log = [
      'Error: Missing required environment variables: STRIPE_SECRET_KEY, "RESEND_API_KEY"',
      'SESSION_SECRET is not set',
      '❌ Invalid environment variables: { NEXTAUTH_SECRET: [ \'Required\' ] }',
      'environment variable DATABASE_URL is missing',
      'missing key: rm -rf /; echo',
      'Error: something $(curl evil) is required',
    ].join('\n');
    expect(missingNames(log).sort()).toEqual(['DATABASE_URL', 'NEXTAUTH_SECRET', 'RESEND_API_KEY', 'SESSION_SECRET', 'STRIPE_SECRET_KEY']);
  });

  it('makes up values from a name alone, and none for a database it is not running or a setting Trimates sets itself', () => {
    expect(placeholder('DATABASE_URL', ['postgres'])).toBe('postgresql://app:app@127.0.0.1:5432/app');
    expect(placeholder('DATABASE_URL', [])).toBeUndefined();
    expect(placeholder('DATABASE_URL', ['mysql'])).toBe('mysql://app:app@127.0.0.1:3306/app');
    expect(['DATABASE_URL', 'MONGODB_URI', 'MONGO_URL', 'DB_URI', 'MONGO_CONNECTION_STRING'].map((n) => placeholder(n, ['mongodb']))).toEqual(Array(5).fill('mongodb://127.0.0.1:27017/app'));
    expect(['MONGO_HOST', 'MONGO_PORT', 'MONGO_PASSWORD'].map((n) => placeholder(n, ['mongodb']))).toEqual(['127.0.0.1', '27017', 'app']);
    expect(placeholder('MONGODB_URI', [])).toBeUndefined();
    expect(['DB_HOST', 'DB_PORT', 'DB_PASSWORD'].map((n) => placeholder(n, ['mysql']))).toEqual(['127.0.0.1', '3306', 'app']);
    expect(placeholder('PORT', [])).toBeUndefined();
    expect(placeholder('API_BASE_URL', [])).toBe('http://127.0.0.1:9');
    expect(placeholder('ALLOWED_ORIGINS', [])).toBe('http://127.0.0.1:9');
    expect(placeholder('STRIPE_SECRET_KEY', [])).toMatch(/^trimates-made-up-stripe-secret-key-[0-9a-f]{32}$/);
    expect(placeholder('APP_NAME', [])).toBe('trimates-made-up-app-name');
  });

  it('says in one line what a person can act on', () => {
    expect(needFrom('Error: connect ECONNREFUSED 127.0.0.1:5432', [])).toMatch(/^it needs Postgres, and nothing in the repository said so/);
    expect(needFrom('Error: connect ECONNREFUSED 127.0.0.1:5432', ['postgres'])).toMatch(/^Postgres refused the connection/);
    expect(needFrom('SyntaxError: Unexpected token here\n    at JSON.parse (<anonymous>)\nwatching for changes', [])).toMatch(/^SyntaxError: Unexpected token/);
    expect(needFrom('MongoServerSelectionError: connect ECONNREFUSED 127.0.0.1:27017', [])).toBe('it needs MongoDB, and nothing in the repository said so: name it in TRIMATES.md under ## Services');
    expect(needFrom('MongoServerSelectionError: connect ECONNREFUSED 127.0.0.1:27017', ['mongodb'])).toBe('MongoDB refused the connection in the VM');
    // An app that says where it connects has not said it cannot.
    expect(needFrom('connecting to mongodb://127.0.0.1:27017/app\nError: PAYMENTS is off', ['mongodb'])).toBe('Error: PAYMENTS is off');
    for (const l of ['Error: connect ECONNREFUSED 127.0.0.1:5672', 'Error: Failed to connect to a RabbitMQ broker within a timeout of 3000ms']) expect(needFrom(l, [])).toBe('it needs RabbitMQ, which Trimates does not run in the VM yet, so it cannot prove this app');
    expect(needFrom('Error: Unable to detect a Project Id in the current environment.', [])).toBe('it needs a Google Cloud project, which the VM has none of');
    expect(needFrom("Error: Cannot find module 'dist/server.js'", [])).toBe('a module could not be found (dist/server.js): the install or build may not have made it');
    expect(needFrom('Error: connect ECONNREFUSED 127.0.0.1:3306', [])).toBe('it needs MySQL, and nothing in the repository said so: name it in TRIMATES.md under ## Services');
    expect(needFrom('Error: connect ECONNREFUSED 127.0.0.1:3306', ['mysql'])).toMatch(/^MySQL refused the connection/);
    // A command the VM does not have is named, and systemd's own line about the unit is never taken for the reason.
    expect(needFrom("/bin/sh: 1: bun: not found\ntrimates-app.service: Main process exited, code=exited, status=127/n/a\ntrimates-app.service: Failed with result 'exit-code'.", [])).toBe(
      'its start command runs bun, which is not installed in the VM: give a start command that runs on Node',
    );
    expect(needFrom("trimates-app.service: Failed with result 'exit-code'.", [])).toBeUndefined();
    const npm = 'npm error Lifecycle script `dev` failed with error:\nnpm error code 1\nnpm error location /srv/app/apps/worker\nnpm error command failed';
    expect(needFrom(`ERROR Could not read file: wrangler.local.toml\n${npm}`, [])).toBe('ERROR Could not read file: wrangler.local.toml');
    expect(needFrom(npm, [])).toBeUndefined();
    expect(needFrom('getaddrinfo ENOTFOUND irc.local.example.me', [], () => '[hidden]')).toBe('it looked up a name not shown here (it is in its settings files, or could be a secret) while starting, and the VM reaches no name but localhost once the app runs: if that is its own address, set its host to localhost');
    expect(needFrom('getaddrinfo ENOTFOUND api.example.com', [])).toBe('it looked up api.example.com while starting, and the VM reaches no name but localhost once the app runs: if that is its own address, set its host to localhost');
    expect(needFrom('Error: getaddrinfo EAI_AGAIN', [])).toMatch(/^it reached for the internet while starting/);
    expect(needFrom('starting\nready', [])).toBeUndefined();
    // ducktors (relay 006): pnpm's own line about the script it ran was said instead of the app's.
    expect(needFrom('Error: STORAGE_PROVIDER must be set\n ELIFECYCLE  Command failed with exit code 1.', [])).toBe('Error: STORAGE_PROVIDER must be set');
    // rsshub (relay 009): wrangler's colours hid its plain ERROR line.
    const wrangler = 'Started trimates-app.service - /usr/bin/bash -c "corepack pnpm exec wrangler dev".\n \u001b[31m✘ \u001b[41;31m[\u001b[41;97mERROR\u001b[41;31m]\u001b[0m \u001b[1mThe entry-point file at "dist/app.mjs" was not found.\u001b[0m\n🪵  Logs were written to "/home/app/.config/.wrangler/logs/w.log"\ntrimates-app.service: Main process exited, code=exited, status=1/FAILURE';
    expect(needFrom(wrangler, [])).toBe('[ERROR] The entry-point file at "dist/app.mjs" was not found.');
  });

  it('fills the secrets left unset once the app has stopped without them, and only once', () => {
    const recipe = { services: [], spare: ['TURBO_TOKEN', 'SET_KEY'] };
    const seen = { reshaped: new Set(), spared: false };
    expect(moreFor('MISSING_NAME is required', recipe, { SET_KEY: 'x' }, seen)).toEqual({ MISSING_NAME: 'trimates-made-up-missing-name' });
    expect(moreFor('it stopped', recipe, { SET_KEY: 'x' }, seen)).toEqual({ TURBO_TOKEN: expect.stringMatching(/^trimates-made-up-turbo-token-[0-9a-f]{32}$/) });
    expect(moreFor('it stopped', recipe, { SET_KEY: 'x' }, seen)).toEqual({});
  });

  // Every Cloudflare Worker run in a VM before 2026-12-25 was judged on wrangler's own port, which answered 403.
  it("never takes a port the system picks at random for the app's, unless it is the one the app was given", () => {
    const at = (port: number) => ({ host: '127.0.0.1', port });
    expect(ownPorts([at(35125), at(43835)], 8787)).toEqual([]);
    expect(ownPorts([at(35125), at(8788), at(8787)], 8787)).toEqual([at(8787), at(8788)]);
    expect(ownPorts([at(40000)], 40000)).toEqual([at(40000)]);
    expect(ownPorts([at(61000)], 3000)).toEqual([at(61000)]);
    // A debugger answers too: Node's and wrangler's.
    expect(ownPorts([at(9229), at(9230), at(8788)], 8787)).toEqual([at(8788)]);
  });

  // Each tool's ports are read from its own published source or a real run: vite 24678 when it runs inside another server.
  describe("another tool's port beside the app's", () => {
    const at = (port: number) => ({ host: '127.0.0.1', port });
    const held = (argv: string[]) => pageOnly('LISTEN 0 511 *:6006 *:* users:(("node",pid=7,fd=3))', 6006, () => argv);

    it('wrangler: its random ports and its debugger, which moves up when 9229 is taken', () => {
      expect(ownPorts([at(9229), at(9231), at(33429), at(42249), at(8787)], 8787)).toEqual([at(8787)]);
    });

    it('next: its debugger, and never its own port', () => {
      expect(ownPorts([at(9229), at(9230), at(3000)], 3000)).toEqual([at(3000)]);
      expect(held(['node', '/srv/app/node_modules/next/dist/bin/next', 'dev'])).toBe(false);
    });

    it('vite: its reload port answers every plain request with 426, which is no answer from an app', () => {
      expect(verdict([426, 426])).toBe('silent');
      expect(verdict([426, 503])).toBe('failing');
      expect(verdict([404, 426])).toBe('up');
    });

    it('storybook: a page of parts, not the server the start command runs beside it', () => {
      expect(held(['node', '/srv/app/node_modules/.bin/storybook', 'dev', '-p', '6006'])).toBe(true);
      expect(held(['node', '/srv/app/node_modules/storybook/dist/bin/index.js', 'dev'])).toBe(true);
      expect(held(['node', '/srv/app/src/storybook-api.js'])).toBe(false);
    });

    it("expo: the phone app's bundler, not the server the start command runs beside it", () => {
      expect(held(['node', '/srv/app/node_modules/.bin/expo', 'start'])).toBe(true);
      expect(held(['node', '/srv/app/node_modules/@expo/cli/build/bin/cli', 'start'])).toBe(true);
      expect(held(['node', '/srv/app/src/expo-push.js'])).toBe(false);
    });
  });

  it("gives a Worker's own error, not what wrangler and esbuild print as they stop after it", () => {
    const log = [
      "\x1b[31m✘ \x1b[41;31m[\x1b[41;97mERROR\x1b[41;31m]\x1b[0m \x1b[1mservice core:user:api: Uncaught TypeError: Incorrect type for map entry 'MAX_BODY_BYTES': the provided value is not of type 'function or ExportedHandler'.\x1b[0m",
      '\x1b[31m✘ \x1b[41;31m[\x1b[41;97mERROR\x1b[41;31m]\x1b[0m \x1b[1mThe Workers runtime failed to start. There was likely a problem with the workerd binary or your configuration.\x1b[0m',
      'fatal error: all goroutines are asleep - deadlock!',
    ].join('\n');
    expect(needFrom(log, [])).toContain("Uncaught TypeError: Incorrect type for map entry 'MAX_BODY_BYTES'");
  });

  it('reads the message in a log line that is JSON, as pino writes one', () => {
    const line = JSON.stringify({ severity: 'ERROR', level: 50, time: 1, hostname: 'vm', err: { type: 'Error', message: "'allowedTokens' options must be a string[]", stack: 'Error: x\n at y' }, msg: 'other' });
    expect(needFrom(line, [], (s: string) => plainWords(s, new Set(['allowedTokens'])))).toBe("Error: 'allowedTokens' options must be a string[]");
    expect(needFrom(JSON.stringify({ level: 30, msg: 'Server listening' }), [])).toBeUndefined();
    expect(last(JSON.stringify({ level: 30, msg: 'closing the server' }))).toBe('closing the server');
    expect(last('{not json')).toBe('{not json');
  });

  it('makes a throwaway value of the form a setting needs, a fresh one each time, and reads that form from the log', () => {
    const pem = shaped('pem')!;
    expect(createPrivateKey(pem).asymmetricKeyType).toBe('ec');
    expect(shaped('pem')).not.toBe(pem);
    expect(createPrivateKey(Buffer.from(shaped('pem-base64')!, 'base64').toString()).asymmetricKeyType).toBe('ec');
    expect(Buffer.from(shaped('base64:32')!, 'base64')).toHaveLength(32);
    expect(shaped('hex:32')).toMatch(/^[0-9a-f]{64}$/);
    expect(shaped('uuid')).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(shaped('hex:999')).toBeUndefined();
    expect(shaped('sk_live')).toBeUndefined();
    // lurker's own words, before its example was read.
    expect(shapesFrom('[lurker] fatal unhandledRejection: Error: LURKER_APNS_KEY must be a value starting with -----BEGIN, or that value base64-encoded')).toEqual([['LURKER_APNS_KEY', 'pem']]);
    expect(shapesFrom('Error: TENANT_ID must be a valid UUID\nWEBHOOK_URL must be a URL')).toEqual([['TENANT_ID', 'uuid'], ['WEBHOOK_URL', 'url']]);
    expect(shapesFrom('the key must be long')).toEqual([]);
    // plainspace's own words, and those of safe-client-gateway.
    expect(shapesFrom('Error: MAIL_ENC_KEY must decode to exactly 32 bytes (got 55)')).toEqual([['MAIL_ENC_KEY', 'base64:32']]);
    expect(shapesFrom('APP_KEY must be 32 bytes, base64 encoded\nDATA_KEY must be a 16-byte hex string\nRAW_KEY must be exactly 32 bytes long\nHEX_KEY must be exactly 64 hex characters')).toEqual([['APP_KEY', 'base64:32'], ['DATA_KEY', 'hex:16'], ['RAW_KEY', 'text:32'], ['HEX_KEY', 'hex:32']]);
    expect(shapesFrom('Configuration is invalid: SES_FROM Invalid email address; SITE: Invalid url; A_ID must be a valid email')).toEqual([['A_ID', 'email'], ['SES_FROM', 'email'], ['SITE', 'url']]);
    expect(shapesFrom('BODY must be at most 900 bytes\nBODY_LIMIT must be less than 32 bytes')).toEqual([]);
    // One of a fixed list, where the app's message names it: zod, joi, envalid.
    expect(shapesFrom("STORAGE_PROVIDER: Invalid enum value. Expected 'local' | 's3', received 'trimates-made-up-x'")).toEqual([['STORAGE_PROVIDER', 'one-of:local']]);
    expect(shapesFrom('ValidationError: "MODE" must be one of [blue, green]')).toEqual([['MODE', 'one-of:blue']]);
    expect(shapesFrom('Invalid value for env var LOG_LEVEL: Value "x" not in choices [debug,info]')).toEqual([['LOG_LEVEL', 'one-of:debug']]);
    expect(shapesFrom("MODE: Invalid enum value. Expected 'a b' | 'c'")).toEqual([]);
    expect(shaped('one-of:local')).toBe('local');
    expect(shaped('one-of:$(id)')).toBeUndefined();
    // From an independent review: made once, before the build, so the build and the app get the same values.
    const dir = mkdtempSync(join(tmpdir(), 'made-'));
    const file = join(dir, '.made');
    execFileSync(process.execPath, [new URL('../../vmrun/guest/start.mjs', import.meta.url).pathname, '--made', join(dir, 'r.json'), file], { input: '' , env: {} , stdio: 'pipe', ...(writeFileSync(join(dir, 'r.json'), JSON.stringify({ shapes: { ENCRYPTION_KEY: 'hex:32', BAD: 'nope' } })), {}) });
    const m = readMade(file)!;
    expect(Object.keys(m)).toEqual(['ENCRYPTION_KEY']);
    expect(m.ENCRYPTION_KEY).toMatch(/^[0-9a-f]{64}$/);
    expect(Object.keys(madeFor({ shapes: { A: 'uuid' } }))).toEqual(['A']);
    writeFileSync(file, JSON.stringify({ 'bad name': 'x' }));
    expect(readMade(file)).toBeUndefined();
    writeFileSync(file, JSON.stringify({ A: '\u0007' }));
    expect(readMade(file)).toBeUndefined();
    rmSync(dir, { recursive: true });
    // From an independent review: a lowercase word is no setting, and colour codes do not hide one.
    expect(shapesFrom('port must be a number')).toEqual([]);
    expect(shapesFrom('\x1b[31mJWT_KEY\x1b[39m must be a valid UUID')).toEqual([['JWT_KEY', 'uuid']]);
    expect(missingNames('\x1b[31mMissing required environment variable: \x1b[1mAPNS_KEY\x1b[22m\x1b[39m')).toEqual(['APNS_KEY']);
    // safe-client-gateway's words: ids and secrets it says to set, never a file, and never a way round a check.
    expect(missingNames('AWS credentials are required for SES email: set AWS_WEB_IDENTITY_TOKEN_FILE, or SES_AWS_ACCESS_KEY_ID and SES_AWS_SECRET_ACCESS_KEY')).toEqual(['SES_AWS_ACCESS_KEY_ID', 'SES_AWS_SECRET_ACCESS_KEY']);
    expect(missingNames('A login is required: set SKIP_AUTH_TOKEN, or ALLOW_ANONYMOUS_KEY')).toEqual([]);
    expect(missingNames('A login is required: set DISABLE_LOGIN to go on')).toEqual([]);
    expect(missingNames('Loaded 3 keys, set OTHER_KEY to use more')).toEqual([]);
  });

  it('sends each need whole, a value across where the screen cuts included, and leaves out whole one too long to send', () => {
    const key = 'sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789';
    const need = `its last line was "${'x'.repeat(225)} ${key}"`;
    expect(sendable([need, 'y'.repeat(2401), 'short'])).toEqual([need, 'something it needs could not be set up, and what the VM read of it is too long to send', 'short']);
  });

  it('reads past the fields of a printed error and the lines of what ran it to the line that says why', () => {
    const why = (log: string) => errorLine(logLines(log));
    expect(why("AbsentTableError: relation \"notes\" does not exist\n    at run (/srv/app/a.js:1:2) {\n  code: '42P01',\n  severity: 'ERROR',\n  detail: undefined\n}\n[ELIFECYCLE] Command failed with exit code 1.")).toBe('AbsentTableError: relation "notes" does not exist');
    expect(why("could not start: Error: Migration 2 failed: no such function\n  at x (/srv/a.js:1:1) {\n  [cause]: error: no such function\n      at y (/srv/b.js:2:2) {\n    severity: 'ERROR'\n  }\n}")).toBe('could not start: Error: Migration 2 failed: no such function');
    expect(why('[ERROR] a token must be set\nerror: script "dev" exited with code 1')).toBe('[ERROR] a token must be set');
    expect(why('web:build: Error: no such file x\nweb:build: ERROR: command finished with error: command (/srv) npm run build exited (1)\nFailed:    web#build')).toBe('web:build: Error: no such file x');
    expect(why('[0] Error: bad port\n[0] npm start exited with code 1')).toBe('[0] Error: bad port');
    expect(why('src/a.cc:3:1: fatal error: missing.h: No such file\nmake: *** [a.o] Error 1\ngyp ERR! build error\ngyp ERR! stack Error: `make` failed with exit code: 2')).toBe('src/a.cc:3:1: fatal error: missing.h: No such file');
    expect(why('Failed to start the gate: Error: no key')).toBe('Failed to start the gate: Error: no key');
    expect(why('12:00 - Found 0 errors. Watching for file changes.')).toBeUndefined();
  });

  it('says of a program that never listened what it printed last, and that it only watches files', () => {
    const said = stoppedSaid({ state: 'not-listening' }, 'Found 0 errors. Watching for file changes.', []);
    expect(said).toBe('it ran for 120 s without listening on any port, and only waits for files to change; the last it printed was "Found 0 errors. Watching for file changes."');
    expect(stoppedSaid({ state: 'exited' }, 'loading\n', [])).toBe('it stopped before it listened on any port; the last it printed was "loading", and Trimates does not know more');
    expect(stoppedSaid({ state: 'exited' }, '', [])).toBe('it stopped before it listened on any port and printed nothing, so Trimates does not know why');
  });

  it('names a value Trimates made up as its own, not as something hidden', () => {
    const made = 'trimates-made-up-abcdef012345';
    expect(namingMadeUp({ PLAN_FILE: made }, (l: string) => l)(`Error: ENOENT: no such file, open '${made}'`)).toBe("Error: ENOENT: no such file, open 'the value Trimates made up for PLAN_FILE'");
  });

  it("quotes the app's own last lines when its log says nothing plain, and never systemd's or the package manager's", () => {
    expect(last('Started trimates-app.service - x.\nloading config\nlistening soon "maybe"\n ELIFECYCLE  Command failed with exit code 1.\ntrimates-app.service: Failed with result \'exit-code\'.')).toBe('loading config / listening soon "maybe"');
    expect(last('Started trimates-app.service - x.\ntrimates-app.service: Main process exited')).toBeUndefined();
    // Whole, so the Mac can hide a value in it before anything cuts it.
    expect(last(`${'a'.repeat(300)}\n`)).toHaveLength(300);
    expect(needFrom('npm error code 1\nnpm error path /srv/app\nnpm error command failed', [])).toBeUndefined();
  });

  it('keeps nothing unprintable from the app’s log in what it says', () => {
    expect(needFrom('fatal: \u001b[31mboom\u001b[0m\u0007 failed', [])).not.toMatch(/[\u0000-\u001f]/);
  });
});

describe('how often the app is started', () => {
  const UNIT = 'Started trimates-app.service - /usr/bin/bash -c "npm start".';
  // An app that stops at the first setting it finds wrong, its journal kept from one start to the next as systemd keeps it.
  async function app(stopsAt: (env: Record<string, string>, n: number) => string | undefined, o: { recipe?: object; ms?: number } = {}) {
    let at = 0;
    let journal = '';
    const starts: Record<string, string>[] = [];
    const added: Record<string, string> = {};
    const out = await tries(o.recipe ?? {}, added, async (env: Record<string, string>) => {
      starts.push({ ...env });
      at += o.ms ?? 2000;
      const said = stopsAt(env, starts.length);
      journal += `${UNIT}\n${said ?? 'listening'}\n`;
      return said === undefined ? { state: 'up' } : { state: 'exited' };
    }, () => journal, () => at);
    return { ...out, starts, added };
  }
  const inTurn = (names: string[]) => (env: Record<string, string>) => {
    const n = names.find((x) => !(x in env));
    return n && `Error: ${n} is required`;
  };
  const NAMES = ['ONE', 'TWO', 'THREE', 'FOUR', 'FIVE', 'SIX', 'SEVEN', 'EIGHT', 'NINE', 'TEN', 'ELEVEN', 'TWELVE'].map((n) => `${n}_ID`);

  it('goes on past three while each try stops at a setting no try before it named', async () => {
    const r = await app(inTurn(NAMES.slice(0, 6)));
    expect([r.result.state, r.attempts, Object.keys(r.added)]).toEqual(['up', 7, NAMES.slice(0, 6)]);
    // Missing first, then of the wrong form: each of the two counts once.
    const forms = await app((env) => ['A_KEY', 'B_KEY'].map((n) => (!env[n] ? `${n} is required` : !/^[0-9a-f]{64}$/.test(env[n]) ? `${n} must be 64 hex characters` : undefined)).find(Boolean));
    expect([forms.result.state, forms.attempts]).toEqual(['up', 5]);
  });

  it('ends at ten tries, and at the time three may take, however much further each gets', async () => {
    const all = await app(inTurn(NAMES));
    expect([all.result.state, all.attempts]).toEqual(['exited', 10]);
    expect(Object.keys(all.added)).toEqual(NAMES.slice(0, 9));
    // Three always run, as before; a fourth only when it can end within three waits of 120 s.
    expect((await app(inTurn(NAMES), { ms: 119_000 })).attempts).toBe(3);
    expect((await app(inTurn(NAMES), { ms: 80_000 })).attempts).toBe(4);
  });

  it('is not led on by the same setting again, a form that keeps changing, or a list that names an old one', async () => {
    expect((await app(() => 'A_KEY is required')).attempts).toBe(2);
    expect((await app((_e, n) => (n === 1 ? 'A_KEY is required' : `A_KEY must be at least ${n * 50} characters`))).attempts).toBe(4);
    expect((await app((_e, n) => `${NAMES.slice(0, n).join(' is required\n')} is required`)).attempts).toBe(3);
    // A guess at what a silent app lacks says nothing of how far it got.
    expect((await app((_e, n) => (n === 1 ? 'it stopped' : `A_KEY must be ${n * 8} bytes`), { recipe: { spare: ['A_KEY'] } })).attempts).toBe(4);
  });

  it('names more settings than the report can hold only within the first three', async () => {
    const many = (n: number) => Array.from({ length: 9 }, (_, i) => `S${n}X${i}_ID is required`).join('\n');
    const r = await app((_e, n) => many(n));
    expect([r.attempts, Object.keys(r.added).length]).toEqual([3, 18]);
  });

  it('reads why it stopped from its last start alone, and names no setting it was never started with', async () => {
    const r = await app((env, n) => (n < 3 ? inTurn(NAMES)(env) : 'Error: the disk is on fire'));
    expect(r.attempts).toBe(3);
    expect(needFrom(r.log, [])).toBe('Error: the disk is on fire');
    const stuck = await app((_e, n) => `A_KEY must be ${n * 8} bytes`);
    expect(stuck.added).toEqual(stuck.starts.at(-1));
  });
});

describe("a Worker's .dev.vars", () => {
  it('is written by the app’s user, never by root through a link the repository put in its place', () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'trimates-devvars-')));
    try {
      writeFileSync(join(dir, 'shadow'), 'root:x:0:0\n');
      symlinkSync(join(dir, 'shadow'), join(dir, '.dev.vars'));
      const ran: { cmd: string; args: string[]; input: string }[] = [];
      const ok = devVars(dir, { API_KEY: 'made "up"' }, (cmd: string, args: string[], input: string) => (ran.push({ cmd, args, input }), { status: 0 }));
      expect(ok).toBe(true);
      expect(readFileSync(join(dir, 'shadow'), 'utf8')).toBe('root:x:0:0\n');
      expect(ran).toHaveLength(1);
      expect(ran[0]!.cmd).toBe('runuser');
      expect(ran[0]!.args.slice(0, 3)).toEqual(['-u', 'app', '--']);
      expect(ran[0]!.args).toContain(dir);
      expect(ran[0]!.input).toBe('API_KEY="made \\"up\\""\n');
      expect(devVars(dir, {}, () => ({ status: 1 }))).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
