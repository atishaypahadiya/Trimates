import cluster from 'node:cluster';
import { createServer } from 'node:http';
import { fail, routesOf, sleep, socketOn } from './frame.mjs';

const turns = process.env.TURNS?.split(' ');
let turn = 0;

function serve(trap, closed) {
  const { routes, sessions, sockets } = routesOf(trap, closed);
  const table = Object.entries(routes).map(([name, run]) => { const [method, path] = name.split(' '); return { method, re: new RegExp(`^${path.replace(/:\w+/g, '([^/]+)')}$`), run }; });
  const find = (method, path) => table.find((r) => r.method === method && r.re.test(path)) ?? fail(404, 'not found');
  const server = createServer(async (req, res) => {
    const say = (status, json, headers = {}) => res.writeHead(status, { 'content-type': 'application/json', ...headers }).end(JSON.stringify(json));
    try {
      const url = new URL(req.url, 'http://x');
      let text = '';
      for await (const chunk of req) text += chunk;
      if (process.env.SLOW || process.env.STEADY) await sleep(Number(process.env.STEADY ?? 0) + Math.random() * Number(process.env.SLOW ?? 0));
      // A machine that is busy just when it is the turn of one of them: TURNS is the path, and a wait for each request to it.
      if (turns && url.pathname === turns[0]) await sleep(Number(turns[1].split(',')[turn++] ?? 0));
      const route = find(req.method, url.pathname);
      const [id, sub] = route.re.exec(url.pathname).slice(1).map(decodeURIComponent);
      // Whoever takes me from it has asked for somebody signed in.
      const answer = await route.run({ req, res, id, sub, query: url.searchParams, body: !text ? {} : /urlencoded/.test(req.headers['content-type']) ? Object.fromEntries(new URLSearchParams(text)) : JSON.parse(text), get me() { return sessions.get(req.headers.authorization?.slice(7)) ?? fail(401, 'sign in first'); } });
      if (answer) say(...answer);
    } catch (error) {
      say(error.status ?? 500, { error: error.status ? error.message : 'server error' });
    }
  }).listen(Number(process.env.PORT), '127.0.0.1');
  server.on('upgrade', (req, wire) => {
    wire.on('error', () => {});
    try {
      const url = new URL(req.url, 'http://x');
      const accept = (more) => { const ws = Object.assign(socketOn(req, wire), more); sockets.push(ws); return ws; };
      find('OPEN', url.pathname).run({ query: url.searchParams, accept, get me() { return sessions.get(url.searchParams.get('token')) ?? fail(401, 'sign in first'); } });
    } catch (error) {
      wire.end(`HTTP/1.1 ${error.status ?? 500} No\r\nContent-Length: 0\r\n\r\n`);
    }
  });
}

const [, , file, name, closed] = process.argv;
const trap = (await import(file)).traps[name];
if (trap.workers && cluster.isPrimary) {
  for (let i = 0; i < trap.workers; i++) cluster.fork();
  cluster.on('exit', () => cluster.fork());
} else serve(trap, closed === 'closed');
