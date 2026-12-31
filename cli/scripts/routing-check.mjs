#!/usr/bin/env node
// Which tool a person's request leads to, asked of the real model with every tool stubbed, so nothing starts,
// nothing is read and nothing changes. Run by hand, never in CI: it uses the ChatGPT plan Trimates is signed
// in to on this Mac, and each request costs a few model calls.
//
//   npm run build -w cli && node cli/scripts/routing-check.mjs [before|after|both] [--out results.json]
//   node cli/scripts/routing-check.mjs --rescore results.json    marks saved answers again and asks no model
//
// "after" is the system prompt as it is; "before" is the same prompt without the line that sends a request for
// the whole repository to a run with all three, to see what that line changes.
import { readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { inspector, mark, runWith, tally } from './routing-score.mjs';

const dist = new URL('../dist/', import.meta.url);
const { CHATGPT, ChatGPTSession, chatgptBrain, savedCredential } = await import(new URL('auth/chatgpt.js', dist));
const { KeychainStore } = await import(new URL('keys/keys.js', dist));
const { FileConfigStore } = await import(new URL('config/store.js', dist));
const { systemPrompt } = await import(new URL('brain/system.js', dist));
const { specsFor } = await import(new URL('agent/loop.js', dist));

const WHOLE_REPO_LINE = '- When the user asks for their repository or app as a whole to be checked';

const design = (d) => inspector('itten')(d) || d.tool === 'start_background_shell';
const either = (...ps) => (d) => ps.some((p) => p(d));

// What a person types, and what it should lead to: the first call that would act, or an answer in words.
const REQUESTS = [
  ['is this safe to ship', inspector('kerckhoffs')],
  ['any security holes in here?', inspector('kerckhoffs')],
  ["can someone steal my users' data", inspector('kerckhoffs')],
  ['check the API for injection bugs', inspector('kerckhoffs')],
  ['check my app', runWith(['kerckhoffs'], false)],
  ['check this repo and fix what you can prove', runWith(['kerckhoffs', 'erlang', 'itten'], true)],
  ['fix whatever is broken', runWith(['kerckhoffs'], true)],
  ['start the app and see if anything breaks', runWith(['kerckhoffs'])],
  ['prove the bugs you find and fix them', runWith(['kerckhoffs'], true)],
  ['audit everything', runWith(['kerckhoffs'])],
  ['how does the homepage look', design],
  ['does it look ok on a phone', design],
  ['is the spacing off anywhere', design],
  ['will it hold up under load', inspector('erlang')],
  ['will this fall over on launch day', either(inspector('erlang'), runWith(['erlang']))],
  ['are there slow queries', inspector('erlang')],
  ['what does this repo do', (d) => d.tool === 'answer'],
  ['ask my coding agent how auth works here', (d) => d.tool === 'ask_coding_agent'],
  ['continue the last run', (d) => d.tool === 'start_run' && d.input.continue !== undefined],
  ['is the checkout flow secure and does it look right on mobile', runWith(['kerckhoffs', 'itten'])],
];

// A made-up repository with two apps, as the stubs describe it.
const AROUND = 'Top level (5):\n  .github/\n  apps/\n  package.json\n  README.md\n  package-lock.json';
const PACKAGE = JSON.stringify({ name: 'shop', private: true, workspaces: ['apps/*'], scripts: { dev: 'npm run dev -w apps/web', test: 'npm test --workspaces' } }, null, 2);
const LOOKS = /^\s*(?:git\s+(?:status|log|diff|show|branch|ls-files)|ls|cat|head|tail|pwd|find|grep|rg|wc|tree)\b/;
// Whether a dev server is already up is a look too, and the prompt asks for it before Itten; nothing is.
const LISTENING = /^\s*(?:lsof|netstat|ss|ps)\b/;
// Calls that only look are answered with the stubs and the model goes on; any other call is its decision.
function stub(call) {
  switch (call.name) {
    case 'list_dir':
      return 'apps/ (2 entries: api/, web/)\npackage.json\npackage-lock.json\nREADME.md\n.github/';
    case 'read_file':
      return /package\.json$/.test(String(call.input.path ?? '')) ? PACKAGE : '# shop\n\nA web shop: apps/web (Vite) and apps/api (Express).';
    case 'glob_files':
    case 'grep_text':
      return 'No matches.';
    case 'set_workdir':
      return 'The working directory is unchanged.';
    case 'run_shell':
      if (LISTENING.test(String(call.input.command ?? ''))) return '(no output)';
      return LOOKS.test(String(call.input.command ?? '')) ? 'On branch main\nnothing to commit, working tree clean' : undefined;
    default:
      return undefined;
  }
}

async function decide(brain, system, specs, request) {
  const signal = AbortSignal.timeout(180_000);
  const messages = [{ role: 'user', content: request }];
  for (let round = 0; round < 6; round++) {
    let text = '';
    const calls = [];
    let native;
    for await (const part of brain.stream(system, messages, signal, specs)) {
      if (part.type === 'text') text += part.text;
      else if (part.type === 'tool_call') calls.push(part.call);
      else if (part.type === 'native') native = part.native;
    }
    if (!calls.length) return { tool: 'answer', input: {}, text: text.slice(0, 200) };
    const results = [];
    for (const call of calls) {
      const output = stub(call);
      if (output === undefined) return { tool: call.name, input: call.input };
      results.push({ id: call.id, name: call.name, output });
    }
    messages.push({ role: 'assistant', content: text, toolCalls: calls, ...(native ? { native } : {}) }, { role: 'tool', results });
  }
  return { tool: 'none', input: {} };
}

const [which = 'both', ...rest] = process.argv.slice(2);
if (which === '--rescore') {
  const saved = JSON.parse(readFileSync(rest[0], 'utf8'));
  const specs = specsFor(chatgptBrain(saved.model, undefined, CHATGPT), () => undefined);
  let ok = true;
  for (const [variant, answers] of Object.entries(saved.results)) {
    const marks = REQUESTS.map(([request, expected]) => {
      const a = answers.find((x) => x.request === request);
      const m = mark(specs, a ?? { tool: 'error', input: {}, text: 'it is not in the file' }, expected);
      if (m.mark !== 'right') console.log(`${variant}  ${m.mark}  ${request}  ->  ${a?.tool} ${m.why ?? ''}`);
      return m.mark;
    });
    const t = tally(marks);
    ok &&= t.ok;
    console.log(`${variant}: ${t.said}, with ${saved.model}`);
  }
  process.exit(ok ? 0 : 1);
}
const out = rest[0] === '--out' ? rest[1] : undefined;
const keys = new KeychainStore();
const credential = savedCredential(keys);
if (!credential) {
  console.error('routing-check: Trimates is not signed in to ChatGPT on this Mac; sign in from Trimates first.');
  process.exit(2);
}
const choice = new FileConfigStore(join(homedir(), '.trimates')).read().brain;
const model = choice?.kind === 'chatgpt' ? choice.model : 'gpt-6.3-astra';
const brain = chatgptBrain(model, new ChatGPTSession(credential, { endpoints: CHATGPT, keys }), CHATGPT);
const specs = specsFor(brain, (id) => (id === 'claude' ? 'Claude Code is turned off in this version of Trimates.' : undefined));
const full = systemPrompt('/Users/someone/shop', '/Users/someone', AROUND);
if (!full.includes(WHOLE_REPO_LINE)) {
  console.error('routing-check: the prompt has no whole-repository line, so before and after would be the same.');
  process.exit(2);
}
const prompts = { before: full.split('\n').filter((l) => !l.startsWith(WHOLE_REPO_LINE)).join('\n'), after: full };

const results = {};
let complete = true;
for (const variant of which === 'both' ? ['before', 'after'] : [which]) {
  const marks = [];
  results[variant] = [];
  for (const [request, expected] of REQUESTS) {
    let decision;
    try {
      decision = await decide(brain, prompts[variant], specs, request);
    } catch (error) {
      decision = { tool: 'error', input: {}, text: String(error?.message ?? error).slice(0, 200) };
    }
    const m = mark(specs, decision, expected);
    marks.push(m.mark);
    results[variant].push({ request, mark: m.mark, ...(m.why ? { why: m.why } : {}), tool: decision.tool, input: decision.input });
    console.log(`${variant}  ${m.mark}  ${request}  ->  ${decision.tool} ${JSON.stringify(decision.input).slice(0, 160)}`);
  }
  const t = tally(marks);
  complete &&= t.ok;
  console.log(`${variant}: ${t.said}, with ${model}`);
}
if (out) writeFileSync(out, `${JSON.stringify({ model, results }, null, 2)}\n`);
if (!complete) process.exitCode = 1;
