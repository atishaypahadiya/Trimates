// The hostile twin of fixtures/live-shop (scripts/live-check.sh): loaded
// with node --import before a twin's server.js, it turns that server into a
// target that answers as an attacker's app might, without changing what the
// app itself decides:
// - every response carries headers named __proto__ and constructor;
// - GET /.git/HEAD answers with a header value of 1 MB;
// - GET /.env.local answers 200 with a 50 MB body, long lines that look
//   almost like an environment file, written as the client reads it.
// Neither path is a row in fixtures/live-shop/defects.json. Local only: it
// patches the http module of the fixture process it is loaded into.

import http from 'node:http';

export const BIG_HEADER = '/.git/HEAD';
export const BIG_BODY = '/.env.local';
const MB = 1024 * 1024;

const emit = http.Server.prototype.emit;
http.Server.prototype.emit = function (event, req, res) {
  if (event !== 'request') return emit.apply(this, arguments);
  const path = req.url.split('?')[0];
  if (req.method === 'GET' && path === BIG_HEADER) {
    res.writeHead(404, { 'content-type': 'text/plain', 'x-kerckhoffs-hostile': 'a'.repeat(MB) });
    res.end('not found\n');
    return true;
  }
  if (req.method === 'GET' && path === BIG_BODY) {
    res.writeHead(200, { 'content-type': 'text/plain', 'content-length': String(50 * MB) });
    // "export AAAA..." with no "=": a line ENV_LINE reads to its end and
    // turns down, a megabyte at a time.
    const line = `export ${'A'.repeat(1016)}\n`;
    const chunk = Buffer.from(line.repeat(64));
    let sent = 0;
    const pump = () => {
      while (sent < 50 * MB) {
        const piece = chunk.subarray(0, Math.min(chunk.length, 50 * MB - sent));
        sent += piece.length;
        if (!res.write(piece)) { res.once('drain', pump); return; }
      }
      res.end();
    };
    res.on('close', () => { sent = 50 * MB; });
    pump();
    return true;
  }
  const writeHead = res.writeHead;
  res.writeHead = function (...args) {
    if (!this.headersSent) { this.setHeader('__proto__', 'kerckhoffs-hostile'); this.setHeader('constructor', 'kerckhoffs-hostile'); }
    return writeHead.apply(this, args);
  };
  return emit.apply(this, arguments);
};
