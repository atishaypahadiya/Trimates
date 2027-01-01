// Whether name.get('/path', x) puts a route on an app or asks another server
// for something. The two are written the same way: a page that posts to the
// app's own API would else be listed as a second app, at addresses this one
// may not have.

import { closing, isName, isPunct } from './js.js';
import { follower } from './follow.js';

const APPS = /^(?:express|Express|polka|restana|connect|createServer|createApp)$/;
const ROUTERS = /Router$/;
export const isRouterValue = (name) => APPS.test(name) || ROUTERS.test(name);
const CLIENTS = /^(?:axios|ky|got|ofetch|undici|superagent|supertest|request|needle|wretch|chai|light-my-request)$/;
const MAKES_CLIENT = /^(?:agent|extend)$|Client$|^Axios$/;
const APPISH = /^(?:app|server|router|routes?|express)$|(?:App|Router|Server|Routes)$/;
const CLIENTISH = /axios|http|client|fetch|request|agent|backend|service|gateway$/i;
const USED = ['then', 'catch', 'subscribe', 'pipe', 'json', 'data', 'body', 'expect', 'set', 'send', 'toPromise'];

// What a value is made by: 'app', 'router', 'client' or null.
export function madeBy({ ctx, ext, range }) {
  if (ext) return CLIENTS.test(ext) ? 'client' : null;
  if (!range) return null;
  const { tokens } = ctx;
  let [a, b] = range;
  while (a < b && (isName(tokens[a], ['await', 'new']) || isPunct(tokens[a], '('))) a++;
  // require('express')() and require('express').Router()
  if (isName(tokens[a], 'require') && tokens[a + 2]?.type === 'str' && isPunct(tokens[a + 3], ')')) {
    if (isPunct(tokens[a + 4], '(')) return APPS.test(tokens[a + 2].value) ? 'app' : null;
    if (!isPunct(tokens[a + 4], '.')) return null;
    a += 5;
  }
  const chain = [];
  for (let k = a; tokens[k]?.type === 'name' && k <= b; k += 2) { chain.push(tokens[k].value); if (!isPunct(tokens[k + 1], '.')) break; }
  if (!chain.length || !['(', '<'].some((p) => isPunct(tokens[a + chain.length * 2 - 1], p))) return null;
  // import e, { Router as Routes } from 'express'
  const from = ctx.links?.imports.get(chain[0]);
  if (from && chain.length === 1 && APPS.test(from.spec)) return ROUTERS.test(from.name) ? 'router' : ['default', '*'].includes(from.name) ? 'app' : null;
  if (CLIENTS.test(chain[0]) || MAKES_CLIENT.test(chain.at(-1))) return 'client';
  return APPS.test(chain.at(-1)) ? 'app' : ROUTERS.test(chain.at(-1)) ? 'router' : null;
}

const define = (home, name) => { const follow = follower(home.root); const ctx = follow.at(home.file); return ctx && follow.define(ctx, name); };

// i: the token of the name before the dot. args: the token ranges of what the
// call is given. handler: whether the last of them is a function written there.
export function registers(tokens, i, args, handler, home) {
  const name = tokens[i].value;
  const held = isPunct(tokens[i - 1], '.') || isPunct(tokens[i - 1], '?.');
  const def = held || !home ? null : define(home, name);
  const made = def ? madeBy(def) : null;
  if (made === 'client') return false;
  if (made || handler) return true;
  const [a, b] = args.at(-1);
  if (['str', 'tpl', 'num'].includes(tokens[a].type) || isPunct(tokens[a], '{') || isName(tokens[a], ['await', 'new', 'null', 'undefined', 'true', 'false'])) return false;
  // http.post('/login', login) with login = (req, res) => ..., where http is
  // what the function was given: a client is sent data, never a function.
  const answers = a === b && tokens[a].type === 'name' && home ? define(home, tokens[a].value) : null;
  const at = answers?.range ? answers.ctx.tokens.slice(answers.range[0], answers.range[0] + 3).filter((t) => !isName(t, 'async')) : [];
  if (isPunct(at[0], '(') && isName(at[1], ['req', '_req', 'request', '_request'])) return true;
  if (name === 'this' || !APPISH.test(name) && CLIENTISH.test(name)) return false;
  if (APPISH.test(name)) return true;
  const end = closing(tokens, i + 3);
  if ((isPunct(tokens[end + 1], '.') || isPunct(tokens[end + 1], '?.')) && isName(tokens[end + 2], USED)) return false;
  if (isName(tokens[held ? i - 3 : i - 1], ['await', 'return'])) return false;
  // A plain name that the file neither makes a function of nor brings in is
  // something this function was given: data to send, not what answers.
  if (a !== b || !home) return true;
  const last = define(home, tokens[a].value);
  return !!last && (!last.range || !['{', '['].some((p) => isPunct(last.ctx.tokens[last.range[0]], p)));
}
