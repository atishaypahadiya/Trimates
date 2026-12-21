const lists = new Set(['/posts', '/search', '/orders', '/releases']);
require('node:http').createServer((req, res) => {
  const path = new URL(req.url, 'http://stub').pathname;
  const body = lists.has(path) ? [{ id: '1', title: 'One', author: 'a', tag: 'v1', notes: '' }] : { percent: 99.9, a: 'A' };
  res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(body));
}).listen(4010, '127.0.0.1');
