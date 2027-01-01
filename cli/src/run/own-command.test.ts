import { describe, expect, it } from 'vitest';
import { ownCommandIn } from './own-command.js';

const of = (files: Record<string, string>) => ownCommandIn({ files: Object.keys(files), read: (f) => files[f], load: () => {} });
const SOURCE = "const email = process.env.FIRST_EMAIL;\nconst password = process.env['FIRST_PASSWORD'];\nconst db = process.env.DATABASE_URL;\n";
const scripts = (s: Record<string, string>) => JSON.stringify({ scripts: s });

describe("the project's own command that makes somebody", () => {
  it('is one of its scripts, told its address and password by the names the script reads', () => {
    const files = { 'package.json': scripts({ start: 'node dist/server.js', 'create-admin': 'tsx scripts/create-admin.ts', 'create-admin:prod': 'node dist/scripts/create-admin.js' }), 'scripts/create-admin.ts': SOURCE };
    expect(of(files)).toEqual({ dir: '', run: 'FIRST_EMAIL="$TRIMATES_ADMIN_EMAIL" FIRST_PASSWORD="$TRIMATES_ADMIN_PASSWORD" node dist/scripts/create-admin.js', said: 'node dist/scripts/create-admin.js' });
    expect(of({ 'api/package.json': scripts({ 'user:create': 'tsx tools/user.ts' }), 'api/tools/user.ts': SOURCE })).toMatchObject({ dir: 'api', said: 'tsx tools/user.ts' });
  });

  it('is one its documents or scripts write out, with its own words kept and nobody real in it', () => {
    const want = 'KEY_PASSWORD="$TRIMATES_ADMIN_PASSWORD" node server/dist/index.js create-user "$TRIMATES_ADMIN_EMAIL" "Pat Tester" --admin';
    expect(of({ 'deploy/install.sh': "  'KEY_PASSWORD=$(cat) exec node server/dist/index.js create-user \"$1\" Admin --admin' sh \"$admin\"\n" })?.run).toBe(want);
    expect(of({ 'README.md': 'Run `KEY_PASSWORD=secret node server/dist/index.js create-user boss@house.example "House Boss" --admin` once.\n' })?.run).toBe(want);
  });

  it.each<[string, Record<string, string>]>([
    ['a script of another name', { 'package.json': scripts({ 'create-report': 'node make.js' }), 'make.js': SOURCE }],
    ['a script that does more than one thing', { 'package.json': scripts({ 'create-admin': 'node reset.js && node make.js' }), 'make.js': SOURCE }],
    ['one that leaves the folder', { 'package.json': scripts({ 'create-admin': 'node ../make.js' }), 'make.js': SOURCE }],
    ['one that asks at the keyboard and reads no setting', { 'package.json': scripts({ 'create-admin': 'node make.js' }), 'make.js': 'readline()' }],
    ['one with two passwords', { 'package.json': scripts({ 'create-admin': 'node make.js' }), 'make.js': `${SOURCE}process.env.DB_PASSWORD;` }],
    ['one written out with no password', { 'README.md': 'node cli.js create-user boss@house.example "Boss" --admin' }],
    ['one with a setting that is neither', { 'README.md': 'DATABASE_URL=x KEY_PASSWORD=y node cli.js create-user boss@house.example' }],
    ['one with a word nobody can read', { 'README.md': 'KEY_PASSWORD=y node cli.js create-user boss@house.example 42/7' }],
    ['one of a test', { 'test/run.sh': 'KEY_PASSWORD=y node cli.js create-user boss@house.example' }],
    ['a command that takes somebody away', { 'README.md': 'KEY_PASSWORD=y node cli.js delete-user boss@house.example' }],
  ])('is not %s', (_, files) => expect(of(files)).toBeUndefined());
});
