#!/usr/bin/env node
// Reads the code of every check, and finds each place where it leaves before
// a report it would have made. Each way out is a proof (it goes through
// lib/quiet.js), or it is named in scripts/exits.txt with why nothing is lost
// there. A new one that is neither fails, so that no check goes quiet on a
// word it saw. What a check calls to decide is outside this: scripts/quiet-test.js.
//
//   node scripts/exits-test.js [--write]

import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseText } from '../lib/parse.js';

const HERE = import.meta.dirname;
const LIST = join(HERE, 'exits.txt');
const KINDS = {
  subject: 'not what the check is about',
  routes: 'a route as lib/app followed it: what it may be quiet for is in lib/app/quiet.js',
  scope: 'left out, and said so in the docs',
  elsewhere: 'another reader or check reports it, or it was reported already',
  live: 'an answer of the running app was read',
  gap: 'reported as not judged',
};
const REPORTS = /^(?:push|report|finding|says|said|add|flag|tell|unguarded)$/;
const LISTS = /^(?:findings|open|later|signs|out|found|all|hits|wrong|left|weak|missing)$/;
const JUDGES = /^(?:judgeApps|each)$/;
const PROOFS = /^(?:proof|weigh|proved)$/;

const kids = (n) => Object.entries(n).flatMap(([k, v]) => (k === 'loc' || k === 'tokens' || /omments$/.test(k) ? [] : Array.isArray(v) ? v.filter((x) => x?.type) : v?.type ? [v] : []));
const called = (n) => (n.type === 'CallExpression' ? n.callee.name ?? n.callee.property?.name ?? '' : '');
const ways = (n, by) => (n.type === 'LogicalExpression' && n.operator === by ? [...ways(n.left, by), ...ways(n.right, by)] : [n]);
// Only what lib/quiet.js gives out writes to the ledger: another function of the same name proves nothing.
let keepers = new Set();
const writes = (n) => PROOFS.test(called(n)) && (n.callee.type === 'Identifier' ? keepers.has(n.callee.name) : keepers.has(n.callee.object?.name));
const keepersIn = (text) => new Set([
  ...[...text.matchAll(/import \{([^}]*)\} from '(?:\.\.\/lib|\.)\/quiet\.js'/g)].flatMap((m) => m[1].split(',').map((x) => x.trim()).filter((x) => x === 'proved')),
  ...[...text.matchAll(/(\w+) = new Quiet\(/g)].map((m) => m[1]),
  ...[...text.matchAll(/function \w+\((quiet)\b/g)].map((m) => m[1]),
]);
const isProof = (n) => (n.type !== 'LogicalExpression' ? writes(n) : n.operator === '&&' ? isProof(n.left) || isProof(n.right) : isProof(n.left) && isProof(n.right));

const reports = (body) => {
  let at = -1;
  const go = (n) => {
    if (n.type === 'CallExpression' && (REPORTS.test(n.callee.name ?? '') || n.callee.property?.name === 'push' && LISTS.test(n.callee.object.name ?? ''))) at = Math.max(at, n.start);
    kids(n).forEach(go);
  };
  go(body);
  return at;
};

export function exitsOf(file, text) {
  keepers = keepersIn(text);
  const src = (n) => text.slice(n.start, n.end).replace(/\s+/g, ' ');
  const out = [];
  const walk = (n, scope, why) => {
    // Routes followed by lib/app keep their reasons in lib/app/quiet.js.
    if (JUDGES.test(called(n))) return;
    if (/Function/.test(n.type)) { scope = [{ at: reports(n.body) }]; why = null; }
    if (/^(?:For|While|DoWhile)/.test(n.type)) scope = [...scope, { loop: true, at: reports(n.body) }];
    if (n.type === 'IfStatement') {
      walk(n.test, scope, why);
      walk(n.consequent, scope, { test: n.test });
      if (n.alternate) walk(n.alternate, scope, { test: n.test, not: true });
      return;
    }
    if (n.type === 'ContinueStatement' || n.type === 'ReturnStatement' && !n.argument) {
      const s = n.type === 'ContinueStatement' ? scope.findLast((x) => x.loop) : scope[0];
      if (s && s.at > n.start) {
        const line = n.loc.start.line;
        if (!why) out.push({ file, line, cond: '(always)' });
        else if (why.not) out.push({ file, line, cond: `not (${src(why.test)})` });
        else for (const w of ways(why.test, '||')) out.push({ file, line, cond: src(w), proof: isProof(w) });
      }
    }
    kids(n).forEach((k) => walk(k, scope, why));
  };
  const tree = parseText(file, text);
  walk(tree.program ?? tree, [], null);
  return out;
}

const all = readdirSync(join(HERE, '..', 'checks')).filter((f) => f.endsWith('.js')).sort().flatMap((f) => exitsOf(f, readFileSync(join(HERE, '..', 'checks', f), 'utf8')));
const known = new Map();
try { for (const l of readFileSync(LIST, 'utf8').split('\n')) if (l && !l.startsWith('#')) { const [file, kind, cond] = l.split('\t'); known.set(`${file}\t${cond}`, kind); } } catch { /* Written the first time. */ }

if (process.argv.includes('--write')) {
  const keys = [...new Set(all.filter((x) => !x.proof).map((x) => `${x.file}\t${x.cond}`))];
  writeFileSync(LIST, `# Where a check leaves without a report and gives no proof, and why nothing is lost there.\n${Object.entries(KINDS).map(([k, v]) => `# ${k}: ${v}`).join('\n')}\n${keys.map((k) => { const [file, cond] = k.split('\t'); return `${file}\t${known.get(k) ?? '?'}\t${cond}`; }).join('\n')}\n`);
  process.exit(0);
}

let failed = 0;
const ok = (name, good, detail) => { console.log(`${good ? 'PASS' : 'FAIL'}  ${name}${good ? '' : `\n      ${detail.join('\n      ')}`}`); if (!good) failed++; };
const made = (body, first = "import { Quiet } from '../lib/quiet.js'; const quiet = new Quiet({});") => exitsOf('t.js', `${first} export function run(files) { const findings = []; for (const f of files) { ${body} findings.push(f); } return findings; }`);
ok('exits: a name alone is found, beside a proof as well', made("if (LIMIT.test(f.name) || quiet.proof(f.ok, 'x')) continue;").map((x) => !!x.proof).join() === 'false,true', ['not told apart']);
ok('exits: a sign is no proof', made("if (quiet.sign(f.ok, 'x')) continue;").every((x) => !x.proof), ['taken for one']);
ok('exits: a function that only has the name of a proof is none', made("if (proved(f)) continue; if (quiet.proof(f.ok, 'x')) continue;", "const proved = () => true; const quiet = { proof: () => true };").every((x) => !x.proof), ['taken for one']);
const open = all.filter((x) => !x.proof && !(known.get(`${x.file}\t${x.cond}`) in KINDS));
ok(`exits: each of ${all.length} ways out of the checks is a proof (${all.filter((x) => x.proof).length}) or named with why nothing is lost`, open.length === 0, open.map((x) => `checks/${x.file}:${x.line}  ${x.cond.slice(0, 200)}`));
const now = new Set(all.map((x) => `${x.file}\t${x.cond}`));
const stale = [...known.keys()].filter((k) => !now.has(k));
ok('exits: the list names nothing that is gone', stale.length === 0, stale);
process.exit(failed ? 1 : 0);
