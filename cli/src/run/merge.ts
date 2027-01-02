import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';
import { withoutInheritedGit } from '../tools/git-location.js';
import { type Beside, BRANCH_PROOFS, type BranchProof, checkSaid, isBeside, leftToCheck, LOOSE, type MeasuredOn, measuredOf, measuredSaid, notReadOf, stillToCheck, type OwnChecks, ownChecksAll, ownChecksSaid, type PolicyCheck, READ_AGAIN_SAID, type Unprobed, unprobedOf, USE_LINE } from './control.js';
import { type CountedAgain, countedAgainOf } from './count-again.js';
import { type Sizes, sizesOf } from './sizes.js';
import { isLockPath } from './lock.js';
import { MAX_SAID } from './offers.js';
import { asData } from '../tools/paths.js';
import { type Inspector, INSPECTORS } from '../ui/theme.js';
import { GIT_SAFETY, KILL_GRACE_MS, killGroup } from '../tools/shell.js';

// A branch a fix run made, and only one: merge_run never touches another. Runs before one branch held every
// inspector's fixes named it for Kerckhoffs.
export const FIX_BRANCH = /^trimates\/(?:(?<run>[a-z2-7]{8})|kerckhoffs\/(?<old>[A-Za-z0-9]{1,40}))$/;
const runOf = (branch: string) => {
  const at = FIX_BRANCH.exec(branch)?.groups;
  return at?.run ?? at?.old;
};
const MERGE_TIMEOUT_MS = 120_000;
// How many commits a question lists by name; the count is always given in full.
const LISTED = 20;

type Ran = { code: number | null; stdout: string; stderr: string; stopped?: string };

// git and gh as the person runs them, so a push can use their credentials, but never waiting on a prompt:
// in a session of its own, with no terminal to ask on, and git's prompt for a password off.
function run(program: string, args: string[], cwd: string, env: NodeJS.ProcessEnv, signal?: AbortSignal): Promise<Ran> {
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let stopped: string | undefined;
    const child = spawn(program, args, { cwd, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout.on('data', (d) => (stdout = (stdout + d).slice(-200_000)));
    child.stderr.on('data', (d) => (stderr = (stderr + d).slice(-20_000)));
    const stop = (why: string) => {
      stopped ??= why;
      if (child.pid) killGroup(child.pid, 'SIGTERM');
      setTimeout(() => child.pid && killGroup(child.pid, 'SIGKILL'), KILL_GRACE_MS).unref();
    };
    const timer = setTimeout(() => stop(`${program.split('/').pop()} did not finish within ${MERGE_TIMEOUT_MS / 1000}s`), MERGE_TIMEOUT_MS);
    const onAbort = () => stop('it was stopped');
    signal?.addEventListener('abort', onAbort, { once: true });
    child.on('error', (e) => (stderr += e.message));
    child.on('close', (code) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      resolve({ code, stdout, stderr, ...(stopped ? { stopped } : {}) });
    });
  });
}

const real = (p: string) => {
  try {
    return realpathSync.native(p);
  } catch {
    return p;
  }
};
const firstLine = (s: string) => s.trim().split('\n')[0]?.slice(0, 300) || 'git gave no reason';

// The safety settings every git Trimates runs has, hooks, fsmonitor and signing programs off among them, and
// gh kept to the repository the question names.
export function mergeEnv(env: NodeJS.ProcessEnv, home = homedir()): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = { ...withoutInheritedGit(env), GIT_CEILING_DIRECTORIES: [real(home), env.GIT_CEILING_DIRECTORIES].filter(Boolean).join(delimiter), GIT_TERMINAL_PROMPT: '0', GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1', ...GIT_SAFETY };
  delete out.GH_REPO;
  delete out.GH_HOST;
  return out;
}
// The merge alone reads the attributes the person's own commits set, so the files it writes into their folder
// get the line endings they expect; a fix run never commits a change to .gitattributes.
const withAttributes = (env: NodeJS.ProcessEnv): NodeJS.ProcessEnv => {
  const out = { ...env };
  delete out.GIT_ATTR_SOURCE;
  delete out.GIT_ATTR_NOSYSTEM;
  return out;
};
const git = (args: string[], root: string, env: NodeJS.ProcessEnv, signal?: AbortSignal) => run('git', ['--no-pager', ...args], root, env, signal);

// A remote's address as it can be shown: a user name or token written into it is left out.
export const shownUrl = (url: string) => url.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^@/]*@/i, '$1').slice(0, 300);

// The GitHub repository a push address names, as host/owner/name, or undefined.
export function githubRepo(url: string): string | undefined {
  const m = /^(?:https:\/\/(?:[^@/]*@)?|ssh:\/\/(?:[^@/]*@)?|[A-Za-z0-9._-]+@)([A-Za-z0-9.-]+)(?::\d+)?[/:]([A-Za-z0-9._-]+)\/([A-Za-z0-9._-]+?)(?:\.git)?\/?$/.exec(url);
  return m ? `${m[1]}/${m[2]}/${m[3]}` : undefined;
}

// What a fix run made, kept in Trimates' own folder, out of every agent's reach: the branch, the commit it
// was made at, and the repository it is in; whether a VM checked the branch as a whole, and what was
// checked of each fix.
type Checked = { routes: string[]; answers: { route: string; status: number; signIn: boolean }[]; check?: PolicyCheck; own?: OwnChecks; read?: Inspector; besides?: Beside[]; onOne?: true; measured?: MeasuredOn; counted?: CountedAgain; unprobed?: Unprobed; notRead?: string[]; sizes?: Sizes };
// offer: what it changes for the users, in the words the person took it by.
export type RecordedFix = { rule: string; where: string; checked: Checked; offer?: string };
const LEFT = ['parameter', 'example', 'route', 'cap', 'unsteady', 'status', 'unreachable', 'unreached'] as const;
type Left = (typeof LEFT)[number];
// What the run compared after the fixes, the same for each: how many routes, those left out by why, whether a
// sign-in or a page was among them, and how many of the pages' own files were checked.
type Files = { checked: number; before: number; unchecked: number };
export type RecordedCompare = { compared: number; left: { left: Left; count: number }[]; signIn: boolean; pages: boolean; files?: Files; untested?: string[]; refused?: number };
type Made = { branch: string; commit: string; repo: string; proof?: BranchProof; fixes?: RecordedFix[]; compared?: RecordedCompare };
const recordOf = (trimatesHome: string, id: string) => join(trimatesHome, 'runs', id, 'branch.json');
export function recordBranch(trimatesHome: string, made: Made): string | undefined {
  const id = runOf(made.branch);
  if (!id) return `${made.branch} is not a fix run's branch`;
  try {
    mkdirSync(join(trimatesHome, 'runs', id), { recursive: true, mode: 0o700 });
    writeFileSync(recordOf(trimatesHome, id), JSON.stringify({ ...made, repo: real(made.repo) }), { mode: 0o600, flag: 'wx' });
    return undefined;
  } catch (e) {
    return (e as Error).message;
  }
}
// A record says proved only when nothing it holds is left to check; one from before 0.5.0 says it as a boolean.
function proofIn(r: { proof?: unknown; proved?: unknown; compared?: unknown }, fixes: RecordedFix[] | undefined, compared: RecordedCompare | undefined): BranchProof | undefined {
  const said = r.proof === undefined && typeof r.proved === 'boolean' ? (r.proved ? 'proved' : 'not-reproved') : BRANCH_PROOFS.find((p) => p === r.proof);
  const unread = !fixes || (r.compared !== undefined && !compared);
  const whole = said === 'proved' || said === 'part-read';
  if (said === 'proved' && !unread && !compared?.untested?.length && !fixes!.some((f) => leftToCheck(f.checked)) && fixes!.some((f) => f.checked.read)) return 'part-read';
  return whole && (unread || compared?.untested?.length || fixes!.some((f) => leftToCheck(f.checked))) ? 'to-check' : said;
}
function recorded(trimatesHome: string, branch: string): Made | undefined {
  const id = runOf(branch);
  if (!id) return undefined;
  try {
    const r = JSON.parse(readFileSync(recordOf(trimatesHome, id), 'utf8')) as Partial<Made>;
    if (typeof r.branch !== 'string' || typeof r.commit !== 'string' || typeof r.repo !== 'string') return undefined;
    // One fix that does not read back leaves no record of any: the rest would read as all there were.
    const read = Array.isArray(r.fixes) ? r.fixes.map(fixOf) : [];
    const fixes = read.length && read.every((f) => f !== undefined) ? read : undefined;
    const compared = compareOf(r.compared);
    return { branch: r.branch, commit: r.commit, repo: r.repo, ...(proofIn(r, fixes, compared) ? { proof: proofIn(r, fixes, compared)! } : {}), ...(fixes ? { fixes } : {}), ...(compared ? { compared } : {}) };
  } catch {
    return undefined;
  }
}

// One line in any script, without the characters that move the cursor or turn the text's direction.
const SHOWN = /^[^\p{C}\p{Zl}\p{Zp}]{1,300}$/u;
const ROUTE = /^[A-Z]{3,7} \/[\x21-\x7e]{0,200}$/;
function fixOf(v: unknown): RecordedFix | undefined {
  const f = (v ?? {}) as Partial<RecordedFix>;
  const c = (f.checked ?? {}) as Partial<Checked>;
  if (typeof f.rule !== 'string' || !/^[a-z0-9][a-z0-9-]{0,59}$/.test(f.rule) || typeof f.where !== 'string') return undefined;
  if (!Array.isArray(c.routes) || !c.routes.every((r) => typeof r === 'string' && ROUTE.test(r)) || !Array.isArray(c.answers)) return undefined;
  const answers = c.answers.filter((a) => a && typeof a.route === 'string' && ROUTE.test(a.route) && Number.isInteger(a.status) && typeof a.signIn === 'boolean');
  if (answers.length !== c.answers.length) return undefined;
  // Who read it is what keeps it from being told as proved, so a fix that names no inspector is not read at all.
  if (c.read !== undefined && !(typeof c.read === 'string' && Object.hasOwn(INSPECTORS, c.read))) return undefined;
  if (f.offer !== undefined && !(typeof f.offer === 'string' && f.offer.length <= MAX_SAID && SHOWN.test(f.offer))) return undefined;
  const measured = measuredOf(c.measured);
  if (c.measured !== undefined && !measured) return undefined;
  const counted = c.counted === undefined ? undefined : countedAgainOf(c.counted);
  if (c.counted !== undefined && !counted) return undefined;
  if (c.besides !== undefined && !(Array.isArray(c.besides) && c.besides.every(isBeside))) return undefined;
  const k = (c.check ?? undefined) as Partial<PolicyCheck> | undefined;
  const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && SHOWN.test(x)).slice(0, 40) : []);
  // A check that does not read back is still a check: the fix would otherwise read as fully proved.
  const text = list(k?.text).filter((h) => /^[a-z0-9.-]{1,253}(?::\d{1,5})?$/i.test(h));
  const uses = list(k?.uses).filter((u) => USE_LINE.test(u));
  const unsafe = LOOSE.filter((x) => Array.isArray(k?.unsafe) && k.unsafe.includes(x));
  const check = k === undefined ? undefined : list(k.hosts).length || list(k.unread).length || text.length || uses.length || unsafe.length ? { hosts: list(k.hosts), ...(text.length ? { text } : {}), ...(uses.length ? { uses } : {}), ...(unsafe.length ? { unsafe } : {}), unread: list(k.unread) } : { hosts: [], unread: ['what was left to check could not be read back'] };
  // The project's own checks, read back like the check: one that does not read back told nothing.
  const o = (c.own ?? undefined) as Partial<OwnChecks> | undefined;
  const unchecked = list(o?.unchecked).slice(0, 20);
  const own = o === undefined ? undefined : Array.isArray(o.unchecked) && unchecked.length === Math.min(20, o.unchecked.length) && Number.isInteger(o.passed) && o.passed! >= 0 && o.passed! <= 20 && (o.passed! > 0 || unchecked.length > 0 || o.none === true) ? { passed: o.passed!, unchecked, ...(o.none === true && !o.passed && !unchecked.length ? { none: true as const } : {}) } : { passed: 0, unchecked: unchecked.length ? unchecked : ["what the project's own checks said could not be read back"] };
  return { ...(f.offer !== undefined ? { offer: f.offer } : {}), rule: f.rule, where: SHOWN.test(f.where) ? f.where : 'a place whose name Trimates could not show', checked: { routes: c.routes, answers, ...(check ? { check } : {}), ...(own ? { own } : {}), ...(measured ? { measured } : {}), ...(c.read ? { read: c.read } : {}), ...(counted ? { counted } : {}), ...(c.besides?.length ? { besides: c.besides.map(({ route, part }) => ({ route, part })) } : {}), ...(c.onOne !== undefined ? { onOne: true as const } : {}), ...(c.unprobed !== undefined ? { unprobed: unprobedOf(c.unprobed)! } : {}), ...(c.notRead !== undefined ? { notRead: notReadOf(list(c.notRead)) } : {}), ...(sizesOf(c.sizes) ? { sizes: sizesOf(c.sizes)! } : {}) } };
}
const count = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 100_000;
function compareOf(v: unknown): RecordedCompare | undefined {
  const c = (v ?? {}) as Partial<RecordedCompare>;
  if (!count(c.compared) || !Array.isArray(c.left) || typeof c.signIn !== 'boolean' || typeof c.pages !== 'boolean') return undefined;
  const left = c.left.filter((l) => l && LEFT.includes(l.left) && count(l.count) && l.count > 0);
  const f = (c.files ?? {}) as Partial<Files>;
  const files = count(f.checked) && count(f.before) && count(f.unchecked) ? { checked: f.checked, before: f.before, unchecked: f.unchecked } : undefined;
  const untested = Array.isArray(c.untested) ? c.untested.slice(0, 40).map((a) => (typeof a === 'string' && /^[\w@.+-]*(?:\/[\w@.+-]+)*$/.test(a) && a.length <= 200 ? a : 'an app Trimates could not name')) : [];
  return { compared: c.compared, left, signIn: c.signIn, pages: c.pages, ...(files ? { files } : {}), ...(untested.length ? { untested } : {}), ...(count(c.refused) && c.refused ? { refused: c.refused } : {}) };
}

const LEFT_SAID: Record<Left, [string, string]> = {
  parameter: ['has a parameter in its path', 'have a parameter in their path'],
  example: ['is a write route with no example request in kerckhoffs.brief.json', 'are write routes with no example request in kerckhoffs.brief.json'],
  route: ['is not a route Trimates can send a request to', 'are not routes Trimates can send a request to'],
  cap: ['was past the most a VM compares', 'were past the most a VM compares'],
  unsteady: ['answered the same request two ways before any fix', 'answered the same request two ways before any fix'],
  status: ['answered 404, 405, 429 or 5xx before any fix', 'answered 404, 405, 429 or 5xx before any fix'],
  unreachable: ['did not answer before any fix', 'did not answer before any fix'],
  unreached: ["was not reached before the control's time ran out", "were not reached before the control's time ran out"],
};
const routes = (n: number) => `${n} ${n === 1 ? 'route' : 'routes'}`;
const CSP_FIXES = new Set(['csp-missing', 'csp-unsafe']);

// How many routes were compared after the fixes, and how many were not, by why; and of the pages' own files,
// that each still loaded only when every one was checked.
export function comparedText(c: RecordedCompare): string {
  const left = c.left.reduce((n, l) => n + l.count, 0);
  const f = c.pages ? c.files : undefined;
  const all = !!f && f.checked > 0 && f.before === 0 && f.unchecked === 0;
  const files = f && f.checked + f.before + f.unchecked > 0 && !all
    ? ` Of the pages' own scripts and stylesheets, ${[`${f.checked} ${f.checked === 1 ? 'was' : 'were'} checked and still loaded`, ...(f.before ? [`${f.before} already failed before any fix`] : []), ...(f.unchecked ? [`${f.unchecked} ${f.unchecked === 1 ? 'was' : 'were'} not checked`] : [])].join(', ').replace(/, ([^,]*)$/, ', and $1')}.`
    : '';
  return `After the fixes, ${routes(c.compared)} ${c.compared === 1 ? 'was' : 'were'} sent an ordinary request and answered as before${all ? ", and each page's own scripts and stylesheets still loaded" : ''}.${c.refused ? ` ${c.refused === c.compared ? (c.refused === 1 ? 'It' : 'All of them') : `${c.refused} of them`} refused it, before and after, so whether a request ${c.refused === 1 ? 'it accepts' : 'they accept'} still works was not checked.` : ''}${left ? ` ${routes(left)} ${left === 1 ? 'was' : 'were'} not compared: ${c.left.map((l) => `${l.count} ${LEFT_SAID[l.left][l.count === 1 ? 0 : 1]}`).join(', ')}.` : ''}${files}${c.untested?.length ? ` Not checked after the fixes: ${c.untested.map((a) => a || 'the app at the top of the repository').join(', ')}.` : ''}`;
}

// What was checked before the branch was offered, as the question, the pull request and the merge commit say
// it: each fix, what the probe and the ordinary requests showed, and what was not checked.
export function checkedText(state: Pick<BranchState, 'proof' | 'checked' | 'compared'>): string {
  const lines: string[] = [];
  const c = state.compared;
  if (!state.checked) lines.push('Trimates has no record of what was checked of these fixes.');
  else {
    const proved = state.checked.filter((f) => !f.checked.read && !f.checked.measured);
    if (proved.length) lines.push('Each fix was checked in a fresh copy of the app after the change:');
    for (const f of proved) {
      const answers = f.checked.answers.map((a) => `${a.route} still answers ${a.status} to ${a.signIn ? 'a sign-in with a wrong password' : 'an ordinary request'}, as before`);
      lines.push(`- ${f.rule} at ${f.where}: Trimates ran the same check on ${f.checked.routes.join(', ')} and no longer saw it${answers.length ? `; ${answers.join('; ')}` : ''}.${stillToCheck(f.checked)}`);
    }
    const read = state.checked.filter((f) => f.checked.read);
    if (read.length) lines.push('Trimates found these problems by reading the code and has not seen them happen. What was checked after the change:');
    for (const f of read) lines.push(`- ${f.rule} at ${f.where}: ${READ_AGAIN_SAID}.${stillToCheck(f.checked)}`);
    const designed = state.checked.flatMap((f) => (f.checked.measured ? [{ ...f, measured: f.checked.measured }] : []));
    if (designed.length) lines.push('These design edits were measured in a VM, beside the same pages without them:');
    for (const f of designed) lines.push(`- ${f.rule} at ${f.where}: ${measuredSaid(f.measured)}${stillToCheck(f.checked)}`);
    const offers = state.checked.filter((f) => f.offer !== undefined);
    if (offers.length) lines.push("These change what the app's users get, and each was offered and taken on its own:");
    for (const f of offers) lines.push(`- ${f.rule} at ${f.where}: "${asData(f.offer!, MAX_SAID)}"`);
    lines.push(c ? comparedText(c) : 'Trimates has no record of which other routes still answered as before after the fixes.');
    if (c?.signIn) lines.push('The sign-in was tried only with a wrong password, so this does not show that a correct password still works.');
    if (c?.pages) lines.push("Each page's Content-Security-Policy was checked against the page's own inline scripts and styles, inline event handlers, and script and style origins; scripts that load other scripts were not checked.");
    if (state.checked.some((f) => CSP_FIXES.has(f.rule))) lines.push('Images, fonts, frames, forms and requests made by scripts were not checked against the new Content-Security-Policy.');
    for (const f of state.checked.filter((x) => x.rule === 'cors-origin')) lines.push(`Trimates doesn't know which other sites should be able to read ${f.checked.routes.join(', ')}, so that was not checked.`);
    lines.push('Only these requests were checked.');
  }
  if (state.checked?.some((f) => f.checked.read)) lines.push('The fixes for what was found by reading are not proved.');
  if (state.proof === 'not-reproved') lines.push('Each fix was checked on its own, but no VM checked the branch as a whole as it ends.');
  else if (state.proof === 'to-check') lines.push('The branch is not proved until you have checked what is named above.');
  else if (!state.proof && state.checked) lines.push('Trimates has no record of whether the branch as a whole was checked.');
  lines.push(state.checked ? ownChecksAll(state.checked.map((f) => f.checked.own)) : "Trimates has no record of whether the project's own tests were run.");
  return lines.join('\n');
}

export type Commit = { id: string; subject: string };
export type Commits = { count: number; listed: Commit[] };
export type BranchState = {
  branch: string;
  // The commit the fix run made the branch at, which is what is merged or pushed, whatever the name points to later.
  tip: string;
  // The branch checked out in the folder and its commit, or undefined when HEAD is detached.
  current?: { name: string; commit: string };
  // What a merge into the current branch brings in.
  fixes: Commits;
  // Whether it brings in a lock file, or more in one.
  locks: boolean;
  // Tracked files with changes not committed; untracked files are left to git, which refuses to overwrite one.
  dirty: boolean;
  // Where a push goes, as git would push there; what of the branch it did not have at the last fetch; and how
  // many of those are not fixes but commits from the branch checked out here, which the push would publish too.
  remote?: { name: string; url: string; repo?: string; missing: Commits; others: number };
  // Whether a VM checked the branch as a whole, and what was checked of each fix, as the fix run recorded it.
  proof?: BranchProof;
  checked?: RecordedFix[];
  compared?: RecordedCompare;
};

async function commits(range: string[], root: string, env: NodeJS.ProcessEnv, signal?: AbortSignal): Promise<Commits | { error: string }> {
  const count = await git(['rev-list', '--count', ...range], root, env, signal);
  const list = await git(['log', `--max-count=${LISTED}`, '--format=%h%x00%s', ...range], root, env, signal);
  if (count.code !== 0 || list.code !== 0) return { error: `git could not list the commits: ${firstLine(count.stderr || list.stderr)}` };
  const listed = list.stdout.split('\n').filter(Boolean).map((l) => {
    const [id = '', subject = ''] = l.split('\0');
    return { id, subject: subject.replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 200) || '(no message)' };
  });
  return { count: Number(count.stdout.trim()) || 0, listed };
}

// What merging the branch would bring in, and where it could go, if a fix run made it and it has not moved.
export async function branchState(root: string, branch: string, trimatesHome: string, env: NodeJS.ProcessEnv, signal?: AbortSignal): Promise<BranchState | { error: string }> {
  if (!FIX_BRANCH.test(branch)) return { error: `${branch.slice(0, 80)} is not a branch a fix run made` };
  const exists = await git(['rev-parse', '--verify', '--quiet', `refs/heads/${branch}^{commit}`], root, env, signal);
  if (exists.code !== 0) return { error: `There is no branch ${branch} in this repository` };
  const made = recorded(trimatesHome, branch);
  if (!made || made.branch !== branch || made.repo !== real(root)) return { error: `Trimates has no record of making ${branch} in this repository, so it will not merge or push it` };
  const tip = exists.stdout.trim();
  if (tip !== made.commit) return { error: `${branch} has moved since the fix run made it at ${made.commit.slice(0, 7)}, so Trimates will not merge or push it` };
  const head = await git(['symbolic-ref', '--quiet', '--short', 'HEAD'], root, env, signal);
  const at = await git(['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'], root, env, signal);
  const current = head.code === 0 && at.code === 0 ? { name: head.stdout.trim(), commit: at.stdout.trim() } : undefined;
  const fixes = await commits([tip, '--not', 'HEAD'], root, env, signal);
  if ('error' in fixes) return fixes;
  const brought = await git(['diff', '--name-only', '-z', '--no-renames', `HEAD...${tip}`], root, env, signal);
  if (brought.code !== 0) return { error: `git could not list the files it changes: ${firstLine(brought.stderr)}` };
  const status = await git(['status', '--porcelain', '--untracked-files=no', '--ignore-submodules=dirty'], root, env, signal);
  if (status.code !== 0) return { error: `git could not tell whether the folder has changes: ${firstLine(status.stderr)}` };
  const remotes = await git(['remote'], root, env, signal);
  const names = remotes.stdout.split('\n').filter(Boolean);
  const name = names.includes('origin') ? 'origin' : names.length === 1 ? names[0]! : undefined;
  let remote: BranchState['remote'];
  if (name) {
    const urls = await pushUrls(root, name, env, signal);
    if ('error' in urls) return urls;
    if (urls.length === 1) {
      // What the remote has is known only from the last fetch, which reads the fetch address: from another
      // address, the commits a push would publish cannot be told.
      const fetched = await git(['remote', 'get-url', name], root, env, signal);
      if (fetched.code !== 0 || fetched.stdout.trim() !== urls[0]) return { error: `${name} fetches from one address and pushes to another, so Trimates cannot tell which commits a push would publish` };
      const missing = await commits([tip, '--not', `--remotes=${name}`], root, env, signal);
      if ('error' in missing) return missing;
      const fixesMissing = await git(['rev-list', '--count', tip, '--not', `--remotes=${name}`, 'HEAD'], root, env, signal);
      if (fixesMissing.code !== 0) return { error: `git could not list the commits: ${firstLine(fixesMissing.stderr)}` };
      const repo = githubRepo(urls[0]!);
      remote = { name, url: shownUrl(urls[0]!), ...(repo ? { repo } : {}), missing, others: missing.count - (Number(fixesMissing.stdout.trim()) || 0) };
    } else if (urls.length > 1) return { error: `${name} pushes to ${urls.length} addresses, and Trimates pushes to one it can show you` };
  }
  return { branch, tip, ...(current ? { current } : {}), fixes, locks: brought.stdout.split('\0').some(isLockPath), dirty: status.stdout.trim() !== '', ...(remote ? { remote } : {}), ...(made.proof ? { proof: made.proof } : {}), ...(made.fixes ? { checked: made.fixes } : {}), ...(made.compared ? { compared: made.compared } : {}) };
}

async function pushUrls(root: string, name: string, env: NodeJS.ProcessEnv, signal?: AbortSignal): Promise<string[] | { error: string }> {
  const r = await git(['remote', 'get-url', '--push', '--all', name], root, env, signal);
  if (r.code !== 0) return { error: `git could not say where ${name} pushes to: ${firstLine(r.stderr)}` };
  return r.stdout.split('\n').map((l) => l.trim()).filter(Boolean);
}

// The commit the person was asked about, merged into the branch they were on, which must still be checked out
// at the commit it was on then.
export async function mergeLocally(root: string, state: BranchState, env: NodeJS.ProcessEnv, signal?: AbortSignal): Promise<{ merged: string } | { error: string }> {
  const head = await git(['symbolic-ref', '--quiet', '--short', 'HEAD'], root, env, signal);
  const at = await git(['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'], root, env, signal);
  if (!state.current || head.stdout.trim() !== state.current.name || at.stdout.trim() !== state.current.commit) return { error: 'the folder moved to another commit or branch after you were asked' };
  // Trimates' git cannot run a signing program, so a merge commit signed by the person's settings would fail.
  const r = await git(['-c', 'commit.gpgsign=false', 'merge', '--no-ff', '--no-edit', '-m', `Merge branch '${state.branch}'`, '-m', checkedText(state), state.tip], root, withAttributes(env), signal);
  if (r.code === 0) {
    const done = await git(['rev-parse', 'HEAD'], root, env, signal);
    return { merged: done.stdout.trim() };
  }
  // A merge stopped halfway leaves the folder in its middle: put it back as it was.
  const conflicted = await git(['diff', '--name-only', '--diff-filter=U'], root, env, signal);
  await git(['merge', '--abort'], root, withAttributes(env), signal);
  const files = conflicted.stdout.split('\n').filter(Boolean);
  return { error: r.stopped ?? (files.length ? `the branch conflicts with ${files.slice(0, 10).join(', ')}` : `git could not merge it: ${firstLine(r.stderr || r.stdout)}`) };
}

// The commit the person was asked about, to the one address they were shown. git is given the remote's name, not
// its address: an address is looked up as a remote's name first and rewritten again, so it could go elsewhere.
export async function pushBranch(root: string, state: BranchState, env: NodeJS.ProcessEnv, signal?: AbortSignal): Promise<{ pushed: true } | { error: string }> {
  const remote = state.remote!;
  const urls = await pushUrls(root, remote.name, env, signal);
  if ('error' in urls) return urls;
  if (urls.length !== 1 || shownUrl(urls[0]!) !== remote.url) return { error: `${remote.name} now pushes somewhere other than you were shown` };
  const r = await git(['push', '--no-verify', '--recurse-submodules=no', remote.name, `${state.tip}:refs/heads/${state.branch}`], root, env, signal);
  return r.code === 0 ? { pushed: true } : { error: r.stopped ?? `git could not push it: ${firstLine(r.stderr)}` };
}

export async function openPullRequest(gh: string, root: string, repo: string, branch: string, base: string, title: string, body: string, env: NodeJS.ProcessEnv, signal?: AbortSignal): Promise<{ url: string } | { error: string }> {
  const r = await run(gh, ['pr', 'create', '--repo', repo, '--head', branch, '--base', base, '--title', title, '--body', body], root, env, signal);
  const url = r.stdout.split('\n').map((l) => l.trim()).find((l) => /^https:\/\/[^\s]+\/pull\/\d+$/.test(l));
  if (r.code === 0 && url) return { url };
  return { error: r.stopped ?? `gh could not open the pull request: ${firstLine(r.stderr || r.stdout)}` };
}
