import { createHash } from 'node:crypto';
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import type { CommitFiles } from './commit-files.js';

// One of the project's own checks, run in the VM before and after a fix: its test script, or a step its CI runs.
// name is Trimates' own label, never the step's name or command, which are the repository's words and can hold
// instructions or secrets; dir is the folder it runs in, from the checkout's root; run is shell, as written.
export type ProjectCheck = { name: string; dir: string; run: string };
// What the VM says of one: whether it ran in the time, and whether it passed. Never its output, which can hold
// the app's secrets.
export type CheckResult = { ran: boolean; passed: boolean; timedOut: boolean };

// Tells the checks of one commit from another's, so results kept by a run are read only against the same list.
export const checksKey = (checks: ProjectCheck[]) => createHash('sha256').update(JSON.stringify(checks.map((c) => [c.dir, c.run]))).digest('hex').slice(0, 16);

export const MAX_CHECKS = 20;
const MAX_RUN = 4000;
const MAX_FILE = 256 * 1024;
// Grosher's CI takes 1,250 s in a VM of 2 CPUs, its 3D close-ups 388 of them: under 10 minutes its one check that saw
// a policy break the app never finished. Only a project that needs the time takes it.
export const CHECKS_BUDGET_S = 1800;
const FOLDER = /^(?!\/)(?!.*(?:^|\/)\.\.(?:\/|$))[A-Za-z0-9._@/-]{0,200}$/;

// A step is read command by command, each judged by the command it runs and never by a word it holds: a test named
// test:aws is a test. What sets up what the VM set up, reaches outside it or publishes is never run, and says
// nothing of whether the app works. A step with such a command is not run at all, and any other command in it, or one
// that cannot be told, is said to be left out: dropped without a word, it would let a fix read as proved.
const PM = String.raw`(?:corepack\s+)?(?:npm|pnpm|yarn|bun)`;
const EXEC = String.raw`(?:(?:npx|bunx|${PM}\s+(?:exec|dlx|x))\s+(?:-\S+\s+)*)?`;
const SETS_UP = [
  new RegExp(String.raw`^${PM}\s+(?:-\S+\s+)*(?:ci|install|i|add|publish)(?:\s|$)`),
  /^(?:corepack\s+)?yarn(?:\s+--\S+)*$/,
  /^(?:(?:npx|bunx|npm|pnpm|yarn|bun)\s+(?:.*\s)?)?playwright\s+install(?:-deps)?(?:\s|$)/,
  /^(?:apt|apt-get|brew|snap|corepack|nvm)(?:\s|$)/,
  /^(?:gh|ssh|scp|rsync)\s|^git\s+(?:push|tag|commit|config|add|fetch|checkout)\b|^docker\s+(?:push|login|pull)\b/,
];
const CLOUD = new RegExp(String.raw`^${EXEC}(?:wrangler|vercel|netlify|firebase|flyctl|heroku|kubectl|helm|terraform|gcloud|aws|az)(?:@\S+)?(?:\s|$)`);
const DEPLOYS = /\s(?:deploy|publish|login|logout|link|pull|push|apply|sync|cp|secret|configure|config|upgrade|init)(?:\s|$)/;
const FROM_THE_WEB = /\b(?:curl|wget)\b[^|\n]*\|\s*(?:sudo\s+)?(?:ba|z)?sh\b[^\n;&|]*/g;
const LEADS = /^(?:(?:if|elif|then|else|do|while|until|time|env)(?=\s|$)|!(?=\s)|[({](?=[\s\w])|[A-Za-z_]\w*=(?:"[^"$`]*"|'[^']*'|[^\s"'$`]*)(?=\s+\S))\s*/;
const SHELL_ONLY = /^(?:cd|export|set|unset|echo|printf|mkdir|source|true|sleep|wait|fi|done|esac|for|read|exit|\[|\[\[)(?:\s|$)|^[A-Za-z_]\w*=\S*$|^[()\\{}\s]*$/;

type Judged = 'setup' | 'outside' | 'shell' | 'check';
function judged(part: string): Judged {
  let c = part.trim();
  let sudo = false;
  for (let before = ''; before !== c; ) {
    before = c;
    c = c.replace(LEADS, '').trim();
    if (/^sudo\s/.test(c)) {
      sudo = true;
      c = c.replace(/^sudo\s+(?:-\S+\s+)*/, '');
    }
  }
  if (c.startsWith('#')) return 'shell';
  // What a command inside another says is not read here.
  if (/\$\(|`/.test(c)) return SETS_UP.some((p) => p.test(c)) ? 'outside' : 'check';
  if (SETS_UP.some((p) => p.test(c))) return 'setup';
  if (CLOUD.test(c)) return DEPLOYS.test(c) ? 'setup' : 'outside';
  if (SHELL_ONLY.test(c)) return 'shell';
  return sudo ? 'outside' : 'check';
}
// run: every command can be; setup: none is a check; said: it is not run, and may have checked something.
function stepKind(run: string): 'run' | 'setup' | 'said' {
  let web = false;
  const kinds = run
    .replace(/\\\n/g, ' ')
    .replace(FROM_THE_WEB, () => ((web = true), ''))
    .split(/\n|&&|\|\||;|\||(?<![>&])&(?![>&])/)
    .map(judged);
  if (!web && !kinds.some((k) => k === 'setup' || k === 'outside')) return 'run';
  return kinds.some((k) => k === 'check' || k === 'outside') ? 'said' : 'setup';
}

// Actions that only set a machine up, store files or publish. Any other may run the project's checks.
const SETUP_ACTION = /^(?:actions|docker|codecov|pnpm|oven-sh|aws-actions|azure|google-github-actions|hashicorp|cloudflare|denoland|volta-cli|softprops|peaceiris|changesets|dorny|peter-evans|step-security|github|ossf|sigstore|dependabot|crazy-max)\//i;

// The project's files, from a checkout or from the commit it will be made of.
type Source = { has: (rel: string) => boolean; read: (rel: string) => string | undefined; workflows: () => string[] };
const FLOWS = '.github/workflows';
const checkout = (root: string): Source => ({
  has: (rel) => {
    try {
      lstatSync(join(root, rel));
      return true;
    } catch {
      return false;
    }
  },
  read: (rel) => {
    try {
      const st = lstatSync(join(root, rel));
      return st.isFile() && st.size <= MAX_FILE ? readFileSync(join(root, rel), 'utf8') : undefined;
    } catch {
      return undefined;
    }
  },
  workflows: () => readdirSync(join(root, FLOWS)),
});
const commit = (files: CommitFiles): Source => {
  const held = new Set(files.files);
  return {
    has: (rel) => held.has(rel),
    read: (rel) => {
      const text = held.has(rel) ? files.read(rel) : undefined;
      return text !== undefined && Buffer.byteLength(text) <= MAX_FILE ? text : undefined;
    },
    workflows: () => files.files.filter((f) => posix.dirname(f) === FLOWS).map((f) => posix.basename(f)),
  };
};

const managerOf = (s: Source) => (s.has('pnpm-lock.yaml') ? 'pnpm' : s.has('yarn.lock') ? 'yarn' : s.has('bun.lock') || s.has('bun.lockb') ? 'bun' : 'npm');

// A workflow's steps, as GitHub reads the common forms: each "- " item under steps:, with its name, its
// run: on one line or as a | or > block, and its working-directory. Anything else in it is not read.
// github: the step names GitHub's own values (${{ }}) anywhere, its env and if: included.
// unsure: a default of its job or its workflow says where or in what shell it runs in a form not read here.
type Step = { name?: string; run?: string; dir?: string; uses?: string; github?: boolean; unsure?: boolean };
type Defaults = { dir?: string; unsure?: boolean };
const BASH = /^(?:bash|sh)$/;

// The defaults: run: of the workflow, and of each job by the line its name is on: its folder, or that it says
// something else, as a shell that is not bash or a form on one line.
function defaultsOf(lines: string[]): { top?: Defaults; jobs: { from: number; defaults?: Defaults; uses?: true }[] } {
  const indent = (l: string) => l.length - l.trimStart().length;
  const blank = (l: string) => !l.trim() || l.trimStart().startsWith('#');
  const jobs: { from: number; defaults?: Defaults; uses?: true }[] = [];
  let top: Defaults | undefined;
  let inJobs = false;
  let jobAt = -1;
  let keyAt = -1;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]!;
    if (blank(l)) continue;
    const at = indent(l);
    if (at === 0) {
      inJobs = /^jobs:\s*(?:#.*)?$/.test(l);
      jobAt = -1;
    } else if (inJobs && (jobAt < 0 || at === jobAt)) {
      jobAt = at;
      keyAt = -1;
      jobs.push({ from: i });
      continue;
    } else if (inJobs && keyAt < 0) keyAt = at;
    // A whole job that is another workflow, with no steps of its own.
    if (inJobs && at === keyAt && /^\s*uses:/.test(l)) jobs.at(-1)!.uses = true;
    if (!(at === 0 || (inJobs && at === keyAt)) || !/^\s*defaults:/.test(l)) continue;
    const d: Defaults = /^\s*defaults:\s*(?:#.*)?$/.test(l) ? {} : { unsure: true };
    for (let j = i + 1; j < lines.length && (blank(lines[j]!) || indent(lines[j]!) > at); j++) {
      if (blank(lines[j]!) || /^\s*run:\s*(?:#.*)?$/.test(lines[j]!)) continue;
      const kv = /^\s*(working-directory|shell):\s*(['"]?)([^'"#{}]+?)\2\s*(?:#.*)?$/.exec(lines[j]!);
      if (kv?.[1] === 'working-directory') d.dir = kv[3]!;
      else if (!kv || !BASH.test(kv[3]!)) d.unsure = true;
    }
    if (at === 0) top = d;
    else jobs.at(-1)!.defaults = d;
  }
  return { ...(top ? { top } : {}), jobs };
}

export function stepsOf(text: string): Step[] {
  const lines = text.split(/\r?\n/);
  const defaults = defaultsOf(lines);
  const lineOf = new Map<Step, number>();
  const out: Step[] = [];
  let stepsAt = -1;
  let item = -1;
  let step: Step | undefined;
  const indent = (l: string) => l.length - l.trimStart().length;
  const scalar = (v: string) => v.trim().replace(/^(['"])([\s\S]*)\1$/, '$2');
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]!;
    if (!l.trim() || l.trimStart().startsWith('#')) continue;
    const at = indent(l);
    if (/^\s*steps:\s*$/.test(l)) {
      stepsAt = at;
      item = -1;
      continue;
    }
    if (stepsAt < 0 || at <= stepsAt && !/^\s*-\s/.test(l)) {
      stepsAt = at <= stepsAt ? -1 : stepsAt;
      continue;
    }
    const dash = /^(\s*)-\s+(.*)$/.exec(l);
    if (dash && (item < 0 || dash[1]!.length === item)) {
      item = dash[1]!.length;
      step = {};
      lineOf.set(step, i);
      out.push(step);
    }
    if (!step) continue;
    if (l.includes('${{')) step.github = true;
    const body = dash && dash[1]!.length === item ? dash[2]! : l.trim();
    const key = /^([A-Za-z-]+):\s?(.*)$/.exec(body);
    if (!key) continue;
    const keyAt = dash && dash[1]!.length === item ? item + 2 : at;
    const [, name, value] = key as unknown as [string, string, string];
    if (name === 'uses') step.uses = scalar(value.replace(/\s+#.*$/, ''));
    else if (name === 'name') step.name = scalar(value);
    else if (name === 'working-directory') step.dir = scalar(value);
    else if (name === 'shell' && !BASH.test(scalar(value))) step.unsure = true;
    else if (name === 'run') {
      if (/^[|>][+-]?\s*$/.test(value)) {
        const block: string[] = [];
        let base = -1;
        while (i + 1 < lines.length && (!lines[i + 1]!.trim() || indent(lines[i + 1]!) > keyAt)) {
          const next = lines[++i]!;
          if (next.includes('${{')) step.github = true;
          if (next.trim() && base < 0) base = indent(next);
          block.push(next.slice(Math.max(0, base)));
        }
        step.run = (value.startsWith('>') ? block.join(' ') : block.join('\n')).trim();
      } else step.run = scalar(value);
    }
  }
  for (const s of out) {
    const own = defaults.jobs.findLast((j) => j.from < lineOf.get(s)!)?.defaults;
    if (own?.unsure || defaults.top?.unsure) s.unsure = true;
    s.dir ??= own?.dir ?? defaults.top?.dir;
  }
  return out;
}

// A root test script that runs the tests of every workspace, the app's among them.
const RUNS_ALL = /--workspaces\b|\s-ws\b|\bturbo\s+(?:run\s+)?test\b|\bnx run-many\b.*\btest\b|\blerna run test\b|\bpnpm\b.*\s(?:-r|--recursive)\b|\byarn workspaces\b/;

// Whether a workflow runs on a push or a pull request, the checks a change must pass.
const onChanges = (text: string) => /^on:\s*(?:\[[^\]]*\b(?:push|pull_request)\b|(?:push|pull_request)\b)|^on:\s*$[\s\S]*?^\s+(?:push|pull_request):?/m.test(text);

// The project's own checks, its test script first, then each CI step that runs on a change, in order, and each
// step left out that could have said something, with why: those leave a fix to check. Read from the checkout as
// data: the VM runs them as the app's user behind its wall.
// apps: the folder of the app being fixed and of those it holds, whose own test scripts are among them.
export function projectChecks(from: string | CommitFiles, apps: string | readonly string[] = ''): { checks: ProjectCheck[]; left: string[] } {
  const source = typeof from === 'string' ? checkout(from) : commit(from);
  const checks: ProjectCheck[] = [];
  const left: string[] = [];
  const seen = new Set<string>();
  const add = (c: ProjectCheck) => {
    const key = `${c.dir}\u0000${c.run.replace(/\s+/g, ' ').trim()}`;
    if (seen.has(key)) return;
    seen.add(key);
    if (checks.length >= MAX_CHECKS) left.push(`${c.name} (past the ${MAX_CHECKS} checks a VM runs)`);
    else checks.push(c);
  };
  const manager = managerOf(source);
  let whole = false;
  for (const dir of ['', ...[apps].flat().filter((a) => a && FOLDER.test(a))]) {
    if (dir && whole) break;
    const at = dir ? ` in ${dir}` : '';
    try {
      // One that is there but not read, as a link or past the size, is said: only one that is not there is none.
      const file = posix.join(dir, 'package.json');
      const text = source.read(file);
      if (text === undefined && source.has(file)) throw new Error('not read');
      const pkg = JSON.parse(text ?? '{}') as { scripts?: Record<string, unknown> };
      const test = pkg.scripts?.test;
      if (!dir && typeof test === 'string') whole = RUNS_ALL.test(test) && !/filter|exclude|--scope|--projects?\b/.test(test);
      if (typeof test === 'string' && !/no test specified/.test(test)) add({ name: `${manager} test${at}`, dir, run: `${manager} test` });
    } catch {
      left.push(`the test script${at} (package.json could not be read)`);
    }
  }
  let all: string[] = [];
  try {
    all = source.workflows().filter((f) => /\.ya?ml$/i.test(f)).sort();
  } catch {
    if (source.has(FLOWS)) left.push("the CI's steps (.github/workflows could not be read)");
  }
  if (all.length > 20) left.push(`${all.length - 20} more workflow files (past the 20 Trimates reads)`);
  // A file's name is shown only when it is plain; another is named by its place.
  for (const [m, file] of all.slice(0, 20).entries()) {
    const f = /^[A-Za-z0-9._-]{1,80}\.ya?ml$/i.test(file) ? file : `workflow file ${m + 1}`;
    const text = source.read(`${FLOWS}/${file}`);
    if (text === undefined) {
      left.push(`${f} (it could not be read)`);
      continue;
    }
    if (!onChanges(text)) continue;
    for (const j of defaultsOf(text.split(/\r?\n/)).jobs) if (j.uses) left.push(`a job of ${f} (it runs another workflow, which Trimates does not read)`);
    for (const [n, s] of stepsOf(text).entries()) {
      const name = `step ${n + 1} of ${f}`;
      if (s.uses !== undefined && !SETUP_ACTION.test(s.uses)) left.push(`${name} (it runs an action, which Trimates does not)`);
      if (s.uses !== undefined || !s.run) continue;
      const dir = (s.dir ?? '').replace(/^\.(?:\/|$)/, '').replace(/\/+$/, '');
      const kind = stepKind(s.run);
      if (s.github) left.push(`${name} (it uses GitHub's own values)`);
      else if (kind === 'said') left.push(`${name} (it also installs, publishes or reaches outside the VM)`);
      else if (kind === 'setup') continue;
      else if (s.unsure || !FOLDER.test(dir) || s.run.length > MAX_RUN) left.push(`${name} (Trimates could not read where or what it runs)`);
      else add({ name, dir, run: s.run });
    }
  }
  return { checks, left };
}

// The folder whose own Playwright opens a browser in the project's checks, or undefined when none is known to: a
// package.json depends on it, and a CI step that runs on a change installs its browsers or a test script names it.
// Read from the commit, since the person is asked before a browser is downloaded into the VM.
const INSTALLS_BROWSER = /\bplaywright\s+install\b/;
export function browserFolder(files: CommitFiles): string | undefined {
  const manifests = files.files.filter((f) => posix.basename(f) === 'package.json' && !f.includes('node_modules/') && f.split('/').length <= 4).sort((a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b)).slice(0, 200);
  files.load(manifests);
  let folder: string | undefined;
  let used = false;
  for (const f of manifests) {
    let pkg: { scripts?: Record<string, unknown>; dependencies?: object; devDependencies?: object };
    try {
      pkg = JSON.parse(files.read(f) ?? '');
    } catch {
      continue;
    }
    if (!pkg || typeof pkg !== 'object') continue;
    if (!['@playwright/test', 'playwright'].some((d) => Object.hasOwn(pkg.dependencies ?? {}, d) || Object.hasOwn(pkg.devDependencies ?? {}, d))) continue;
    const dir = posix.dirname(f) === '.' ? '' : posix.dirname(f);
    if (!FOLDER.test(dir)) continue;
    folder ??= dir;
    used ||= Object.entries(pkg.scripts ?? {}).some(([k, v]) => /^test\b/.test(k) && /\bplaywright\b/.test(String(v)));
  }
  if (folder === undefined) return undefined;
  used ||= files.files
    .filter((f) => /^\.github\/workflows\/[^/]+\.ya?ml$/i.test(f))
    .slice(0, 20)
    .some((f) => {
      const text = files.read(f) ?? '';
      return onChanges(text) && stepsOf(text).some((s) => s.run && INSTALLS_BROWSER.test(s.run));
    });
  return used ? folder : undefined;
}

// The checks against the same checks before the fix: broken when one that passed fails, and which told
// nothing, each with why, so a fix is never called proved beside checks that did not run.
export function judgeChecks(checks: ProjectCheck[], before: (CheckResult | undefined)[] | undefined, after: (CheckResult | undefined)[] | undefined): { broken?: string; passed: number; unchecked: string[] } {
  const unchecked: string[] = [];
  let passed = 0;
  for (const [i, c] of checks.entries()) {
    const a = after?.[i];
    const b = before?.[i];
    if (!a || !a.ran) unchecked.push(`${c.name} (it did not run in the time after the fix)`);
    else if (a.passed) passed++;
    else if (b?.ran && b.passed) return { broken: `the project's own check "${c.name}" passed before the fix and ${a.timedOut ? 'timed out' : 'fails'} after it`, passed, unchecked };
    else unchecked.push(`${c.name} (${b?.ran ? 'it failed before the fix too' : 'it failed after the fix, and did not run before it'})`);
  }
  return { passed, unchecked };
}

// What the VM sent back of the checks, one for each it was given, or undefined for any it cannot read.
export function readCheckResults(v: unknown, n: number): (CheckResult | undefined)[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out: (CheckResult | undefined)[] = Array.from({ length: Math.min(n, MAX_CHECKS) }, () => undefined);
  for (const x of v.slice(0, MAX_CHECKS)) {
    const r = (x ?? {}) as Record<string, unknown>;
    if (Number.isInteger(r.index) && (r.index as number) >= 0 && (r.index as number) < out.length && typeof r.ran === 'boolean') out[r.index as number] = { ran: r.ran, passed: r.passed === true, timedOut: r.timedOut === true };
  }
  return out;
}
