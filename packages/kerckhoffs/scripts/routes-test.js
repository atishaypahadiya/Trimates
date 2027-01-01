// Which routes are read from a project's code: each one it serves, at the
// address it answers on, and nothing it only asks somebody else for. Every
// case names both what must be there and that nothing else is.

import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { scan } from '../bin/kerckhoffs.js';
import { routeTable } from '../checks/live.js';
import { matches } from '../lib/nest.js';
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
  asks('a token taken out by a pattern and looked up by its hash is a sign-in', `const m = /^Bearer (.+)$/.exec(req.headers.authorization); const row = m?.[1] ? await this.tokens.findByHash(createHash('sha256').update(m[1]).digest('hex')) : null; if (!row) throw new UnauthorizedException(); return true;`, true);
  asks('a user id taken out by a pattern is none', "const m = /^User (.+)$/.exec(req.headers.authorization); const row = m?.[1] ? await this.users.byId(m[1]) : null; if (!row) throw new UnauthorizedException(); return true;", false, 'unread');
  const checked = (id) => `const [, t] = /^Bearer (.+)$/.exec(req.headers.authorization ?? '') ?? []; const c = t ? await this.check(t) : null; switch (c?.status) { case 'valid': { const user = await this.users.byId(c.userId); if (!user) throw new ForbiddenException(); return true; } case undefined: case 'invalid': throw new UnauthorizedException(); default: { const never = c; return never; } } } async check(token) { const claims = shape.safeParse(${id}); if (!claims.success) return { status: 'invalid' }; return { status: 'valid', userId: claims.data.sub }; } async open(token) { try { const v = await jwtVerify(token, this.keys); return v.payload; } catch { return null; }`;
  asks('a token whose claims fit a schema once it was verified is a sign-in', checked('await this.open(token)'), true);
  asks('claims that were only read out of it are none', checked('decodeJwt(token)'), false, 'unread');
  asks('one that only asks for the shape of a header is none', "if (!/^Bearer .+/.test(req.headers.authorization)) throw new UnauthorizedException(); return true;", false, 'unread');
  const either = (more) => `const t = req.headers.authorization; if (t) { const row = await this.jwt.verifyAsync(t); if (row) req.authType = 'token'; } ${more} if (!req.authType) throw new UnauthorizedException(); return true;`;
  asks('a mark it sets itself once somebody is verified is a sign-in', either(''), true);
  asks('not where it sets the mark for whoever names themselves', either("if (req.headers['x-user']) req.authType = 'user';"), false, 'unread');
  {
    const files = { ...NEST, 'src/app.module.ts': module('One'), 'src/g.ts': guard(either('')), 'src/c.ts': "import { Controller, Get, UseGuards } from '@nestjs/common';\nimport { G } from './g';\n@Controller()\nexport class One { @UseGuards(G) @Get('x') x() {} }\n", 'src/early.ts': "export const early = (req, res, next) => { req.authType = 'guest'; next(); };\n" };
    const [r] = table(files);
    say('nest: nor where another file sets that mark too', r?.signedIn === false && r.behind === 'unread', JSON.stringify(r));
  }
  asks('one that only looks at writes lets a read by', "if (['GET', 'HEAD'].includes(req.method)) return true; if (!(await this.jwt.verifyAsync(req.headers.authorization))) throw new UnauthorizedException(); return true;", false);
  asks('and one that only looks at reads does not', "if (['POST', 'PUT'].includes(req.method)) return true; if (!(await this.jwt.verifyAsync(req.headers.authorization))) throw new UnauthorizedException(); return true;", true);
  for (const [label, check, want, behind] of [['its sign-in', "if (!(await this.jwt.verifyAsync(req.headers.authorization))) throw new UnauthorizedException(); return this.also(req);", true], ['the way it lets by', "return this.also(req) || Boolean(await this.jwt.verifyAsync(req.headers.authorization));", false]]) {
    const files = { ...NEST, 'src/app.module.ts': module('One'), 'src/base.ts': guard(`${check} } also(req) { return true;`).replace('class G', 'class Base'), 'src/g.ts': "import { Base } from './base';\nexport class G extends Base { name() { return 'g'; } }\n", 'src/c.ts': "import { Controller, Get, UseGuards } from '@nestjs/common';\nimport { G } from './g';\n@Controller()\nexport class One { @UseGuards(G) @Get('x') x() {} }\n" };
    const [r] = table(files);
    say(`nest: a guard made from another has ${label}, with the methods of that one`, r?.signedIn === want && r.behind === behind, JSON.stringify(r));
  }
  asks('one that only notes the user does not', "req.act = await this.acts.find(req.headers['x-act'], req.user); if (req.act?.gone) throw new ForbiddenException(); return true;", false, 'unread');
  asks('a token that is only looked at when it is sent', "const token = req.headers.authorization; if (token) { try { req.user = await this.jwt.verifyAsync(token); } catch { throw new UnauthorizedException(); } } return true;", false);
  asks('a word in the log before the way out', "const token = req.headers.authorization; if (!token) { console.log('guest'); return true; } try { req.user = await this.jwt.verifyAsync(token); } catch { throw new UnauthorizedException(); } return true;", false);
  asks('the same in a ternary', "const token = req.headers.authorization; return token ? !!(await this.jwt.verifyAsync(token)) : true;", false);
  asks('a guest made in the other half', "const token = req.headers.authorization; if (token) { try { req.user = await this.jwt.verifyAsync(token); } catch { throw new UnauthorizedException(); } } else { req.user = { guest: true }; } return true;", false);
  asks('a header beside the call, before it', "const token = req.headers.authorization; return req.headers['x-internal'] === '1' || Boolean(await this.jwt.verifyAsync(token));", false, 'unread');
  asks('a token that is read and never verified', "const token = req.headers.authorization; const user = this.jwt.decode(token); if (!user) throw new UnauthorizedException(); return true;", false, 'unread');
  asks('a session, which every visitor has', "if (!req.session) throw new UnauthorizedException(); return true;", false);
  asks('the user of that session is one', "if (!req.session.user) throw new UnauthorizedException(); return true;", true);
  asks('a call that throws by itself', "const token = req.headers.authorization; req.user = await this.jwt.verifyAsync(token); return true;", true);
  asks('one of a package, which may', "await this.auth.protect(req); return true;", false, 'unread');
  asks('a promise that settles elsewhere', "return new Promise((yes, no) => { this.store.get(req.cookies.sid, (e, s) => (s ? yes(true) : no(e))); });", false, 'unread');
  asks('a mark it asks for that the route has not', "const needs = this.reflector.get('needsLogin', context.getHandler()); if (needs && !req.user) throw new UnauthorizedException(); return true;", false);
  asks('the same, where the mark is missing', "const roles = this.reflector.get('roles', context.getHandler()); if (roles === undefined) return true; if (!req.user) throw new UnauthorizedException(); return true;", false);
  asks('one that counts does not', "if (await this.hits.over(req.ip)) throw new HttpException('slow down', 429); return true;", false);
}
{
  const GUARD = "import { UnauthorizedException } from '@nestjs/common';\nimport { AuthGuard } from '@nestjs/passport';\nexport class G { canActivate(context) { if (!context.switchToHttp().getRequest().user) throw new UnauthorizedException(); return true; } }\n";
  const main = (inner, more = '') => `import { NestFactory } from '@nestjs/core';\nimport { AppModule } from './app.module';\nimport { G } from './g';\n${more}async function start() { const app = await NestFactory.create(AppModule); ${inner} await app.listen(3000); }\nstart();\n`;
  const ONE = "import { Controller, Get, UseGuards } from '@nestjs/common';\nimport { G } from './g';\n@Controller()\nexport class One { @Get('x') x() {} }\n";
  const app = { ...NEST, 'src/app.module.ts': module('One'), 'src/g.ts': GUARD, 'src/c.ts': ONE };
  const guarded = (cls) => ({ ...app, 'src/g.ts': `import { AuthGuard } from '@nestjs/passport';\nexport class G extends AuthGuard('jwt') { ${cls} }\n`, 'src/c.ts': ONE.replace("@Get('x')", "@UseGuards(G) @Get('x')") });
  reads('nest: passport turns a stranger away', guarded('handleRequest(err, user, info) { console.log(info); return super.handleRequest(err, user, info); }'), ['GET /x!']);
  reads('nest: until its handler throws for an error alone', guarded('handleRequest(err, user) { if (err) throw err; return user; }'), ['GET /x']);
  reads('nest: or its no is caught', guarded('async canActivate(context) { try { return await super.canActivate(context); } catch { return true; } }'), ['GET /x']);
  reads('nest: a guard on the class a controller extends', { ...app, 'src/c.ts': ONE.replace("@Controller()\nexport class One", '@UseGuards(G)\nclass Base {}\n@Controller()\nexport class One extends Base') }, ['GET /x!']);
  reads('nest: a guard for the whole app', { ...app, 'src/main.ts': main('app.useGlobalGuards(new G());') }, ['GET /x!']);
  reads('nest: is not said to stand there where it is set in some cases only', { ...app, 'src/main.ts': main('if (process.env.AUTH) app.useGlobalGuards(new G());') }, ['GET /x']);
  reads('nest: nor where another app that serves the same has none', { ...app, 'src/main.ts': main('app.useGlobalGuards(new G());'), 'src/second.ts': main('') }, ['GET /x']);
  reads('nest: but one that never listens says nothing against it', { ...app, 'src/main.ts': main('app.useGlobalGuards(new G());'), 'src/docs.ts': main('').replace('await app.listen(3000);', '') }, ['GET /x!']);
  reads('nest: what one app of a file is set to is not the other\'s', {
    ...app,
    'src/main.ts': main("const back = await NestFactory.create(BackModule); back.setGlobalPrefix('back'); back.useGlobalGuards(new G()); await back.listen(3001);", "import { BackModule } from './back.module';\n"),
    'src/back.module.ts': module('Two').replace("'./c'", "'./two'").replace('AppModule', 'BackModule'),
    'src/two.ts': "import { Controller, Get } from '@nestjs/common';\n@Controller()\nexport class Two { @Get('y') y() {} }\n",
  }, ['GET /x', 'GET /back/y!']);
  const twice = (inner) => ({ ...app, 'src/main.ts': main('app.setGlobalPrefix(\'api\');').replace('async function start() {', `async function start() { const first = await NestFactory.create(AppModule); const level = first.get('level'); ${inner}`) });
  reads('nest: an app made for its settings and closed again serves nobody', twice('await first.close();'), ['GET /api/x']);
  reads('nest: one that listens before it is closed does', twice('await first.listen(3001); await first.close();'), ['GET /x', 'GET /api/x']);
  reads('nest: and one that is handed on may', twice('await serve(first); await first.close();'), ['GET /x', 'GET /api/x']);
  const before = (body) => ({ ...app, 'src/app.module.ts': module('One').replace('AppModule {}', "AppModule { configure(consumer) { consumer.apply(who).forRoutes('*'); } }\nimport { who } from './who';"), 'src/who.ts': `export function who(req, res, next) { ${body} }\n` });
  reads('nest: a function put in front of the routes', before('if (!req.user) return res.status(401).end(); next();'), ['GET /x!']);
  reads('nest: lets by whoever sends nothing', before("if (!req.headers.authorization) return next(); if (!verifyToken(req.headers.authorization)) return res.status(401).end(); next();"), ['GET /x']);
  reads('nest: and one given to the app itself', { ...app, 'src/main.ts': main('app.use(who);', "import { who } from './who';\n"), 'src/who.ts': 'export const who = (req, res, next) => { if (!req.user) return res.status(401).end(); next(); };\n' }, ['GET /x!']);
  reads('nest: a list of controllers in a static method that nothing calls', { ...app, 'src/app.module.ts': module('One').replace('AppModule {}', "AppModule { static forTest() { return { module: AppModule, controllers: [Debug] }; } }\nimport { Debug } from './debug';"), 'src/debug.ts': "import { Controller, Get } from '@nestjs/common';\n@Controller('debug')\nexport class Debug { @Get() x() {} }\n" }, ['GET /x']);
  const began = Date.now();
  const names = Array.from({ length: 60 }, (_, i) => `const a${i} = await f(a${i + 1}, a${i + 1}, a${i + 2});`).join(' ');
  reads('nest: a guard with ways past counting is not read', { ...guarded(''), 'src/g.ts': `export class G { async canActivate(context) { ${names} ${Array.from({ length: 60 }, (_, i) => `if (a${i}) await f(a${i});`).join(' ')} return a0; } }\n` }, ['GET /x']);
  const many = (name, n) => Array(10).fill(`${name}${n}()`).join(', ');
  reads('nest: nor decorators made of decorators without end', { ...app, 'src/d.ts': `import { applyDecorators } from '@nestjs/common';\n${Array.from({ length: 9 }, (_, i) => `export const D${i} = () => applyDecorators(${many('D', i + 1)});`).join('\n')}\nexport const D9 = () => applyDecorators();\n`, 'src/c.ts': ONE.replace("@Get('x') x", "@Get('x') x").replace("export class One {", "export class One { @D0() @Get('y') y() {}").replace("import { G }", "import { D0 } from './d';\nimport { G }") }, ['GET /x', 'GET /y']);
  say('nest: and soon', Date.now() - began < 5000, `${Date.now() - began} ms`);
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

{
  const R = `import { Router } from 'express';\nconst r = Router();\nr.get('/x', ${END});\nexport default r;\n`;
  reads('a layer in front of a router, by what it does and not its name', {
    'index.js': `${EXPRESS}import r from './r.js';\nimport { requireAuth, authenticate } from './who.js';\napp.use('/a', requireAuth, r);\napp.use('/b', authenticate, r);\napp.use('/c', optionalAuth, r);\n`,
    'r.js': R,
    'who.js': 'export const requireAuth = (req, res, next) => { if (!req.user) return res.status(401).end(); next(); };\nexport const authenticate = (req, res, next) => { if (!req.headers.authorization) return next(); if (!verifyToken(req.headers.authorization)) return res.status(401).end(); next(); };\n',
  }, ['GET /a/x!', 'GET /b/x', 'GET /c/x']);
  reads('a route put on what a function is given, whatever it is called', {
    'index.js': `${EXPRESS}import add from './add.js';\nadd(app);\n`,
    'add.js': "const login = async (req, res) => res.end();\nexport default (http) => { http.post('/login', login); http.post('/remote', payload); };\n",
  }, ['POST /login']);
  const began = Date.now();
  table({ 'index.js': `${EXPRESS}import { Router } from 'express';\n${Array.from({ length: 9 }, (_, i) => `const r${i} = Router();`).join('\n')}\napp.use('/a', r0);\n${Array.from({ length: 8 }, (_, i) => Array.from({ length: 12 }, (_x, k) => `r${i}.use('/p${k}', r${i + 1});`).join('\n')).join('\n')}\nr8.get('/x', ${END});\n` });
  say('routers mounted in each other many times over end soon', Date.now() - began < 10_000, `${Date.now() - began} ms`);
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
  'src/index.js': SET("[{ path: '/a', module: a }, { path: '/b', module: b }, { path: '/c', module: c }]", "{ ...base, security: [{ Bearer: [] }] }", ", securityHandlers: { Bearer: async (req) => { if (!verifyToken(req.headers.authorization)) throw new Error('no'); return true; }, Maybe: async (req) => check(req).catch(() => true) }").replace('const app', "import * as a from './a.js';\nimport * as b from './b.js';\nimport * as c from './c.js';\nimport { base } from './base.js';\nconst app"),
  'src/base.js': "export const base = { openapi: '3.0.0', servers: [{ url: 'http://localhost:1/x' }, { url: 'https://example.com/y/' }] };\n",
  'src/a.js': 'export const GET = (req, res) => res.end();\n',
  'src/b.js': 'export const GET = (req, res) => res.end();\nGET.apiDoc = { security: [] };\n',
  'src/c.js': 'export const GET = (req, res) => res.end();\nGET.apiDoc = { security: [{ Maybe: [] }] };\n',
}, ['GET /x/a!', 'GET /y/a!', 'GET /x/b', 'GET /y/b', 'GET /x/c', 'GET /y/c']);
reads('openapi: a scheme that lets by whoever sends nothing, and paths that are left off', {
  ...OPENAPI,
  'src/index.js': SET("'./src/paths'", "{ swagger: '2.0', security: [{ Bearer: [] }], paths: {} }", ", pathsIgnore: /ignored/, securityHandlers: { Bearer(req) { if (!req.headers.authorization) return true; if (!verifyToken(req.headers.authorization)) throw new Error('no'); return true; } }"),
  'src/paths/a.js': 'export const get = (req, res) => res.end();\n',
  'src/paths/ignored/b.js': 'export const get = (req, res) => res.end();\n',
}, ['GET /a']);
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

rmSync(ROOT, { recursive: true, force: true });
console.log(failed ? `routes-test: ${failed} failed` : `routes-test: ${n} passed`);
process.exit(failed ? 1 : 0);
