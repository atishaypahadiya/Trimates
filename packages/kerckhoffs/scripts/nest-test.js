// What the checks say of a NestJS app: each of its routes is wrong in one way
// or right in the same, through a service that a class is handed.

import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { scan } from '../bin/kerckhoffs.js';

const ROOT = realpathSync(mkdtempSync(join(tmpdir(), 'kerckhoffs-nest-')));
let failed = 0;
let n = 0;

const BASE = {
  'package.json': '{"dependencies":{"@nestjs/core":"11","@nestjs/common":"11","@nestjs/throttler":"6","@prisma/client":"6"}}',
  'src/main.ts': "import { NestFactory } from '@nestjs/core';\nimport { AppModule } from './app.module';\nasync function start() { const app = await NestFactory.create(AppModule); await app.listen(3000); }\nstart();\n",
  'src/app.module.ts': "import { Module } from '@nestjs/common';\nimport { NotesController } from './notes.controller';\nimport { NotesService } from './notes.service';\nimport { PrismaService } from './prisma.service';\nimport { ThrottlerModule } from '@nestjs/throttler';\n@Module({ imports: [ThrottlerModule.forRoot([{ ttl: 60_000, limit: 10 }])], controllers: [NotesController], providers: [NotesService, PrismaService] })\nexport class AppModule {}\n",
  'src/prisma.service.ts': "import { Injectable } from '@nestjs/common';\nimport { PrismaClient } from '@prisma/client';\n@Injectable()\nexport class PrismaService extends PrismaClient {}\n",
  'src/user.ts': "import { createParamDecorator, ExecutionContext } from '@nestjs/common';\nexport const CurrentUser = createParamDecorator((field: string, context: ExecutionContext) => { const req = context.switchToHttp().getRequest(); return field ? req.user[field] : req.user; });\n",
  'src/auth.guard.ts': "import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';\nimport { JwtService } from '@nestjs/jwt';\n@Injectable()\nexport class AuthGuard implements CanActivate {\n  constructor(private readonly jwt: JwtService) {}\n  async canActivate(context: ExecutionContext) {\n    const req = context.switchToHttp().getRequest();\n    try { req.user = await this.jwt.verifyAsync(req.headers.authorization); } catch { throw new UnauthorizedException(); }\n    return true;\n  }\n}\n",
  'src/odd.guard.ts': "import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';\n@Injectable()\nexport class OddGuard implements CanActivate {\n  canActivate(context: ExecutionContext) { return this.gate.allows(context); }\n}\n",
  'prisma/schema.prisma': 'datasource db { provider = "postgresql" }\nmodel User {\n  id String @id\n  email String\n  phone String\n  password String\n}\nmodel Note {\n  id String @id\n  title String\n  userId String\n}\n',
  'src/dto.ts': "export class NoteDto { title!: string; text?: string; }\n",
};

// calls: what the controller's method does; service: the methods it calls.
function app(method, service, more = {}) {
  const dir = join(ROOT, `${++n}`);
  const files = {
    ...BASE,
    'src/notes.controller.ts': `import { Body, Controller, Delete, Get, Headers, Param, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';\nimport { SkipThrottle, Throttle, ThrottlerGuard } from '@nestjs/throttler';\nimport { AuthGuard } from './auth.guard';\nimport { OddGuard } from './odd.guard';\nimport { CurrentUser } from './user';\nimport { NoteDto } from './dto';\nimport { Often } from './often';\nimport { NotesService } from './notes.service';\n@Controller('notes')\nexport class NotesController {\n  constructor(private readonly notes: NotesService) {}\n  ${method}\n}\n`,
    'src/notes.service.ts': `import { Injectable } from '@nestjs/common';\nimport { PrismaService } from './prisma.service';\n@Injectable()\nexport class NotesService {\n  constructor(private readonly prisma: PrismaService) {}\n  ${service}\n}\n`,
    ...more,
  };
  for (const [file, text] of Object.entries(files)) { mkdirSync(dirname(join(dir, file)), { recursive: true }); writeFileSync(join(dir, file), text); }
  const got = scan(dir);
  if (/stopped by an error/.test(got.reason)) throw new Error(got.reason);
  return got.findings;
}

// want: 'error', 'look' for one left to a person, or null for none.
function says(label, check, want, method, service, more) {
  let got;
  try {
    const hit = app(method, service, more).find((f) => f.check === check && (f.where.endpoints?.length || check === 'sql-concat') && !/does not read routes in NestJS/.test(f.message));
    got = hit ? (hit.severity === 'info' ? 'look' : hit.severity === 'warning' ? 'error' : hit.severity) : null;
  } catch (e) { got = e.stack; }
  const ok = got === want;
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${check}: ${label}${ok ? '' : `\n     want ${want}, got ${got}`}`);
}

const ADD = 'add(dto: NoteDto) { return this.prisma.note.create({ data: { title: dto.title } }); }';
says('a write nobody is asked for', 'unauthenticated-write', 'look', '@Post() add(@Body() dto: NoteDto) { return this.notes.add(dto); }', `signIn() {} ${ADD}`);
says('the same behind a guard', 'unauthenticated-write', null, '@UseGuards(AuthGuard) @Post() add(@Body() dto: NoteDto) { return this.notes.add(dto); }', ADD);
says('the same behind a guard that was not read', 'unauthenticated-write', 'look', '@UseGuards(OddGuard) @Post() add(@Body() dto: NoteDto) { return this.notes.add(dto); }', ADD);
{
  const NEW = (ask, where = 'email: dto.email') => `async recover(dto: RecoverDto, user?: any) { ${ask} const found = await this.prisma.user.findFirst({ where: { ${where} } }); if (!found) throw new Error('no'); return this.prisma.user.update({ where: { id: found.id }, data: { password: dto.newPassword } }); }`;
  const POST = "@Post('recover') recover(@Body() dto: RecoverDto) { return this.notes.recover(dto); }";
  const more = (fields) => ({ 'src/dto.ts': `export class NoteDto { title!: string; text?: string; }\nexport class RecoverDto { email!: string; newPassword!: string; ${fields} }\n` });
  const same = "if (dto.newPassword !== dto.confirm) throw new Error('differ');";
  says('a new password for whoever the address names', 'sign-in-unproven', 'error', POST, NEW(same), more('confirm!: string;'));
  says('one that asks for the token that was mailed', 'sign-in-unproven', null, POST, NEW(same, 'email: dto.email, resetToken: dto.token'), more('confirm!: string; token!: string;'));
  says('one that asks for a code', 'sign-in-unproven', null, POST, NEW("if (!(await this.prisma.user.count({ where: { email: dto.email, resetCode: dto.code } }))) throw new Error('no');"), more('code!: string;'));
  says('one that asks for the old password', 'sign-in-unproven', null, POST, NEW("const own = await this.prisma.user.findFirst({ where: { email: dto.email } }); if (!(await compare(dto.oldPassword, own.password))) throw new Error('no');"), more('oldPassword!: string;'));
  says('one for a signed-in person', 'sign-in-unproven', null, "@UseGuards(AuthGuard) @Post('recover') recover(@Body() dto: RecoverDto) { return this.notes.recover(dto); }", NEW(same), more('confirm!: string;'));
  says('a controller under a decorator of the project\'s own', 'sign-in-unproven', 'error', POST, NEW(same), { ...more('confirm!: string;'), 'src/api.ts': "import { applyDecorators, Controller } from '@nestjs/common';\nexport const Api = (path: string) => applyDecorators(Controller(path));\n", 'src/notes.controller.ts': `import { Body, Post } from '@nestjs/common';\nimport { Api } from './api';\nimport { RecoverDto } from './dto';\nimport { NotesService } from './notes.service';\n@Api('notes')\nexport class NotesController {\n  constructor(private readonly notes: NotesService) {}\n  ${POST}\n}\n` });
}

says('a change that asks nobody', 'route-callers', 'look', "@Delete(':id') drop(@Param('id') id: string) { return this.notes.drop(id); }", 'drop(id: string) { return this.prisma.note.delete({ where: { id } }); }');
says('the same behind a guard', 'route-callers', null, "@UseGuards(AuthGuard) @Delete(':id') drop(@Param('id') id: string) { return this.notes.drop(id); }", 'drop(id: string) { return this.prisma.note.delete({ where: { id } }); }');

const ALL = 'all() { return this.prisma.user.findMany(); }';
says('every user, to anyone', 'unauthenticated-read', 'error', '@Get() all() { return this.notes.all(); }', ALL);
says('the same behind a guard', 'unauthenticated-read', null, '@UseGuards(AuthGuard) @Get() all() { return this.notes.all(); }', ALL);

const MINE = (where) => `drop(id: string, userId: string) { return this.prisma.note.delete({ where: { ${where} } }); }`;
says('a note by its id alone', 'object-ownership', 'look', "@UseGuards(AuthGuard) @Delete(':id') drop(@Param('id') id: string, @CurrentUser('id') userId: string) { return this.notes.drop(id, userId); }", MINE('id'));
{
  const told = (marks, guards = 'AuthGuard, RightGuard', reads = "const want = this.reflector.getAllAndOverride('right', [context.getHandler()]); if (!context.switchToHttp().getRequest().user.rights.includes(want)) throw new ForbiddenException(); return true;") => app(`${marks} @UseGuards(${guards}) @Delete(':id') drop(@Param('id') id: string, @CurrentUser('id') userId: string) { return this.notes.drop(id, userId); }`, MINE('id'), { 'src/often.ts': `import { CanActivate, ExecutionContext, ForbiddenException, Injectable, SetMetadata } from '@nestjs/common';\nimport { Reflector } from '@nestjs/core';\nexport const Often = (n: number) => SetMetadata('often', n);\nexport const Authz = (right: string) => SetMetadata('right', right);\n@Injectable()\nexport class RightGuard implements CanActivate {\n  constructor(private readonly reflector: Reflector) {}\n  canActivate(context: ExecutionContext) { ${reads} }\n}\n` }).find((f) => f.check === 'object-ownership')?.message ?? '(nothing)';
  {
    const [held, loose] = [told("@Authz('notes:drop')"), told("@Authz('notes:drop')", 'AuthGuard')];
    for (const [name, good, text] of [['a right that a guard reads is asked about', /: see who is given that\./.test(held) && !/holds nobody back/.test(held), held], ['a right that no guard reads is said to hold nobody back', /a mark by itself holds nobody back/.test(loose), loose]]) { if (!good) failed++; console.log(`${good ? 'PASS' : 'FAIL'}  ${name}${good ? '' : `: ${text}`}`); }
  }
  for (const [name, text, want] of [["@Authz('notes:drop')", told("@Authz('notes:drop')"), true], ["@Authz(rightOf('notes'))", told("@Authz(rightOf('notes'))"), false], ["@ApiRole('notes')", told("@ApiRole('notes')"), false], ["@Log('notes')", told("@Log('notes')"), false]]) {
    const good = text !== '(nothing)' && /The route is marked/.test(text) === want && (!want || text.includes(`The route is marked ${name} (src/notes.controller.ts:`));
    if (!good) failed++;
    console.log(`${good ? 'PASS' : 'FAIL'}  ${name} is ${want ? '' : 'not '}told as the right a route asks for${good ? '' : `: ${text}`}`);
  }
}
says('a note by its id and its owner', 'object-ownership', null, "@UseGuards(AuthGuard) @Delete(':id') drop(@Param('id') id: string, @CurrentUser('id') userId: string) { return this.notes.drop(id, userId); }", MINE('id, userId'));

says('the whole body, through a service', 'mass-assignment', 'look', '@UseGuards(AuthGuard) @Post() add(@Body() dto: NoteDto) { return this.notes.add(dto); }', 'add(dto: NoteDto) { return this.prisma.note.create({ data: dto }); }');
says('one field of it', 'mass-assignment', null, '@UseGuards(AuthGuard) @Post() add(@Body() dto: NoteDto) { return this.notes.add(dto); }', ADD);
says('the whole of a body that a pipe cuts to its class', 'mass-assignment', null, '@UseGuards(AuthGuard) @Post() add(@Body() dto: NoteDto) { return this.notes.add(dto); }', 'add(dto: NoteDto) { return this.prisma.note.create({ data: dto }); }', { 'src/main.ts': BASE['src/main.ts'].replace('await app.listen', "app.useGlobalPipes(new ValidationPipe({ whitelist: true })); await app.listen").replace("import { NestFactory }", "import { ValidationPipe } from '@nestjs/common';\nimport { NestFactory }") });

const WHOLE = ['@UseGuards(AuthGuard) @Post() add(@Body() dto: NoteDto) { return this.notes.add(dto); }', 'add(dto: NoteDto) { return this.prisma.note.create({ data: dto }); }'];
const PIPE = (more) => BASE['src/main.ts'].replace('await app.listen', `${more} await app.listen`);
says('a pipe that cuts bodies in some cases only', 'mass-assignment', 'look', ...WHOLE, { 'src/main.ts': PIPE('if (process.env.STRICT) app.useGlobalPipes(new ValidationPipe({ whitelist: true }));') });
{
  const checked = (back) => ({ 'src/zod.pipe.ts': `import { z } from 'zod';\nexport const noteSchema = z.object({ title: z.string() });\nexport class ZodPipe { constructor(private schema) {} transform(value) { const parsed = this.schema.parse(value); return ${back}; } }\n`, 'src/odd.guard.ts': "export { ZodPipe, noteSchema } from './zod.pipe';\nexport class OddGuard {}\n" });
  const add = '@UseGuards(AuthGuard) @Post() add(@Body(new ZodPipe(noteSchema)) dto) { return this.notes.add(dto); }';
  const at = (back) => { const files = checked(back); return { ...files, 'src/dto.ts': `${BASE['src/dto.ts']}` }; };
  const into = (back) => ({ ...at(back), 'src/notes.controller.ts': `import { Body, Controller, Post, UseGuards } from '@nestjs/common';\nimport { AuthGuard } from './auth.guard';\nimport { NotesService } from './notes.service';\nimport { ZodPipe, noteSchema } from './zod.pipe';\n@Controller('notes')\nexport class NotesController {\n  constructor(private readonly notes: NotesService) {}\n  ${add}\n}\n` });
  says('a pipe that gives back what the schema left', 'mass-assignment', null, '', WHOLE[1], into('parsed'));
  says('one that checks the body and gives it back whole', 'mass-assignment', 'look', '', WHOLE[1], into('value'));
  const two = app("@Post('a') one(@Body(new ParseIntPipe()) dto) { return this.notes.add(dto); }\n  @Post('b') two(@Body() dto) { return this.notes.put(dto); }", 'add(dto) { return this.prisma.note.create({ data: dto }); } put(dto) { return this.prisma.note.create({ data: dto }); }').filter((f) => f.check === 'mass-assignment' && f.where.endpoints?.length).length;
  if (two !== 2) failed++;
  console.log(`${two === 2 ? 'ok  ' : 'FAIL'} mass-assignment: a pipe that was not read stops neither its own route nor the next (${two})`);
}
says('a pipe that cuts bodies in a test only', 'mass-assignment', 'look', ...WHOLE, { 'src/app.spec.ts': PIPE('app.useGlobalPipes(new ValidationPipe({ whitelist: true }));') });
says('a pipe that is made and given to nothing', 'mass-assignment', 'look', ...WHOLE, { 'src/main.ts': PIPE('const pipe = new ValidationPipe({ whitelist: true });') });
says('a second app beside it that cuts nothing', 'mass-assignment', 'look', ...WHOLE, { 'src/main.ts': PIPE('app.useGlobalPipes(new ValidationPipe({ whitelist: true }));'), 'src/worker.ts': BASE['src/main.ts'] });
says('a second app in the same file that cuts nothing', 'mass-assignment', 'look', ...WHOLE, { 'src/main.ts': `${PIPE('app.useGlobalPipes(new ValidationPipe({ whitelist: true }));')}async function other() { const second = await NestFactory.create(AppModule); await second.listen(3001); }\nother();\n` });
says('a pipe provided by a module that nothing imports', 'mass-assignment', 'look', ...WHOLE, { 'src/unused.module.ts': "import { Module, ValidationPipe } from '@nestjs/common';\nimport { APP_PIPE } from '@nestjs/core';\n@Module({ providers: [{ provide: APP_PIPE, useValue: new ValidationPipe({ whitelist: true }) }] })\nexport class UnusedModule {}\n" });

const LOAD = 'load(url: string) { return fetch(url); }';
says('an address from the query, fetched', 'ssrf', 'error', "@UseGuards(AuthGuard) @Get('load') load(@Query('url') url: string) { return this.notes.load(url); }", LOAD);
says('an address of its own', 'ssrf', null, "@UseGuards(AuthGuard) @Get('load') load(@Query('url') url: string) { return this.notes.load('https://example.com/a'); }", LOAD);

const LOGIN = 'login(email: string, password: string) { return this.prisma.user.findFirst({ where: { email, password } }); }';
const AT = "@Post('auth/login') login(@Body('email') email: string, @Body('password') password: string) { return this.notes.login(email, password); }";
says('a sign-in with no limit', 'auth-rate-limit', 'error', AT, LOGIN);
says('a sign-in behind the throttler', 'auth-rate-limit', null, `@UseGuards(ThrottlerGuard) ${AT}`, LOGIN);
says('one that skips it', 'auth-rate-limit', 'look', `@SkipThrottle() @UseGuards(ThrottlerGuard) ${AT}`, LOGIN);

says('one that lets by as many as anybody tries', 'auth-rate-limit', 'look', `@Throttle({ default: { limit: 1_000_000, ttl: 60_000 } }) @UseGuards(ThrottlerGuard) ${AT}`, LOGIN);
says('one whose limit names a throttler the module has not', 'auth-rate-limit', 'look', `@Throttle({ default: { limit: 5, ttl: 60_000 } }) @UseGuards(ThrottlerGuard) ${AT}`, LOGIN, { 'src/app.module.ts': BASE['src/app.module.ts'].replace('{ ttl: 60_000, limit: 10 }', "{ name: 'short', ttl: 60_000, limit: 1_000_000 }") });
const SET = { 'src/app.module.ts': BASE['src/app.module.ts'].replace('limit: 10', 'limit: Number(process.env.LIMIT)') };
const told = (label, wanted, not, method, more = {}) => {
  const text = app(method, LOGIN, { ...SET, ...more }).filter((f) => f.check === 'auth-rate-limit').map((f) => f.message).join('\n');
  const ok = wanted.test(text) && !not?.test(text);
  n++;
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  auth-rate-limit: says ${label}${ok ? '' : `  (${text || 'nothing'})`}`);
};
const BY = "@Throttle({ default: { getTracker: ({ user }) => { return user.id; }, limit: MOST, ttl: LONG } })";
told('the numbers of the route and whom it counts by', /@Throttle at line \d+ gives the route `limit: MOST` and `ttl: LONG`, counted by `user\.id`\)/, /not seen to read/, `${BY} @UseGuards(ThrottlerGuard) ${AT}`);
{
  const fixOf = (method, more = {}) => app(method, LOGIN, { ...SET, ...more }).find((f) => f.check === 'auth-rate-limit')?.kerckhoffs.fix?.note ?? 'nothing';
  const OWN = "import { CanActivate } from '@nestjs/common';\nexport class SlowGuard implements CanActivate { canActivate() { return true; } }\n";
  for (const [label, got, ok] of [
    ['the advice for a route with its own limit adds no other', fixOf(`${BY} @UseGuards(ThrottlerGuard) ${AT}`), (t) => /^The route has a limit of its own\./.test(t) && !/^Add/.test(t)],
    ['the advice for a guard alone does not speak of numbers of the route', fixOf(`@UseGuards(ThrottlerGuard) ${AT}`), (t) => !/limit of its own/.test(t)],
    ['the advice where no guard reads @Throttle does not call it a limit', fixOf(`${BY} @UseGuards(SlowGuard) ${AT}`, { 'src/slow.guard.ts': OWN }), (t) => !/limit of its own/.test(t)],
  ]) { n++; if (!ok(got)) failed++; console.log(`${ok(got) ? 'PASS' : 'FAIL'}  ${label}${ok(got) ? '' : `  (${got})`}`); }
}
const began = Date.now();
told('the numbers beside a very long tracker, at once', /gives the route `limit: MOST`/, /counted by/, `@Throttle({ default: { getTracker: (q) => { return ${'a'.repeat(60000)}${' '.repeat(60000)}+ 1; }, limit: MOST, ttl: LONG } }) @UseGuards(ThrottlerGuard) ${AT}`);
n++;
if (Date.now() - began > 10_000) { failed++; console.log(`FAIL  a long tracker is read in no time  (${Date.now() - began} ms)`); }
told('nothing of numbers where the route has none', /ThrottlerGuard/, /@Throttle at/, `@UseGuards(ThrottlerGuard) ${AT}`);
told('what can turn the limit off', /; skipIf at src\/app\.module\.ts:\d+ can turn it off/, null, `${BY} @UseGuards(ThrottlerGuard) ${AT}`, { 'src/app.module.ts': SET['src/app.module.ts'].replace('ThrottlerModule.forRoot([', 'ThrottlerModule.forRoot({ skipIf: () => OFF, throttlers: [').replace(/(limit: Number\(process\.env\.LIMIT\) \})\]\)/, '$1] })') });
says('one held to less than the rest', 'auth-rate-limit', null, `@Throttle({ default: { limit: 5, ttl: minutes(1) } }) @UseGuards(ThrottlerGuard) ${AT}`, LOGIN);
says('a throttler whose numbers are a setting', 'auth-rate-limit', 'look', `@UseGuards(ThrottlerGuard) ${AT}`, LOGIN, { 'src/app.module.ts': BASE['src/app.module.ts'].replace('limit: 10', 'limit: Number(process.env.LIMIT)') });

says('a passkey, which no script can guess', 'auth-rate-limit', null, AT.replace(/@Post\([^)]*\)/, "@Post('passkey/login/verify')"), LOGIN);
says('one a decorator of the project sets', 'auth-rate-limit', 'look', `@Often() @UseGuards(ThrottlerGuard) ${AT}`, LOGIN, { 'src/often.ts': "import { applyDecorators } from '@nestjs/common';\nimport { Throttle } from '@nestjs/throttler';\nexport const Often = () => applyDecorators(Throttle({ default: { limit: 1_000_000, ttl: 60_000 } }));\n" });
says('a throttler that lets some by', 'auth-rate-limit', 'look', `@UseGuards(ThrottlerGuard) ${AT}`, LOGIN, { 'src/app.module.ts': BASE['src/app.module.ts'].replace('limit: 10', 'limit: 10, skipIf: (context) => context.quiet') });

const RAW = 'find(q: string) { return this.prisma.$queryRawUnsafe(`select * from note where title = \'${q}\'`); }';
says('a query built from what was sent', 'sql-concat', 'look', "@UseGuards(AuthGuard) @Get('find') find(@Query('q') q: string) { return this.notes.find(q); }", RAW);

says('the caller read on the way, and what it settles not seen', 'object-ownership', null, "@UseGuards(AuthGuard) @Delete(':id') drop(@Param('id') id: string, @CurrentUser('id') userId: string) { return this.notes.drop(id, userId); }", "async drop(id: string, userId: string) { await this.log(userId); return this.prisma.note.delete({ where: { id } }); }");
says('what only some roles may do', 'object-ownership', null, "@UseGuards(AuthGuard) @StaffOnly('notes') @Delete(':id') drop(@Param('id') id: string) { return this.notes.drop(id); }", 'drop(id: string) { return this.prisma.note.delete({ where: { id } }); }');

const ASK = "ask(q: string) { return client.chat.completions.create({ model: 'm', messages: [{ role: 'user', content: q }] }); }";
const OPENAI = { 'src/notes.service.ts': `import { Injectable } from '@nestjs/common';\nimport OpenAI from 'openai';\nconst client = new OpenAI();\n@Injectable()\nexport class NotesService {\n  ${ASK}\n}\n` };
const PAID = "@Post('ask') ask(@Body('q') q: string) { return this.notes.ask(q); }";
says('a paid call with no limit', 'costly-unlimited', 'error', PAID, '', OPENAI);
says('a paid call behind the throttler', 'costly-unlimited', null, `@UseGuards(ThrottlerGuard) ${PAID}`, '', OPENAI);

says('a paid call for administrators', 'costly-unlimited', 'look', `@UseGuards(AuthGuard) @Asks('admin') ${PAID}`, '', OPENAI);
says('a device put down for messages is no sign-up', 'auth-rate-limit', null, "@Post('register/notifications') add(@Body('email') email: string, @Body('password') password: string) { return this.notes.login(email, password); }", LOGIN);

// Whether a check says that it did not judge the routes, or not all of them.
function left(label, check, want, method, service = ADD, more) {
  const got = app(method, service, more).filter((f) => f.check === check && /NestJS/.test(f.message) && f.kerckhoffs?.notJudged).map((f) => (/does not read routes in NestJS/.test(f.message) ? 'none' : 'some'))[0] ?? null;
  if (got !== want) failed++;
  console.log(`${got === want ? 'ok  ' : 'FAIL'} ${check}: ${label}${got === want ? '' : `\n     want ${want}, got ${got}`}`);
}
const PLAIN = '@UseGuards(AuthGuard) @Post() add(@Body() dto: NoteDto) { return this.notes.add(dto); }';
left('says nothing where each route was read', 'ssrf', null, PLAIN);
left('says so where it does not judge them', 'csrf', 'none', PLAIN);
left('names a route that is given what was not read', 'ssrf', 'some', "@UseGuards(AuthGuard) @Post() add(@Tenant() of: string, @Body() dto: NoteDto) { return this.notes.add(dto); }");

left('names a route that reads the caller on the way', 'object-ownership', 'some', "@UseGuards(AuthGuard) @StaffOnly() @Delete(':id') drop(@Param('id') id: string) { return this.prisma.note.delete({ where: { id } }); }");
left('names a route whose caller is who the sender says', 'ssrf', 'some', "@UseGuards(AuthGuard) @Post() add(@CurrentUser() user, @Body() dto: NoteDto) { return this.notes.add(dto); }", ADD, { 'src/user.ts': "import { createParamDecorator } from '@nestjs/common';\nexport const CurrentUser = createParamDecorator((d, context) => context.switchToHttp().getRequest().body.user);\n" });
left('names a route whose path was not read', 'ssrf', 'some', `${PLAIN} @Get(pathOf('x')) one() { return 1; }`);
left('names a route whose body goes to what was not found', 'mass-assignment', 'some', '@UseGuards(AuthGuard) @Post() add(@Body() dto: NoteDto) { return this.elsewhere.add(dto); }');

const FETCHES = { 'src/web.service.ts': "import { Injectable } from '@nestjs/common';\nimport { pull } from './sender';\n@Injectable()\nexport class WebService { fetch(url: string) { return pull(url); } }\n" };
const web = (method) => app(method, '', { ...FETCHES, 'src/notes.controller.ts': `import { Body, Controller, Post } from '@nestjs/common';\nimport { WebService } from './web.service';\n@Controller('notes')\nexport class NotesController {\n  constructor(private readonly web: WebService) {}\n  ${method}\n}\n` }).filter((f) => f.check === 'ssrf' && f.kerckhoffs.notJudged?.routes?.length).length;
const is = (check, label, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${check}: ${label}${ok ? '' : `\n     want ${JSON.stringify(want)}, got ${JSON.stringify(got)}`}`);
};
is('ssrf', 'names a route that hands an address to a service that fetches', web("@Post('test') test(@Body() dto: { url: string }) { return this.web.fetch(dto.url); }"), 1);
is('ssrf', 'and not one whose address is written there', web("@Post('test') test(@Body() dto: { url: string }) { return this.web.fetch('https://api.example.com/x'); }"), 0);

{
  const OPEN = { 'src/notes.controller.ts': "import { Controller, Delete, Param } from '@nestjs/common';\nimport { NotesService } from './notes.service';\n@Controller({ path: 'notes', version: '2' })\nexport class NotesController { constructor(private readonly notes: NotesService) {}\n@Delete(':id') drop(@Param('id') id: string) { return this.notes.drop(id); } }\n" };
  const DROP = 'drop(id: string) { return this.prisma.note.delete({ where: { id } }); }';
  const main = (set) => `import { NestFactory } from '@nestjs/core';\nimport { AppModule } from './app.module';\nimport { SETTINGS } from './settings';\nasync function start() { const app = await NestFactory.create(AppModule); ${set} await app.listen(3000); }\nstart();\n`;
  const settings = "import { VersioningType } from '@nestjs/common';\nconst versions = (app) => { app.enableVersioning({ type: VersioningType.URI }); };\nexport const SETTINGS = [versions];\n";
  const said = (more) => { const all = app('', DROP, { ...OPEN, ...more }); return [all.flatMap((f) => (f.check === 'unauthenticated-write' ? f.where.endpoints ?? [] : [])).map((e) => e.route), all.flatMap((f) => (f.check === 'unauthenticated-write' ? f.kerckhoffs.notJudged?.routes ?? [] : [])).map((r) => r.why)]; };
  is('routes', 'a version that a list of settings turns on is in the address', said({ 'src/main.ts': main('for (const set of SETTINGS) { await set(app); }'), 'src/settings.ts': settings }), [['/v2/notes/:id'], []]);
  is('routes', 'an address is not said where versions are turned on out of sight', said({ 'src/main.ts': main('SETTINGS.forEach(apply(app));'), 'src/settings.ts': settings }), [[], ['it has a version, and where the app turns versions on was not found']]);
  is('routes', 'a version nothing turns on is not in the address', said({}), [['/notes/:id'], []]);
}

{
  const told = (method, service = ADD, more) => { const all = app(method, service, more); const f = all.find((x) => x.check === 'unauthenticated-write' && x.where.endpoints?.length); return [f?.kerckhoffs.byHand?.why ?? null, /never ask|ask nobody/.test(all.find((x) => x.check === 'route-callers')?.message ?? '')]; };
  is('unauthenticated-write', 'a hook that is sent a signature says so', told("@Post('hook') hook(@Headers('x-signature') signature: string, @Body() dto: NoteDto) { this.checks.hold(signature); return this.notes.add(dto); }"), ['it reads x-signature from the request, and whether a wrong one is refused was not followed', false]);
  is('unauthenticated-write', 'and names the refusal that stands there', /reads signature from the request and turns some callers away \(\S+:\d+\)/.test(told("@Post('hook') hook(@Req() req: any, @Body() dto: NoteDto) { if (!this.checks.hold(req.headers[SIGNATURE_HEADER])) throw new UnauthorizedException(); return this.notes.add(dto); }")[0]), true);
  is('unauthenticated-write', 'and where the header has a name of its own', told("@Post('hook') hook(@Req() req: any, @Body() dto: NoteDto) { const signature = req.headers[SIGNATURE_HEADER]; this.checks.hold(signature); return this.notes.add(dto); }")[0], 'it reads signature from the request, and whether a wrong one is refused was not followed');
  is('unauthenticated-write', 'one whose address is internal is not said to be for visitors', /calls it internal/.test(told("@Post('internal/checkout') add(@Body() dto: NoteDto) { return this.notes.add(dto); }", `signIn() {} ${ADD}`)[0] ?? ''), true);
  is('route-callers', 'an internal route is not said to sound like one for everyone', /sounds? by name/.test(app("@Post('internal/reset') reset() { return this.notes.reset(); }", 'reset() { return this.prisma.note.deleteMany({}); }').find((x) => x.check === 'route-callers')?.message ?? 'sounds by name'), false);
  const SESSION = { 'src/enter.ts': "export const enter = (req: any, email: string) => { req.session.user = { email }; };\n" };
  is('unauthenticated-write', 'a session that is given a user is a sign-in', /no sign-in/.test(told("@Post('contact') add(@Body() dto: NoteDto) { return this.notes.add(dto); }", ADD, SESSION)[0] ?? 'no sign-in'), false);
  is('ssrf', 'an id handed to a service that fetches is no address', web("@Post('test') test(@Body() dto: { spaceId: string }) { return this.web.fetch(dto.spaceId); }"), 0);
  const stored = (method, service, more) => app(method, service, more).filter((x) => x.check === 'ssrf' && /whoever saved it/.test(x.message)).length;
  const ICON = "@Get(':id/icon') icon(@Param('id') id: string) { return this.notes.icon(id); }";
  const fetched = (body) => `async icon(id: string) { const row = await this.prisma.note.findUnique({ where: { id } }); ${body} }`;
  is('ssrf', 'an address out of a stored record is not passed over', app(ICON, fetched('return fetch(row.link);')).some((x) => x.check === 'ssrf'), true);
  is('ssrf', 'the same handed to another method', stored(ICON, `${fetched('return this.load({ url: row.link });')} private async load({ url }: { url: string }) { return fetch(url); }`), 1);
  is('ssrf', 'the same picked out of a list', stored(ICON, `${fetched('for (const one of [row.link]) await this.load(one);')} private async load(url: string) { return fetch(url); }`), 1);
  is('ssrf', 'an address that is written in the code', stored(ICON, `${fetched("return this.load('https://icons.example.com/' + row.title);")} private async load(url: string) { return fetch(url); }`), 0);
  is('ssrf', 'a host that is set where it runs', stored(ICON, fetched('return fetch(`${process.env.ICONS_URL}/${row.title}`);')), 0);
  is('ssrf', 'a stored record and no request', stored(ICON, fetched('return row;')), 0);
  const PEOPLE = 'check(a: string, b: string) { return true; } one(email: string) { return this.prisma.user.findUnique({ where: { email } }); }';
  const unproven = (body, service = PEOPLE) => app(`@Post('enter') async enter(@Body() body: { email: string; password: string }, @Req() req: any) { ${body} }`, service).find((x) => x.check === 'sign-in-unproven')?.severity ?? null;
  is('sign-in-unproven', 'a session made of the address it is sent', unproven('const { email } = body; req.session.user = { email }; return { ok: true };'), 'error');
  is('sign-in-unproven', 'the same in an app that keeps no accounts', unproven('const { email } = body; req.session.user = { email }; return { ok: true };', 'check(a: string, b: string) { return true; }'), 'warning');
  is('sign-in-unproven', 'the same where the session is only seen to be there', unproven('const { email } = body; if (req.session) { req.session.user = { email }; } return { ok: true };'), 'error');
  is('sign-in-unproven', 'the same for somebody who is signed in already', unproven('const { email } = body; if (!req.session.user) throw new UnauthorizedException(); if (req.session) { req.session.user = { email }; } return { ok: true };') === 'error', false);
  is('sign-in-unproven', 'the same where a password is sent', unproven('const { email, password } = body; if (!this.notes.check(email, password)) throw new UnauthorizedException(); req.session.user = { email }; return { ok: true };'), 'info');
  const FLAG = { 'src/odd.guard.ts': "import { CanActivate, Injectable, NotFoundException } from '@nestjs/common';\n@Injectable()\nexport class OddGuard implements CanActivate { canActivate() { if (process.env.SETUP !== 'on') throw new NotFoundException(); return true; } }\n" };
  is('unauthenticated-write', 'a guard that is not about the caller is named', /OddGuard/.test(told('@UseGuards(OddGuard) @Post() add(@Body() dto: NoteDto) { return this.notes.add(dto); }', ADD, FLAG)[0] ?? ''), true);
  is('ssrf', 'an address of its own with a word from the caller is not theirs', web("@Post('test') test(@Body() dto: { id: string }) { return this.web.fetch(`${this.base}/x/${dto.id}`); }"), 0);
}

{
  const LOGIN = "@Post('login') async login(@Body() dto: { token: string }) { const who = await this.checks.enter(dto.token); return this.notes.add(who); }";
  const all = app(LOGIN, ADD);
  const f = all.find((x) => x.check === 'unauthenticated-write');
  is('unauthenticated-write', 'what is left to a person does not say that nobody asks', /whether something on the way turns strangers away was not told/.test(f?.message) && !/nothing on the way/.test(f.message), true);
  is('route-callers', 'one that is sent a token is not said to ask nobody', !/No check of who/.test(all.find((x) => x.check === 'route-callers')?.message ?? ''), true);
  const parts = app(`${PLAIN} @UseGuards(AuthGuard) @Post('b') b(@Tenant() of: string, @Body() dto: NoteDto) { return this.notes.add(dto); }`, ADD).find((x) => x.check === 'ssrf');
  is('ssrf', 'counts the routes that were not read among all of them', /^Of the 2 NestJS routes in this project, 1 was not read whole/.test(parts?.message), true);
}

{
  const speaksOf = (guard) => app(PLAIN, '', { 'src/reply.guard.ts': guard }).filter((f) => f.kerckhoffs?.notJudged?.framework === 'Fastify').length;
  const types = "import { CanActivate } from '@nestjs/common';\nimport { FastifyRequest } from 'fastify';\nexport class ReplyGuard implements CanActivate { canActivate(req: FastifyRequest) { return true; } }\n";
  const own = "import { Injectable } from '@nestjs/common';\nimport fastify from 'fastify';\nconst routes = process.env.ROUTES;\nexport const other = fastify();\nother.route(routes);\n";
  const handed = "import type { FastifyInstance } from 'fastify';\nexport const add = (app: FastifyInstance) => app.route(JSON.parse(process.env.ROUTE!));\n";
  const hooks = "import type { FastifyInstance } from 'fastify';\nimport fp from 'fastify-plugin';\nimport { redis } from './redis';\nexport default fp(async (app: FastifyInstance) => { app.addHook('onRequest', async (req) => { req.session = await redis.get(req.id); }); });\n";
  const got = [speaksOf(types), speaksOf("import type { FastifyRequest } from 'fastify';\nexport const idOf = (req: FastifyRequest) => req.id;\n"), speaksOf(own), speaksOf(handed), speaksOf(hooks)];
  const ok = !got[4] && !got[0] && !got[1] && got[2] > 0 && got[3] > 0;
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} routes-not-judged: the framework NestJS runs on is no app beside it, and one made or handed on there is${ok ? '' : `, got ${got}`}`);
}

if (!process.env.KEEP) rmSync(ROOT, { recursive: true, force: true });
if (process.env.KEEP) console.log(ROOT);
console.log(failed ? `nest-test: ${failed} failed` : `nest-test: ${n} passed`);
process.exit(failed ? 1 : 0);
