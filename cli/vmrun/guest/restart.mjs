// A claim about how the app starts, tried by starting it again in the same VM:
//   node restart.mjs <recipe.live.json> <.env-used> <socket>
// Only root can start the app's unit, and what sends a plan's requests is not root: it says over a socket which part of
// which plan, and never a setting or a command. What to start with is read here, from root's own copy of the plans.
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, readFileSync } from 'node:fs';
import { connect, createServer } from 'node:net';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { answer, complaints, devVars, holding, missingNames, start, strongValue, weakens } from './start.mjs';

export const SOCKET = '/run/trimates/again';
const WAIT_MS = 60_000;
// One request the app holds open can outlast the wait by its own limit.
const REPLY_MS = 100_000;
const UNIT = 'trimates-app';
const NAME = /^[A-Z][A-Z0-9_]{1,63}$/;
const VALUE = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,63}$/;
const NOT_THE_APPS = /^(?:PORT|HOST|HOSTNAME|PATH|HOME|USER|SHELL|ENV|IFS|CI|NODE_\w+|LD_\w+|BASH\w*|NPM_\w+)$/;
// Read when the pages are built, and no more when the app starts.
const BUILT_IN = /^(?:NEXT_PUBLIC|NUXT_PUBLIC|EXPO_PUBLIC|PUBLIC|VITE|REACT_APP|GATSBY)_/;
const SECRET = /(?:KEY|SECRET|TOKEN|PASSWORD|PASS|SALT)$/;

// Why the app may not be started so, or undefined. A secret may be left out, as all that is asked then is whether the
// app starts; a switch of a protection may not, whatever is asked.
export function mayChange(name, value) {
  if (!NAME.test(name) || (value !== null && !(typeof value === 'string' && VALUE.test(value)))) return `${String(name).slice(0, 40)} is a setting's name, with null to leave it out or one plain value`;
  if (NOT_THE_APPS.test(name)) return `${name} is not the app's alone, or its other values turn protections off`;
  if (BUILT_IN.test(name)) return `${name} is read when the app is built, and starting it again changes nothing`;
  if ((strongValue(name) !== undefined && !SECRET.test(name)) || (value !== null && weakens(name, value))) return `${name} may turn a protection off, which no copy is started with`;
  return undefined;
}

export const KINDS = {
  starts: { steps: ['still'], may: ['want'] },
  again: { steps: ['list'], may: ['add', 'has', 'at'] },
};
export const isRestart = (part) => Object.hasOwn(KINDS, part.kind);

export function checkRestart(part, by, where, { no, plain, pointer, text }) {
  const { ask } = part;
  if (part.kind !== 'starts' && part.with !== undefined) no(`${where}: only starts has with`);
  if (part.kind === 'starts') {
    const change = plain(part.with) ? Object.entries(part.with) : [];
    if (change.length !== 1) no(`${where}: with holds one setting, as {"NAME": null} to leave it out`);
    const why = mayChange(...change[0]);
    if (why) no(`${where}: ${why}`);
    if (!['starts', 'stops'].includes(ask.want)) no(`${where}: want is starts or stops, as the claim says the app does then`);
    const still = by.get(ask.still);
    // Who had signed in may be forgotten by an app that was started again.
    if (part.steps.length !== 1 || still.by !== 'nobody' || !still.send.startsWith('GET ')) no(`${where}: its one step is a GET by nobody`);
  }
  if (part.kind === 'again') {
    if (!by.get(ask.list).send.startsWith('GET ')) no(`${where}: list is a GET`);
    if (ask.at !== undefined && !pointer.test(ask.at)) no(`${where}: at is where the list stands in the answer, such as /data`);
    if (typeof ask.has !== 'string' || ask.has.length < 2 || ask.has.length > 200 || /[{}]/.test(ask.has)) no(`${where}: has is a short text that what each start adds holds`);
    if (ask.add !== undefined) {
      const add = by.get(ask.add) ?? no(`${where}: add names no step`);
      if (!add.send.startsWith('POST ') || !text(add).includes('{mark}') || text(add).includes(ask.has)) no(`${where}: add is a POST that writes {mark} and not what has says`);
    }
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const alike = (r) => r.status > 0 && r.status < 500 && r.status !== 429;
export const JUDGE = {
  // Never held: that an app ends without a setting can be what its makers want, and so can that it starts.
  async starts({ ask, step, go, need, none, restart, copy, listens }) {
    const still = step('still');
    const before = await go(still);
    need(alike(before), `the app as it was answered ${before.status || 'nothing'}`);
    const turned = await restart('with');
    let there;
    let socket;
    let other = false;
    let ended = turned.state === 'exited';
    if (turned.state === 'up') {
      there = await go(still);
      socket = copy.socket(copy.url);
      // A database that is not found is given up on after 30 s, and the app ends only then.
      await sleep(copy.settleMs);
      ended = !(await listens(copy.url));
      other = !ended && copy.socket(copy.url) !== socket;
      if (!ended) there = await go(still);
    }
    const back = await restart('was');
    need(back.state === 'up' && (await go(still)).status === before.status, 'the app did not start again as it had been either');
    if (turned.given) none('setting', 'a file of the copy, or its start command, gives that setting all the same');
    const facts = { stopped: ended, ...(turned.named ? { named: true } : {}) };
    if (ended) {
      need(turned.changed, 'the copy had been started so before, and had not ended');
      if (ask.want === 'stops') return { state: 'seen', facts: { ...facts, shown: true } };
      // It may have ended for what the VM lacks, as a server at the address the app falls back on.
      need(turned.named, 'the app ended, and its log does not say that this setting was why');
      return { state: 'refuted', facts };
    }
    need(!other, 'something started the app again while it was watched');
    need(turned.state === 'up', 'the app neither answered nor ended');
    need(there.status === before.status, `the app answered ${there.status || 'nothing'} where it had answered ${before.status}`);
    return ask.want === 'starts' ? { state: 'seen', facts: { ...facts, shown: true } } : { state: 'refuted', facts };
  },

  // Never held: a list of the app's own starts grows with each, and is meant to.
  async again({ ask, step, by, go, need, prepare, words, restart, ok, json, at, newMark }) {
    const add = ask.add === undefined ? undefined : by.get(ask.add);
    const what = JSON.stringify(ask.has).slice(1, -1);
    const look = async () => {
      const r = await go(step('list'));
      const list = ask.at === undefined ? json(r) : at(json(r), ask.at);
      need(ok(r) && Array.isArray(list), 'the answer holds no list there');
      const items = list.map((x) => JSON.stringify(x));
      return { n: items.filter((x) => x.includes(what)).length, holds: (mark) => items.some((x) => x.includes(mark)) };
    };
    const put = async () => {
      const mark = newMark();
      words.set('mark', mark);
      need(ok(await go(add)), 'the request that adds one did not work');
      need((await look()).holds(mark), 'what is added does not show in the list');
      return mark;
    };
    const again = async () => {
      const r = await restart('was');
      need(r.state === 'up', 'the app did not start again');
      return r;
    };
    await prepare();
    const mark = add && (await put());
    const n0 = (await look()).n;
    need(n0 > 0, 'the list does not show what the first start is said to have added');
    const { ms = 0 } = await again();
    const n1 = (await look()).n;
    await sleep(Math.min(ms, 20_000));
    need((await look()).n === n1, 'the list grows by itself');
    await again();
    const last = await look();
    if (n1 > n0 && last.n - n1 === n1 - n0) return { state: 'seen', facts: { more: n1 - n0, shown: true } };
    need(n1 === n0 && last.n === n0, 'the list did not change alike at each start');
    need(add, 'the list stayed the same, and no request was given that shows it would show one more');
    need(last.holds(mark), 'the copy does not keep what is written');
    await put();
    return { state: 'refuted', facts: {} };
  },
};

// What root starts the app with for one part; undefined for anything its own plans do not say.
export function turnedFor(recipe, ask) {
  const part = recipe.plans.plans.find((p) => p.id === ask?.plan)?.parts?.[ask.part];
  // Whether one request ends the app is told by starting it anew, as it was and in no other way.
  if (!part || !(isRestart(part) || (part.kind === 'breaks' && ask.as === 'was'))) return undefined;
  const env = { ...recipe.env };
  if (ask.as === 'was') return { env };
  const [name, value] = Object.entries(part.with ?? {})[0] ?? [];
  if (ask.as !== 'with' || name === undefined || mayChange(name, value)) return undefined;
  const changed = value === null ? Object.hasOwn(env, name) : env[name] !== value;
  delete env[name];
  if (value !== null) env[name] = value;
  return { env, name, value, changed };
}

// Whether the running app was given another value than it was to have, by its start command.
export const givenAnyway = (name, value, environs) => environs.some((e) => e.split('\0').some((x) => x.startsWith(`${name}=`) && x !== `${name}=${value}`));

const sh = (cmd, args) => spawnSync(cmd, args, { encoding: 'utf8', timeout: 30_000, maxBuffer: 1 << 22 });
// As the app's user, for whom a link in the repository leads nowhere new. An example is no file an app reads.
const inFiles = (name) => sh('runuser', ['-u', 'app', '--', 'timeout', '20', 'grep', '-rlsE', '--include=.env*', '--include=*.env', '--exclude=*example*', '--exclude=*sample*', '--exclude=*template*', '--exclude=*.dist', '--exclude=*.test', '--exclude-dir=node_modules', '--exclude-dir=.git', `^[[:space:]]*(export[[:space:]]+)?${name}[[:space:]]*=`, '/srv/app']).status !== 1;
const environOf = (pid) => { try { return readFileSync(`/proc/${pid}/environ`, 'utf8'); } catch { return ''; } };

async function startAgain(recipe, ask) {
  const t = turnedFor(recipe, ask);
  if (!t) return { state: 'none' };
  const dir = join('/srv/app', recipe.appDir ?? recipe.dir ?? '');
  // The log holds the starts before this one too.
  const cursor = /^-- cursor: (\S+)$/m.exec(sh('journalctl', ['-u', UNIT, '-n', '1', '--no-pager', '--show-cursor', '-o', 'cat']).stdout ?? '')?.[1];
  const from = Date.now();
  if (recipe.devVars && !devVars(dir, t.env)) return { state: 'none' };
  if (start(recipe, dir, t.env).status !== 0) return { state: 'none' };
  const r = await answer(recipe, WAIT_MS);
  const up = r.state === 'up' && !r.alone;
  const out = { state: up ? 'up' : r.state === 'up' ? 'alone' : r.state, ms: Date.now() - from, ...(up ? { url: `http://${r.at.host.includes(':') ? `[${r.at.host}]` : r.at.host}:${r.at.port}` } : {}) };
  if (t.name === undefined) return out;
  const log = cursor ? sh('journalctl', ['-u', UNIT, '--no-pager', '-o', 'cat', `--after-cursor=${cursor}`]).stdout ?? '' : '';
  const environs = up && !recipe.devVars ? holding(sh('ss', ['-Hltnp']).stdout ?? '', r.at.port).map(environOf) : [];
  return { ...out, changed: t.changed, given: inFiles(t.name) || givenAnyway(t.name, t.value, environs), named: [...missingNames(log), ...complaints(log).map((c) => c.name)].includes(t.name) };
}

export function serve(path, answerTo) {
  let last = Promise.resolve();
  const server = createServer((c) => {
    let text = '';
    c.on('error', () => {});
    c.on('data', (d) => {
      text += d;
      if (text.length > 1000) return c.destroy();
      if (!text.endsWith('\n')) return;
      let ask;
      try { ask = JSON.parse(text); } catch {}
      last = last.then(() => answerTo(ask)).catch(() => ({ state: 'none' })).then((r) => void c.end(`${JSON.stringify(r)}\n`));
    });
  });
  return new Promise((done) => server.listen(path, () => { chmodSync(path, 0o660); done(server); }));
}

// How plan.mjs asks for it; undefined where nobody listens for that.
export function restarter(path = SOCKET, there = existsSync) {
  if (!there(path)) return undefined;
  return (ask) => new Promise((done) => {
    let text = '';
    const c = connect(path, () => c.write(`${JSON.stringify(ask)}\n`));
    const timer = setTimeout(() => c.destroy(), REPLY_MS);
    c.on('data', (d) => (text += d));
    c.on('error', () => {});
    c.on('close', () => { clearTimeout(timer); try { done(JSON.parse(text)); } catch { done({ state: 'none' }); } });
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , live, env, path] = process.argv;
  const recipe = { ...JSON.parse(readFileSync(live, 'utf8')), env: JSON.parse(readFileSync(env, 'utf8')) };
  await serve(path, (ask) => startAgain(recipe, ask));
}
