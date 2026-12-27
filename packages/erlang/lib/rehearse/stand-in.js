// Answers in place of every service the app calls. A host it has no answer
// for is refused inside the app (inside.js) and never gets here.

import { createServer } from 'node:http';

export async function standIn(answers = {}) {
  const calls = new Map();
  const server = createServer((req, res) => {
    const name = String(req.headers['x-erlang-host'] ?? '');
    const a = answers[name] ?? answers[name.replace(/:\d+$/, '')];
    calls.set(name, (calls.get(name) ?? 0) + 1);
    req.resume();
    req.on('end', () => setTimeout(() => {
      res.writeHead(a?.status ?? (a ? 200 : 404), { 'content-type': 'application/json' });
      res.end(JSON.stringify(a?.body ?? {}));
    }, a?.delayMs ?? 0));
  });
  await new Promise((ok, no) => { server.once('error', no); server.listen(0, '127.0.0.1', ok); });
  return {
    port: server.address().port,
    hosts: Object.keys(answers),
    calls: () => Object.fromEntries(calls),
    stop: () => { server.closeAllConnections(); return new Promise((ok) => server.close(ok)); },
  };
}
