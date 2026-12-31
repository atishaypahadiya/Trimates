// Which routes are read from a project's code: each one it serves, at the
// address it answers on, and nothing it only asks somebody else for. Every
// case names both what must be there and that nothing else is.

import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { scan } from '../bin/kerckhoffs.js';
import { routeTable } from '../checks/live.js';
import { isUser, matches } from '../lib/nest.js';
import { tokenize } from '../lib/js.js';
import { enter, leave } from '../lib/scope.js';

const ROOT = realpathSync(mkdtempSync(join(tmpdir(), 'kerckhoffs-routes-')));
let failed = 0;
let n = 0;

function table(files) {
  const dir = join(ROOT, `${++n}`);
  for (const [file, text] of Object.entries({ 'package.json': '{"dependencies":{"express":"5"}}', ...files })) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), text);
  }
  enter(dir, [], null, new Map());
  try { return routeTable(dir); } finally { leave(); }
}

function say(label, ok, got) {
  n++;
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${ok ? '' : `\n     got  ${got}`}`);
}

// want: 'GET /a', or 'GET /a!' where a stranger is turned away.
function reads(label, files, want) {
  let got;
  try { got = table(files).map((r) => `${r.method} ${r.path}${r.signedIn ? '!' : ''}`).sort(); } catch (e) { got = [`${e.stack}`]; }
  const same = got.join('\n') === [...want].sort().join('\n');
  if (!same) failed++;
  console.log(`${same ? 'ok  ' : 'FAIL'} ${label}${same ? '' : `\n     want ${[...want].sort().join(', ') || 'none'}\n     got  ${got.join(', ') || 'none'}`}`);
}

// ---- What an app asks for is not what it serves ----

reads('a page that posts through an injected client serves nothing', {
  'data.service.ts': `export class DataService {
  constructor(private http: HttpClient) {}
  add(benchmark: Benchmark) { return this.http.post('/api/v1/benchmarks', benchmark); }
  move(a: string) { return this.http.post('/api/v1/transfer', { from: a }); }
}`,
}, []);
reads('a class that asks through its own get() serves nothing', {
  'connector.ts': "class Connector { list(signal) { return this.get('/project/services', servicesSchema, signal); } }",
}, []);
reads('axios and a client made with it serve nothing', {
  'client.js': "import axios from 'axios';\nconst api = axios.create({ baseURL: '/api' });\naxios.post('/login', credentials);\napi.post('/orders', order);\napi.get('/orders', options).then(show);\n",
}, []);
reads('a client imported from another file serves nothing', {
  'http.js': "import ky from 'ky';\nexport const backend = ky.create({ prefixUrl: '/api' });\n",
  'page.js': "import { backend } from './http.js';\nimport { payload } from './payload.js';\nbackend.post('/orders', payload);\n",
}, []);
reads('a test that asks the app serves nothing', {
  'client.js': "const agent = request.agent(app);\nagent.post('/login', user);\nawait agent.get('/me', headers);\n",
}, []);
reads('a tool kept in the repository serves nothing', {
  '.yarn/releases/yarn-4.cjs': "const app = express();\napp.post('/-/v1/login', (req, res) => res.end());\n",
}, []);

reads('a route is read however its app came to be there', {
  'made.js': "import express from 'express';\nimport { router } from './router.js';\nconst server = express();\nserver.get('/made', list);\nserver.use(router);\nserver.use(require('./named'));\n",
  'given.js': "export default function routes(app, users) { app.get('/given', users.list); }\n",
  'imported.js': "import { router } from './router.js';\nimport { show } from './show.js';\nrouter.get('/imported', show);\n",
  'router.js': "import { Router } from 'express';\nexport const router = Router();\n",
  'show.js': 'export const show = (req, res) => res.end();\n',
  'held.js': "class Server { constructor() { this.app = express(); this.app.get('/held', this.index); this.router = Router(); this.router.post('/kept', (req, res) => res.end()); } }\n",
  'named.js': "const api = express.Router();\napi.post('/api-by-name', save);\nmodule.exports = api;\n",
  'renamed.js': "import make, { Router as Routes } from 'express';\nconst it = make();\nconst part = Routes();\npart.get('/part', (req, res) => res.end());\nit.use('/renamed', part);\n",
  'inline.js': "thing.get('/inline', (req, res) => res.end());\n",
}, ['GET /made', 'GET /given', 'GET /imported', 'GET /held', 'POST /kept', 'POST /api-by-name', 'GET /renamed/part', 'GET /inline']);

// ---- A route is at the address its router is mounted at ----

const EXPRESS = "import express from 'express';\nconst app = express();\n";
const END = '(req, res) => res.end()';

reads('a router another file mounts', {
  'index.js': `${EXPRESS}import auth from './auth.js';\napp.use('/auth', auth);\napp.get('/', ${END});\n`,
  'auth.js': `import { Router } from 'express';\nconst router = Router();\nrouter.post('/signup', ${END});\nrouter.get('/', ${END});\nexport default router;\n`,
}, ['GET /', 'POST /auth/signup', 'GET /auth']);
reads('routers in routers, with a parameter on the way, and CommonJS', {
  'index.js': "const express = require('express');\nconst app = express();\napp.use('/api', require('./api'));\n",
  'api.js': "const router = require('express').Router();\nconst items = require('./items');\nrouter.use('/orgs/:org/items', items);\nmodule.exports = router;\n",
  'items.js': `const express = require('express');\nconst router = express.Router({ mergeParams: true });\nrouter.get('/:id', ${END});\nmodule.exports = router;\n`,
}, ['GET /api/orgs/:org/items/:id']);
reads('routers of one file, each at its own place', {
  'index.js': `${EXPRESS}const users = express.Router();\nconst admin = express.Router();\nusers.get('/me', ${END});\nadmin.get('/stats', ${END});\napp.use('/users', users);\napp.use('/admin', admin);\n`,
}, ['GET /users/me', 'GET /admin/stats']);
reads('two routers a file exports by name', {
  'index.js': `${EXPRESS}import { users, admin as staff } from './routers.js';\napp.use('/users', users);\napp.use('/admin', staff);\n`,
  'routers.js': `import { Router } from 'express';\nexport const users = Router();\nexport const admin = Router();\nusers.get('/me', ${END});\nadmin.get('/stats', ${END});\n`,
}, ['GET /users/me', 'GET /admin/stats']);
reads('a router mounted twice answers at both, and one with no path at none of its own', {
  'index.js': `${EXPRESS}import r from './r.js';\nimport plain from './plain.js';\napp.use('/v1', r);\napp.use('/v2', r);\napp.use(plain);\n`,
  'r.js': `import { Router } from 'express';\nconst r = Router();\nr.get('/x', ${END});\nexport default r;\n`,
  'plain.js': `import { Router } from 'express';\nconst r = Router();\nr.get('/y', ${END});\nexport default r;\n`,
}, ['GET /v1/x', 'GET /v2/x', 'GET /y']);
reads('a list of paths and a constant one', {
  'index.js': `${EXPRESS}import r from './r.js';\nimport { BASE } from './base.js';\nconst V = '/v3';\napp.use(['/a', '/b'], r);\napp.use(V, r);\napp.use(BASE, r);\napp.use(\`\${BASE}/deep\`, r);\n`,
  'base.js': "export const BASE = '/base';\n",
  'r.js': `import { Router } from 'express';\nconst r = Router();\nr.get('/x', ${END});\nexport default r;\n`,
}, ['GET /a/x', 'GET /b/x', 'GET /v3/x', 'GET /base/x', 'GET /base/deep/x']);
reads('a path from a setting: what the example file says, or what the code falls back on', {
  '.env.example': 'API_URL=/api/v1\n',
  'index.js': `${EXPRESS}import r from './r.js';\nconst api = process.env.API_URL;\napp.use(\`\${api}/r\`, r);\napp.use(process.env.BASE || '/base', r);\n`,
  'r.js': `import { Router } from 'express';\nconst r = Router();\nr.get('/x', ${END});\nexport default r;\n`,
}, ['GET /api/v1/r/x', 'GET /base/x']);
reads('a path only somebody\'s own setting knows is not guessed', {
  '.env': 'API_URL=/api/v1\n',
  'index.js': `${EXPRESS}import r from './r.js';\napp.use(process.env.API_URL, r);\napp.get('/a', ${END});\n`,
  'r.js': `import { Router } from 'express';\nconst r = Router();\nr.get('/x', ${END});\nexport default r;\n`,
}, ['GET /a']);
reads('a function that makes the router, and one that is given the app', {
  'index.js': `${EXPRESS}import make from './make.js';\nimport add from './add.js';\napp.use('/made', make(db));\nadd(app);\n`,
  'make.js': `import { Router } from 'express';\nexport default function make(db) { const router = Router(); router.get('/x', ${END}); return router; }\n`,
  'add.js': `export default (app) => { app.get('/given', ${END}); };\n`,
}, ['GET /made/x', 'GET /given']);
reads('a sign-in asked for where the router is mounted holds for its routes', {
  'index.js': `${EXPRESS}import account from './account.js';\nimport { requireUser } from './auth.js';\napp.use('/account', requireUser, account);\napp.get('/open', ${END});\n`,
  'auth.js': 'export function requireUser(req, res, next) { if (!req.user) return res.status(401).end(); next(); }\n',
  'account.js': `import { Router } from 'express';\nconst router = Router();\nrouter.get('/me', ${END});\nexport default router;\n`,
}, ['GET /account/me!', 'GET /open']);
reads('route() with several methods, and calls in a chain', {
  'index.js': `${EXPRESS}app.route('/books').get(${END}).post(${END});\napp.get('/a', ${END}).post('/b', ${END});\n`,
}, ['GET /books', 'POST /books', 'GET /a', 'POST /b']);
reads('a router nothing mounts serves nothing', {
  'index.js': `${EXPRESS}app.get('/a', ${END});\n`,
  'old.js': `import { Router } from 'express';\nconst router = Router();\nrouter.get('/old', ${END});\nexport default router;\n`,
}, ['GET /a']);

// NestJS, held against what Nest prints as it starts for the same code.
const NEST = {
  'package.json': JSON.stringify({ dependencies: { '@nestjs/core': '11.0.0', '@nestjs/common': '11.0.0' } }),
  'src/main.ts': "import { NestFactory } from '@nestjs/core';\nimport { AppModule } from './app.module';\nasync function bootstrap() { const app = await NestFactory.create(AppModule); await app.listen(3000); }\nbootstrap();\n",
  'src/auth.guard.ts': `import { CanActivate, ExecutionContext, Injectable, UnauthorizedException, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
export const IS_PUBLIC = 'isPublic';
export const Public = () => SetMetadata(IS_PUBLIC, true);
@Injectable()
export class SessionGuard implements CanActivate {
  constructor(private readonly reflector: Reflector, private readonly sessions: Sessions) {}
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const open = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [context.getHandler(), context.getClass()]);
    if (open) return true;
    const req = context.switchToHttp().getRequest();
    const session = await this.sessions.find(req.cookies.sid);
    if (!session) throw new UnauthorizedException();
    return true;
  }
}
`,
};
const module = (controllers, more = '') => `import { Module } from '@nestjs/common';\nimport { ${controllers} } from './c';\n@Module({ controllers: [${controllers}]${more} })\nexport class AppModule {}\n`;
reads('nest: controllers a module lists, with their guards, and not one that none lists', {
  ...NEST, 'src/app.module.ts': module('Books'),
  'src/c.ts': `import { Controller, Get, Post, Param, UseGuards } from '@nestjs/common';
import { SessionGuard } from './auth.guard';
@Controller('books')
export class Books {
  constructor(private readonly db: Db) {}
  @Get() all(): Promise<{ id: string }[]> { return this.db.all(); }
  @Get(':id') one(@Param('id') id: string) { return this.db.one(id); }
  @UseGuards(SessionGuard) @Post() async add(): Promise<void> { await this.db.add(); }
}
@Controller('forgotten')
export class Forgotten { @Get() x() { return 1; } }
`,
}, ['GET /books', 'GET /books/:id', 'POST /books!']);
reads('nest: a prefix, what it leaves out, versions and lists of paths', {
  ...NEST, 'src/app.module.ts': module('Books, Health'),
  'src/main.ts': "import { NestFactory } from '@nestjs/core';\nimport { VersioningType, RequestMethod } from '@nestjs/common';\nimport { AppModule } from './app.module';\nimport { PREFIX } from './names';\nasync function bootstrap() { const app = await NestFactory.create(AppModule); setUp(app); await app.listen(3000); }\nfunction setUp(app) { app.setGlobalPrefix(PREFIX, { exclude: ['health', { path: 'books/feed', method: RequestMethod.GET }] }); app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' }); }\nbootstrap();\n",
  'src/names.ts': "export const PREFIX = 'api';\nexport const PATHS = { BOOKS: 'books' } as const;\n",
  'src/c.ts': `import { Controller, Get, Post, Version, VERSION_NEUTRAL } from '@nestjs/common';
import { PATHS } from './names';
@Controller(PATHS.BOOKS)
export class Books { @Get(['', 'all']) all() { return []; } @Version('2') @Post() add() {} }
@Controller({ path: 'health', version: VERSION_NEUTRAL })
export class Health { @Get() up() { return 'up'; } }
`,
}, ['GET /api/v1/books', 'GET /api/v1/books/all', 'POST /api/v2/books', 'GET /health']);
reads('nest: a guard for the whole app, and the mark it lets past', {
  ...NEST,
  'src/app.module.ts': `import { Module } from '@nestjs/common';\nimport { APP_GUARD } from '@nestjs/core';\nimport { SessionGuard } from './auth.guard';\nimport { InnerModule } from './inner.module';\n@Module({ imports: [InnerModule.forRoot()], providers: [{ provide: APP_GUARD, useClass: SessionGuard }] })\nexport class AppModule {}\n`,
  'src/inner.module.ts': "import { Module } from '@nestjs/common';\nimport { Inner } from './c';\n@Module({})\nexport class InnerModule { static forRoot() { return { module: InnerModule, controllers: [Inner] }; } }\n",
  'src/c.ts': "import { Controller, Get, Post } from '@nestjs/common';\nimport { Public } from './auth.guard';\n@Controller()\nexport class Inner { @Public() @Post('login') login() {} @Get('me') me() {} }\n",
}, ['POST /login', 'GET /me!']);
reads('nest: a project\'s own decorators, a base class, and guards that ask nobody who they are', {
  ...NEST, 'src/app.module.ts': module('Pets'),
  'src/marks.ts': `import { applyDecorators, Controller, UseGuards, CanActivate } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';
import { AuthGuard } from '@nestjs/passport';
import { SessionGuard } from './auth.guard';
export const Api = (path: string) => applyDecorators(Controller(\`v1/\${path}\`), UseGuards(ThrottlerGuard));
export function SignedIn(...more) { return applyDecorators(UseGuards(SessionGuard, ...more)); }
export class LoginGuard extends AuthGuard('local') {}
export class JwtGuard extends AuthGuard('jwt') {}
export class MaybeGuard extends AuthGuard('jwt') { handleRequest(err, user) { return user; } }
`,
  'src/c.ts': `import { Get, Post, Delete, Patch, UseGuards } from '@nestjs/common';
import { Api, SignedIn, LoginGuard, JwtGuard, MaybeGuard } from './marks';
abstract class Base { @Get('count') count() { return 0; } @Get('list') list() { return []; } }
@Api('pets')
export class Pets extends Base {
  @UseGuards(LoginGuard) @Post('login') login() {}
  @UseGuards(JwtGuard) @Delete(':id') remove() {}
  @UseGuards(MaybeGuard) @Get('feed') feed() {}
  @SignedIn() @Patch(':id') change() {}
  override list() { return [1]; }
}
`,
}, ['GET /v1/pets/count', 'POST /v1/pets/login', 'DELETE /v1/pets/:id!', 'GET /v1/pets/feed', 'PATCH /v1/pets/:id!']);
reads('nest: middleware that asks for a sign-in, and modules put on a path', {
  ...NEST,
  'src/app.module.ts': `import { Module, NestModule, MiddlewareConsumer, UnauthorizedException } from '@nestjs/common';
import { RouterModule } from '@nestjs/core';
import { ShopModule } from './shop.module';
class SessionMiddleware { use(req, res, next) { if (!req.session?.user) throw new UnauthorizedException(); next(); } }
@Module({ imports: [ShopModule, RouterModule.register([{ path: 'shop', module: ShopModule }])] })
export class AppModule implements NestModule { configure(consumer: MiddlewareConsumer) { consumer.apply(SessionMiddleware).exclude('shop/items').forRoutes('*'); } }
`,
  'src/shop.module.ts': "import { Module } from '@nestjs/common';\nimport { Shop } from './c';\n@Module({ controllers: [Shop] })\nexport class ShopModule {}\n",
  'src/c.ts': "import { Controller, Get } from '@nestjs/common';\n@Controller()\nexport class Shop { @Get('items') items() {} @Get('orders') orders() {} }\n",
}, ['GET /shop/items', 'GET /shop/orders!']);
reads('nest: an app made in a function that is given the module', {
  ...NEST,
  'src/main.ts': "import { NestFactory } from '@nestjs/core';\nexport async function createApp(module) { const app = await NestFactory.create(module); app.setGlobalPrefix('api'); return app; }\n",
  'src/start.ts': "import { createApp } from './main';\nimport { AppModule } from './app.module';\ncreateApp(AppModule);\n",
  'src/app.module.ts': module('One'),
  'src/c.ts': "import { Controller, Get } from '@nestjs/common';\n@Controller('one')\nexport class One { @Get() x() {} }\n",
}, ['GET /api/one']);
reads('nest: a prefix that is not in the code leaves no address to ask', {
  ...NEST, 'src/app.module.ts': module('One'),
  'src/main.ts': "import { NestFactory } from '@nestjs/core';\nimport { AppModule } from './app.module';\nasync function bootstrap() { const app = await NestFactory.create(AppModule); app.setGlobalPrefix(app.get(Config).get('prefix')); }\nbootstrap();\n",
  'src/c.ts': "import { Controller, Get } from '@nestjs/common';\n@Controller('one')\nexport class One { @Get() x() {} }\n",
}, []);

{
  // Twins: what a guard mentions beside what it asks for.
  const guard = (body) => `import { Injectable, UnauthorizedException, ForbiddenException, HttpException } from '@nestjs/common';\nimport { timingSafeEqual } from 'node:crypto';\n@Injectable()\nexport class G { constructor(private jwt: JwtService, private config: ConfigService) {}\n  async canActivate(context) { const req = context.switchToHttp().getRequest(); ${body} }\n}\n`;
  const asks = (label, body, want, behind) => {
    const files = { ...NEST, 'src/app.module.ts': module('One'), 'src/g.ts': guard(body), 'src/c.ts': "import { Controller, Get, UseGuards } from '@nestjs/common';\nimport { G } from './g';\n@Controller()\nexport class One { @UseGuards(G) @Get('x') x() {} }\n" };
    const [r] = table(files);
    say(`nest: ${label}`, r?.signedIn === want && r.behind === behind, JSON.stringify(r));
  };
  asks('a session token verified with a secret asks who is calling', "const token = req.headers.authorization; try { req.user = await this.jwt.verifyAsync(token, { secret: this.config.get('JWT_SECRET') }); } catch { throw new UnauthorizedException(); } return true;", true);
  asks('a shared key asks for a key, and the door is not open', "const token = req.headers.authorization; if (token !== process.env.WORKER_SECRET) throw new UnauthorizedException(); return true;", false, 'key');
  asks('one that lets by whoever sends nothing does not', "const token = req.cookies.token; if (!token) return true; if (!(await this.jwt.verifyAsync(token))) throw new UnauthorizedException(); return true;", false);
  asks('the same without a name for it', "if (!req.headers.authorization) return true; if (!(await this.jwt.verifyAsync(req.headers.authorization))) throw new UnauthorizedException(); return true;", false);
  asks('the same taken apart', "const { cookies } = req; if (!cookies.sid) { return true; } if (!(await this.jwt.verifyAsync(cookies.sid))) throw new UnauthorizedException(); return true;", false);
  asks('the same through a helper', "const token = this.tokenOf(req); if (!token) return true; if (!(await this.jwt.verifyAsync(token))) throw new UnauthorizedException(); return true;", false);
  asks('one that lets by for a reason that was not read is named', "if (!(await this.rules.closed())) return true; if (!(await this.jwt.verifyAsync(req.headers.authorization))) throw new UnauthorizedException(); return true;", false, 'unread');
  asks('a helper called validateToken that compares a shared key asks for a key', "if (!this.validateToken(req.headers.authorization)) throw new UnauthorizedException(); return true; } validateToken(t) { return t === process.env.WORKER_TOKEN;", false, 'key');
  asks('a helper whose code is elsewhere is named and not believed', "const token = this.tokens.getToken(req); if (!(await this.tokens.check(token))) throw new UnauthorizedException(); return true;", false, 'unread');
  asks('a user id the sender names is not a sign-in', "const userId = req.headers['x-user-id']; if (!userId) throw new UnauthorizedException(); return true;", false, 'unread');
  asks('nor a user looked up by what the sender names', "const user = await this.users.byId(req.query.userId); if (!user) throw new UnauthorizedException(); return true;", false, 'unread');
  asks('nor one looked up in two steps', "const id = req.headers['x-user-id']; const user = await this.users.byId(id); if (!user) throw new UnauthorizedException(); return true;", false, 'unread');
  asks('nor one named by req.get()', "const user = await this.users.byId(req.get('x-user-id')); if (!user) throw new UnauthorizedException(); return true;", false, 'unread');
  asks('nor one put in a name declared before', "let id; id = req.headers['x-user-id']; const user = await this.users.byId(id); if (!user) throw new UnauthorizedException(); return true;", false, 'unread');
  asks('nor one behind a csrf token that was verified', "const ok = this.csrf.verifyToken(req.headers['x-csrf']); const user = await this.users.byId(req.headers['x-user-id'], ok); if (!user) throw new UnauthorizedException(); return true;", false, 'unread');
  asks('nor one looked up by a value nobody read', "const user = await this.users.byId(given); if (!user) throw new UnauthorizedException(); return true;", false, 'unread');
  asks('the user the request already carries is one', "const { user } = context.switchToHttp().getRequest(); if (!user) throw new UnauthorizedException(); return true;", true);
  asks('a header that is only called a session is no sign-in', "const id = req.headers['x-session-user']; if (!id) throw new UnauthorizedException(); return true;", false, 'unread');
  asks('a cookie that is verified is a sign-in', "const name = await this.auth.verify(req.cookies?.['sid']); if (!name) throw new UnauthorizedException(); return true;", true);
  asks('a csrf cookie that is verified is none', "if (!this.csrf.verify(req.cookies['xsrf'])) throw new UnauthorizedException(); return true;", false, 'unread');
  asks('nor a user taken from inside the body', "const { body: { user } } = req; if (!user) throw new UnauthorizedException(); return true;", false, 'unread');
  asks('nor one with a header to fall back on', "const data = (await this.sessions.jwtVerify(t)) ?? req.headers; const user = await this.users.byId(data.sub); if (!user) throw new UnauthorizedException(); return true;".replace('this.sessions.', 'this.keys.').replace('jwtVerify', 'verifySession'), false, 'unread');
  asks('something else may take the place of what was verified: in the same brackets', "if (!(await this.jwt.verifyAsync(t) || req.headers['x-user'])) throw new UnauthorizedException(); return true;", false, 'unread');
  asks('something else may take the place of what was verified: after a part of it', "const user = (await this.jwt.verifyAsync(t))?.sub ?? req.headers['x-user']; if (!user) throw new UnauthorizedException(); return true;", false, 'unread');
  asks('something else may take the place of what was verified: in a catch', "const user = await this.jwt.verifyAsync(t).catch(() => req.headers['x-user']); if (!user) throw new UnauthorizedException(); return true;", false, 'unread');
  asks('something else may take the place of what was verified: by its name', "const got = await this.jwt.verifyAsync(t); const user = got ?? req.headers; if (!user) throw new UnauthorizedException(); return true;", false, 'unread');
  asks('something else may take the place of what was verified: set later', "let user = await this.jwt.verifyAsync(t); if (!user) user = req.headers['x-user']; if (!user) throw new UnauthorizedException(); return true;", false, 'unread');
  asks('something else may take the place of what was verified: in a ternary', "const user = t ? await this.jwt.verifyAsync(t) : req.headers['x-user']; if (!user) throw new UnauthorizedException(); return true;", false, 'unread');
  asks('something else may take the place of what was verified: as a default', "const { user = req.headers['x-user'] } = req; if (!user) throw new UnauthorizedException(); return true;", false, 'unread');
  asks('something else may take the place of what was verified: by a name with its type', "const got: Claims | null = await this.jwt.verifyAsync(t); const user = got ?? req.headers; if (!user) throw new UnauthorizedException(); return true;", false, 'unread');
  asks('something else may take the place of what was verified: set later from what nobody read', "let user = await this.jwt.verifyAsync(t); user = fromSender(req); if (!user) throw new UnauthorizedException(); return true;", false, 'unread');
  asks('something else may take the place of what was verified: two names on', "const a = await this.jwt.verifyAsync(t); const b = a; const user = b ?? req.headers; if (!user) throw new UnauthorizedException(); return true;", false, 'unread');
  asks('something else may take the place of what was verified: another condition beside it', "if (!(await this.jwt.verifyAsync(t)) && !req.headers['x-internal']) throw new UnauthorizedException(); return true;", false, 'unread');
  asks('what was verified may be kept on the request', "try { req[KEY] = this.repo.verifyToken(req.cookies.t); return true; } catch { return false; }", true);
  asks('unless something else is kept there too', "req.user = await this.jwt.verifyAsync(t); if (!req.user) req.user = req.headers['x-user']; if (!req.user) throw new UnauthorizedException(); return true;", false, 'unread');
  asks('nor where it is put there with ??=', "req.user = await this.jwt.verifyAsync(t).catch(() => null); req.user ??= req.headers['x-user']; if (!req.user) throw new UnauthorizedException(); return true;", false, 'unread');
  asks('nor in a name with ||=', "let user = await this.jwt.verifyAsync(t); user ||= req.headers['x-user']; if (!user) throw new UnauthorizedException(); return true;", false, 'unread');
  asks('nor under a key that is worked out', "req[KEY] = await this.jwt.verifyAsync(t); if (!req[KEY]) req[KEY] = req.headers['x-user']; if (!req[KEY]) throw new UnauthorizedException(); return true;", false, 'unread');
  asks('nor under the same key in brackets', "req.user = await this.jwt.verifyAsync(t); if (!req.user) req['user'] = req.headers['x-user']; if (!req.user) throw new UnauthorizedException(); return true;", false, 'unread');
  asks('a catch that gives nothing changes nothing', "const user = await this.jwt.verifyAsync(req.headers.authorization).catch(() => null); if (!user) throw new UnauthorizedException(); return true;", true);
  asks('nor does a ternary whose other side is nothing', "const user = t ? await this.jwt.verifyAsync(t) : null; if (!user) throw new UnauthorizedException(); return true;", true);
  asks('a key that is verified and compared is a key', "const key = req.headers.authorization; if (!this.apiKeys.verify(req.headers.authorization) || !timingSafeEqual(key, process.env.API_SECRET)) throw new UnauthorizedException(); return true;", false, 'key');
  asks('a user behind a verified token is one', "const token = req.headers.authorization; const payload = await this.jwt.verifyAsync(token); const user = await this.users.byId(payload.sub); if (!user) throw new UnauthorizedException(); return true;", true);
  asks('a missing token taken straight from the request', "const token = tokenOf(context.switchToHttp().getRequest()); if (!token) return true; await this.jwt.verifyAsync(token).catch(() => { throw new UnauthorizedException(); }); return true;", false);
  asks('a missing token compared with undefined', "const token = req.cookies.token; if (token === undefined) return true; if (!(await this.jwt.verifyAsync(token))) throw new UnauthorizedException(); return true;", false);
  asks('a header that opens the door is named', "if (req.headers['x-internal']) return true; if (!(await this.jwt.verifyAsync(req.headers.authorization))) throw new UnauthorizedException(); return true;", false, 'unread');
  asks('a switch that turns it off is named', "if (!this.enabled) return true; if (!(await this.jwt.verifyAsync(req.headers.authorization))) throw new UnauthorizedException(); return true;", false, 'unread');
  asks('a session that is there lets by, and none is refused', "const session = await this.auth.getSession(req); if (session) return true; throw new UnauthorizedException();", true);
  asks('a puzzle for people is not a sign-in, and is named', "if (!(await this.captcha.verifyToken(req.headers['x-captcha-token']))) throw new UnauthorizedException(); return true;", false, 'unread');
  asks('one that refuses for a reason of its own is named', "if (this.config.get('closed')) throw new ForbiddenException(); return true;", false, 'unread');
  asks('one that only notes the user does not', "req.act = await this.acts.find(req.headers['x-act'], req.user); if (req.act?.gone) throw new ForbiddenException(); return true;", false, 'unread');
  asks('one that counts does not', "if (await this.hits.over(req.ip)) throw new HttpException('slow down', 429); return true;", false);
}
reads('nest: middleware whose exceptions were not read says nothing of who is signed in', {
  ...NEST,
  'src/app.module.ts': `import { Module, UnauthorizedException } from '@nestjs/common';
import { One } from './c';
class SessionMiddleware { use(req, res, next) { if (!req.session?.user) throw new UnauthorizedException(); next(); } }
@Module({ controllers: [One] })
export class AppModule { configure(consumer) { consumer.apply(SessionMiddleware).exclude(config.get('open')).forRoutes('*'); } }
`,
  'src/c.ts': "import { Controller, Get } from '@nestjs/common';\n@Controller('one')\nexport class One { @Get() x() {} }\n",
}, ['GET /one']);
{
  const began = Date.now();
  say('a rule with very many wildcards is answered at once', !matches('(.*)a'.repeat(400), `/${'a'.repeat(4000)}b`) && matches('/a/*rest', '/a/b/c') && matches('users/:id', '/users/7') && !matches('users/:id', '/users/7/x') && matches('/v1/(.*)', '/v1/x') && Date.now() - began < 5000, `${Date.now() - began} ms`);
  const list = (n) => (n ? `[${Array(9).fill(list(n - 1)).join(', ')}]` : "'/a'");
  const start = Date.now();
  reads('a list of lists that grows without end is not read, and ends', {
    'index.js': `${EXPRESS}import r from './r.js';\nconst A = ${list(2)};\nconst B = [A, A, A, A, A, A, A, A, A];\nconst C = [B, B, B, B, B, B, B, B, B];\nconst D = [C, C, C, C, C, C, C, C, C];\nconst E = [D, D, D, D, D, D, D, D, D];\napp.use([E, E, E, E, E, E, E, E, E], r);\napp.get('/b', ${END});\n`,
    'r.js': `import { Router } from 'express';\nconst r = Router();\nr.get('/x', ${END});\nexport default r;\n`,
  }, ['GET /b']);
  say('and soon', Date.now() - start < 5000, `${Date.now() - start} ms`);
}
{
  const open = "import express from 'express';\nconst app = express();\nimport r from './r.js';\napp.use('/v1', r);\napp.use('/v2', r);\n";
  const dir = join(ROOT, 'twice');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ dependencies: { express: '5.0.0' } }));
  writeFileSync(join(dir, 'index.js'), open);
  writeFileSync(join(dir, 'r.js'), "import { Router } from 'express';\nimport db from './db.js';\nconst r = Router();\nr.delete('/orders/:id', async (req, res) => { await db.query('delete from orders where id = $1', [req.params.id]); res.end(); });\nr.post('/login', (req, res) => { req.session.user = 1; res.end(); });\nexport default r;\n");
  const found = (publicRoutes) => {
    writeFileSync(join(dir, 'kerckhoffs.config.json'), JSON.stringify({ publicRoutes }));
    return scan(dir, { only: ['unauthenticated-write'] }).findings.filter((f) => f.check === 'unauthenticated-write').flatMap((f) => f.where.endpoints.map((e) => `${e.method} ${e.route}`)).filter((e) => e.startsWith('DELETE')).sort().join();
  };
  const both = 'DELETE /v1/orders/:id,DELETE /v2/orders/:id';
  say('a finding names each address its route answers at', found([]) === both, found([]));
  say('one address said to be public does not silence the other', found([{ route: 'DELETE /v1/orders/:id' }]) === both, found([{ route: 'DELETE /v1/orders/:id' }]));
  say('all of them said to be public does', found([{ route: 'DELETE /v1/orders/:id' }, { route: 'DELETE /v2/orders/:id' }]) === '', found([{ route: 'DELETE /v1/orders/:id' }, { route: 'DELETE /v2/orders/:id' }]));
}

// express-openapi, by the rules of openapi-framework 12.
const SET = (paths, doc, more = '') => `import express from 'express';\nimport { initialize } from 'express-openapi';\nimport { requireUser } from './auth.js';\nconst app = express();\ninitialize({ app, apiDoc: ${doc}, paths: ${paths}${more} });\n`;
const OPENAPI = {
  'package.json': '{"dependencies":{"express":"5","express-openapi":"12"}}',
  'src/auth.js': "export const requireUser = (req, res, next) => { if (!req.user) return res.status(401).end(); next(); };\nexport const loadUser = (req, res, next) => { if (!req.user) return next(); next(); };\n",
};
reads('openapi: a folder of modules, index files and parameters, tests left out', {
  ...OPENAPI,
  'src/index.js': SET("'./src/paths'", "{ swagger: '2.0', basePath: '/api', paths: {} }"),
  'src/paths/users/index.js': "import { requireUser, loadUser } from '../../auth.js';\nexport const GET = [loadUser, (req, res) => res.json([])];\nexport const POST = [requireUser, add];\nfunction add(req, res) { res.end(); }\nexport const helper = 1;\n",
  'src/paths/users/{id}.js': 'export function get(req, res) { res.end(); }\nconst del = (req, res) => res.end();\nexport { del };\n',
  'src/paths/users/{id}.test.js': 'export function put(req, res) { res.end(); }\n',
}, ['GET /api/users', 'POST /api/users!', 'GET /api/users/:id', 'DELETE /api/users/:id']);
reads('openapi: a list made with map, on an app another file mounts, and operations a function gives back', {
  ...OPENAPI,
  'src/index.js': "import express from 'express';\nimport api from './api';\nconst main = express();\nmain.use('/v1', api);\n",
  'src/api.ts': "import express from 'express';\nimport { initialize } from 'express-openapi';\nimport routes from './routes';\nimport doc from './doc';\nconst api = express();\ninitialize({ app: api, apiDoc: doc, paths: routes.map((r) => ({ path: `/${r}`, module: require(`./v1/${r}`) })) });\nexport default api;\n",
  'src/doc.ts': "const doc = { swagger: '2.0', basePath: '/' };\nexport default doc;\n",
  'src/routes.ts': "const routes = ['pets', 'pets/{petId}', 'ranks'];\nexport default routes;\n",
  'src/v1/pets/index.ts': "import { requireUser } from '../../auth';\nexport default function () {\n  const operations = { GET, POST: [requireUser, POST] };\n  async function GET(req, res) { res.end(); }\n  async function POST(req, res) { res.end(); }\n  return operations;\n}\n",
  'src/v1/pets/{petId}.ts': 'export default function () { return { DELETE: [DELETE] }; function DELETE(req, res) { res.end(); } }\n',
  'src/v1/ranks.ts': "import { rank } from '../make';\nexport default rank({ of: 'pets' });\n",
  'src/make.ts': "import { requireUser } from './auth';\nexport const rank = <T>(options: { of: string }) => () => {\n  const operations = { GET: [requireUser, GET] };\n  async function GET(req, res) { res.json(options.of); }\n  return operations;\n};\n",
}, ['GET /v1/pets', 'POST /v1/pets!', 'DELETE /v1/pets/:petId', 'GET /v1/ranks!']);
reads('openapi: security of the document, of one operation, and a scheme that lets strangers by', {
  ...OPENAPI,
  'src/index.js': SET("[{ path: '/a', module: a }, { path: '/b', module: b }, { path: '/c', module: c }]", "{ ...base, security: [{ Bearer: [] }] }", ", securityHandlers: { Bearer: async (req) => { if (!req.headers.authorization) throw new Error('no'); return true; }, Maybe: async (req) => check(req).catch(() => true) }").replace('const app', "import * as a from './a.js';\nimport * as b from './b.js';\nimport * as c from './c.js';\nimport { base } from './base.js';\nconst app"),
  'src/base.js': "export const base = { openapi: '3.0.0', servers: [{ url: 'http://localhost:1/x' }, { url: 'https://example.com/y/' }] };\n",
  'src/a.js': 'export const GET = (req, res) => res.end();\n',
  'src/b.js': 'export const GET = (req, res) => res.end();\nGET.apiDoc = { security: [] };\n',
  'src/c.js': 'export const GET = (req, res) => res.end();\nGET.apiDoc = { security: [{ Maybe: [] }] };\n',
}, ['GET /x/a!', 'GET /y/a!', 'GET /x/b', 'GET /y/b', 'GET /x/c', 'GET /y/c']);
reads('openapi: a user the sender names, security that was not read, and a document outside the project', {
  ...OPENAPI,
  'src/index.js': SET("[{ path: '/a', module: a }, { path: '/b', module: b }]", "{ swagger: '2.0', security: [{ Bearer: [] }] }", ", securityHandlers: { Bearer: async (req) => { if (!req.headers.authorization) throw new Error('no'); return true; } }").replace('const app', "import * as a from './a.js';\nimport * as b from './b.js';\nconst app"),
  'src/a.js': "import { docFor } from 'docs';\nexport const GET = [named, (req, res) => res.end()];\nfunction named(req, res, next) { const id = req.headers['x-user-id']; const user = users.get(id); if (!user) return res.status(401).end(); next(); }\nGET.apiDoc = { security: docFor('a') };\n",
  'src/b.js': "import { docFor } from 'docs';\nexport const GET = (req, res) => res.end();\nGET.apiDoc = { ...docFor('b') };\n",
  'out/package.json': '{"dependencies":{"express":"5","express-openapi":"12"}}',
  'out/index.js': SET("'./paths'", "load(readFileSync('../../api.yml', 'utf8'))"),
  'out/paths/c.js': 'export const get = (req, res) => res.end();\n',
}, ['GET /a', 'GET /b']);
reads('openapi: a document in a file of its own, and one whose servers the code sets', {
  ...OPENAPI,
  'api.yml': "swagger: '2.0'\ninfo:\n  title: x\nbasePath: /yaml\npaths: {}\n",
  'src/index.js': SET("'./src/paths'", "load(readFileSync('api.yml', 'utf8'))"),
  'src/paths/a.js': 'export const get = (req, res) => res.end();\n',
  'other/package.json': '{"dependencies":{"express":"5","express-openapi":"12"}}',
  'other/api.yml': "openapi: 3.0.0\nservers: []\n",
  'other/index.js': SET("'./paths'", 'doc()') + "function doc() { const d = load(readFileSync('api.yml', 'utf8')); d.servers = config.servers; return d; }\n",
  'other/paths/b.js': 'export const get = (req, res) => res.end();\n',
}, ['GET /yaml/a']);

{
  const names = Array.from({ length: 60 }, (_, i) => `const a${i} = await f(a${i + 1}, a${i + 1}, a${i + 2});`).join(' ');
  const began = Date.now();
  isUser(tokenize(`${names} const user = await f(a0);`), ['user']);
  say('nest: names made from each other end', Date.now() - began < 2000, `${Date.now() - began} ms`);
}

rmSync(ROOT, { recursive: true, force: true });
console.log(failed ? `routes-test: ${failed} failed` : `routes-test: ${n} passed`);
process.exit(failed ? 1 : 0);
