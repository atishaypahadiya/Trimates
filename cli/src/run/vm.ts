import { spawn, spawnSync } from 'node:child_process';
import { accessSync, closeSync, constants, existsSync, fstatSync, openSync, readSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { basename, delimiter, dirname, isAbsolute, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AccountsInput } from './accounts.js';
import type { ControlInput } from './control.js';
import type { CountInput } from './count.js';
import { joinLast } from './last-writes.js';
import type { PlansInput } from './plan.js';
import { type CheckResult, readCheckResults } from './project-checks.js';
import { gitHubLeftSaid, gitHubPrivateSaid } from './github-deps.js';
import { type AppRecipe, REGISTRIES } from './recipe.js';
import { oneLine } from '../tools/paths.js';
import { type Door, type Way, waysInto, withDoor } from './look-door.js';
import { readSeen, type Seen } from './started-app.js';
// @ts-expect-error: the guest's own script, plain JavaScript, which the package ships beside dist
import { plainWords } from '../../vmrun/guest/hide.mjs';
// @ts-expect-error: the guest's own script, plain JavaScript, which the package ships beside dist
import { ANSI, errorLine, lastLines, logLines } from '../../vmrun/guest/reasons.mjs';

// The runner Trimates ships, beside its own code: dist/run/vm.js and src/run/vm.ts both sit two folders below it.
export const LAUNCHER = fileURLToPath(new URL('../../vmrun/host/launch.sh', import.meta.url));
// The app listens here inside the VM, told by PORT; nothing outside the VM can reach it.
export const APP_PORT = 3000;
export const RUN_MINUTES = 30;
const RUN_TIMEOUT_MS = RUN_MINUTES * 60_000;
const PLANS_MS = 10 * 60_000;
// A build, which the VM ends after five minutes, and a start.
const TRY_MS = 8 * 60_000;
export const ACCOUNTS_MINUTES = 3;
const ACCOUNTS_MS = ACCOUNTS_MINUTES * 60_000;
export const COUNT_MINUTES = 10;
const COUNT_MS = COUNT_MINUTES * 60_000;
const KILL_GRACE_MS = 30_000;
// The VM stays up this much longer than its pages may be read, so that the Mac is the one that ends it.
export const HOLD_MORE_S = 30;
const MAX_JSON = 5 * 1024 * 1024;

// vm: the VM the run made, and whether Lima no longer lists it once the runner has ended.
export type VmMade = { name: string; gone: boolean };
// fonts: a build there was given answers in place of Google Fonts (vmrun/guest/fonts.mjs).
// seen: what the VM saw answering on the app's port, when it wrote a record Trimates can read.
// start: how starting went, as the VM's start.mjs said it: where the app answered, how many tries it took, the
// settings it was given made-up values for, and what it still needed, the first thing that failed first.
// status, path: what the answer was to, and its status; address: where in the VM it was asked. Never what it said.
export type VmStart = { port?: number; status?: number; path?: string; address?: string; attempts?: number; added?: string[]; needs?: string[]; alone?: true };
// addresses: what the app ships from other origins, as vmrun/guest/addresses.mjs read it, when it was asked.
// checks: what the project's own checks did, one for each the request gave, or undefined for one not read.
// appStarted: something answered. Whether that is the project's server is not known here (answered.ts).
// looked: whether the app's pages were read from this Mac, when the request asked.
// tried: the same for each of the tries, or why none could be told.
export type VmResult = { looked?: { error?: string }; tried?: { error?: string }[] | { error: string }; appStarted: boolean; probeExit: number | null; probeMs?: number; report?: string; control?: string; addresses?: string; count?: string; accounts?: string; plans?: string; seen?: Seen; start?: VmStart; vm?: VmMade; checks?: (CheckResult | undefined)[]; log?: string; fonts?: true };

// What the VM says of starting comes in part from the app's own log, its secrets hidden there: plain short text only.
function readStart(x: unknown): VmStart | undefined {
  if (!x || typeof x !== 'object') return undefined;
  const s = x as Record<string, unknown>;
  const port = Number.isInteger(s.port) && (s.port as number) > 0 && (s.port as number) < 65536 ? (s.port as number) : undefined;
  const status = Number.isInteger(s.status) && (s.status as number) >= 100 && (s.status as number) < 600 ? (s.status as number) : undefined;
  const path = typeof s.path === 'string' && /^\/[\w./-]{0,200}$/.test(s.path) ? s.path : undefined;
  const address = typeof s.url === 'string' && /^http:\/\/(?:127\.0\.0\.1|\[::1\]):\d{1,5}$/.test(s.url) ? s.url : undefined;
  const attempts = Number.isInteger(s.attempts) && (s.attempts as number) >= 0 && (s.attempts as number) <= 10 ? (s.attempts as number) : undefined;
  const added = Array.isArray(s.added) ? s.added.filter((n): n is string => typeof n === 'string' && /^[A-Z][A-Z0-9_]{1,63}$/.test(n)).slice(0, 20) : undefined;
  // Whole, up to the guest's own line limit: the run hides the values in it again and only then cuts it.
  const needs = Array.isArray(s.needs) ? s.needs.filter((n): n is string => typeof n === 'string').map((n) => n.replace(/[^\x20-\x7e]/g, '').replace(/\s+/g, ' ').trim()).filter((n) => n && n.length <= 2400).slice(0, 5) : undefined;
  const out: VmStart = { ...(port ? { port } : {}), ...(status ? { status } : {}), ...(path ? { path } : {}), ...(address ? { address } : {}), ...(attempts !== undefined ? { attempts } : {}), ...(added?.length ? { added } : {}), ...(needs?.length ? { needs } : {}), ...(s.alone === true ? { alone: true as const } : {}) };
  return Object.keys(out).length ? out : undefined;
}
export const FAILED_AT = ['machine', 'wall', 'provision', 'install', 'tool', 'run', 'stopped'] as const;
export type FailedAt = (typeof FAILED_AT)[number];
// printed: the project's own words, or past the install the VM's log's, hidden in, for a reason Trimates could not read or could read only in part.
// Apart from error, which is Trimates' own words alone, so that whoever says them marks them as the project's.
export type VmFailure = { error: string; printed?: string; stage?: FailedAt; vm?: VmMade; log?: string };

// Colour codes whole: with only the escape gone, the rest of one stands before the word a line begins with.
const printable = (s: string) => s.replace(ANSI, '').replace(/[^\x20-\x7e]/g, '').slice(0, 400);
// macOS takes a socket path of 103 bytes at most, and Lima puts one in each VM's folder, named after the
// launcher's trimates-<UTC time>-<pid> and its own longest suffix.
const SOCKET_MAX = 103;
const SOCKET_TAIL = '/trimates-20261224t000000z-999999/ssh.sock.1234567890123456'.length;

const within = (path: string, dir: string) => path === dir || path.startsWith(dir.endsWith('/') ? dir : `${dir}/`);
const realOr = (p: string) => {
  try {
    return realpathSync.native(p);
  } catch {
    return p;
  }
};

// A program Trimates runs on this Mac outside any fence, so one the project could have put on PATH, in a
// folder of its own, is never it: only a real program outside the folders in avoid.
export function findProgram(name: string, env: NodeJS.ProcessEnv, avoid: string[] = []): string | undefined {
  const avoided = avoid.map(realOr);
  for (const dir of (env.PATH ?? '').split(delimiter)) {
    if (!isAbsolute(dir) || avoided.some((a) => within(realOr(dir), a))) continue;
    let real: string;
    try {
      real = realpathSync.native(join(dir, name));
      accessSync(real, constants.X_OK);
      if (!statSync(real).isFile()) continue;
    } catch {
      continue;
    }
    if (avoided.some((a) => within(real, a))) continue;
    return real;
  }
  return undefined;
}

export const findLimactl = (env: NodeJS.ProcessEnv, avoid: string[] = []) => findProgram('limactl', env, avoid);

// Why a copy cannot be run on this computer, or undefined when it can.
export function vmUnavailable(env: NodeJS.ProcessEnv, avoid: string[] = [], platform = process.platform, arch = process.arch): string | undefined {
  if (platform !== 'darwin' || arch !== 'arm64') return 'proving runs the app in a Lima VM, which Trimates supports on Macs with Apple silicon only';
  if (!findLimactl(env, avoid)) return 'proving runs the app in a Lima VM, and Lima is not installed (brew install lima)';
  if (!existsSync(LAUNCHER)) return "Trimates' VM runner is missing from its install";
  return undefined;
}

// Kerckhoffs as installed: the folder of its package and its script within it, found from the program on PATH.
export function kerckhoffsTool(binary: string): { dir: string; script: string } | { error: string } {
  let script: string;
  try {
    script = realpathSync.native(binary);
  } catch {
    return { error: 'the security check (Kerckhoffs) could not be found where PATH says it is' };
  }
  const dir = dirname(dirname(script));
  if (basename(dirname(script)) !== 'bin' || !existsSync(join(dir, 'package.json'))) return { error: 'the security check (Kerckhoffs) is not installed as a package with bin/ and package.json, so it cannot be copied into the VM' };
  const rel = relative(dir, script);
  if (rel.startsWith('..') || isAbsolute(rel)) return { error: 'the security check (Kerckhoffs) is not inside its own package' };
  return { dir, script: rel };
}

// The runner's output is data from a machine that ran someone else's code: read whole only when it is a
// plain file of a sane size, never through a link.
// The install's output is the repository's text, so a known failure is told in words of Trimates' own, and only
// one read after the install stage began.
const stale = (pm: string, lock: string) => `${lock} is out of date with a package.json; run ${pm} install and commit ${lock}`;
// true: the words say what kind of failure it was and not where, so the line that does goes beside them.
const INSTALL_FAILURES: [RegExp, string, true?][] = [
  [/^npm error .{0,120}https:\/\/storage\.googleapis\.com\/chrome-for-testing-public\//, 'Puppeteer downloads Chrome as it installs, from a site the install in the VM does not reach; set skipDownload: true in .puppeteerrc.cjs, or depend on puppeteer-core'],
  [/^(?:npm error )?gyp ERR! (?:configure|build) error/, 'a dependency builds native code with node-gyp, and that build failed in the VM; one with a prebuilt version for Linux, or no native part, installs without it', true],
  [/ERR_PNPM_OUTDATED_LOCKFILE/, stale('pnpm', 'pnpm-lock.yaml')],
  [/ERR_PNPM_BROKEN_LOCKFILE/, 'pnpm-lock.yaml is broken; run pnpm install and commit pnpm-lock.yaml'],
  [/`npm ci` can only install packages when your package\.json and package-lock\.json/, stale('npm', 'package-lock.json')],
  [/Your lockfile needs to be updated, but yarn was run with `--frozen-lockfile`|YN0028: The lockfile would have been modified/, stale('yarn', 'yarn.lock')],
  [/^npm error command git (?:--no-replace-objects )?ls-remote |^error: failed to download \S{1,200}@(?:github|gitlab|bitbucket|git\+)/, 'a dependency is installed from a git repository, which the install in the VM does not reach; depend on a published version'],
  [/^Failed to fetch .{1,80} from Google Fonts\.$|^Error while looking up import map: url not found$/, 'the build fetches fonts from Google Fonts, which the install in the VM does not reach; self-host them with next/font/local'],
  [/\bRollup failed to resolve import /, "the project's own build imports a module it could not find; run its build to see which", true],
  [/\b(?:Request failed:|Response code|status(?: ?code)?[ :=]|returned code) ?403\b/i, 'a dependency downloads a file as it installs, from a site the install in the VM does not reach'],
  [/^npm error code EUNSUPPORTEDPROTOCOL$/, "npm cannot install its workspace: dependencies: set packageManager in the workspace's package.json to the manager it uses"],
  [/^npm error code ERESOLVE$/, "npm found peer dependencies that conflict; if the project installs with --legacy-peer-deps, say so in its CI or README, or set legacy-peer-deps=true in its .npmrc"],
  [/^FATAL ERROR: .{0,120}JavaScript heap out of memory$/, 'a build ran out of memory in the VM; a start command in TRIMATES.md that needs no build avoids it'],
  [/Permission denied \(publickey\)|Please make sure you have the correct access rights|Host key verification failed/, 'a dependency is installed from a git repository over ssh, which needs a key the VM does not have; depend on a published version or an https address'],
];

const MISSING_KNOWN = new Set(['pnpm', 'yarn', 'bun', 'deno', 'npx', 'python', 'python3', 'make', 'gcc', 'g++', 'git', 'docker', 'java', 'go', 'cargo', 'turbo', 'nx', 'lerna', 'husky', 'prisma']);
// What stopped a step, in Trimates' words, and the project's own line for it where those do not say it all.
type Why = { said: string; line?: string };
const words = (l: string | undefined): string | undefined => (l ? (plainWords(l) as string) : undefined);
const why = (said: string, line?: string): Why => ({ said, ...(line ? { line: words(line)! } : {}) });
function installSaid(install: string[], node: string): Why | undefined {
  const known = INSTALL_FAILURES.find(([re]) => install.some((l) => re.test(l)));
  if (known) return why(known[1], known[2] && errorLine(logLines(install.join('\n'))));
  for (const l of install) {
    const needs = /Node version v(\d{1,3})\.[\d.]{1,20} doesn't match the required version, please use ([~^>=<]{0,2}\d{1,3}(?:\.\d{1,5}){0,2})$/.exec(l) ?? /^npm warn EBADENGINE {1,3}required: \{ node: '([~^>=<]{0,2}\d{1,3}(?:\.\d{1,5}){0,2})' \},?$/.exec(l);
    if (needs) return why(`it needs Node ${needs.at(-1)}, and the VM ran Node ${node}`);
    // A file's path and a command's name are the repository's own words, so neither is among Trimates': only the
    // TypeScript code, and a command Trimates knows by name.
    const ts = /^\S{1,160}\.[cm]?tsx?\(\d{1,7},\d{1,5}\): error (TS\d{1,5}):/.exec(l);
    // No type is wrong there: what is imported is missing, and the rest of its errors often follow from that.
    const gone = ts && install.find((x) => /^\S{1,160}\.[cm]?tsx?\(\d{1,7},\d{1,5}\): error TS(?:2307|2306|7016|2792):/.test(x));
    if (gone) return why("the project's own build imports a file or package that is not in the copy: not committed, made by a step of its own, or not installed", gone);
    if (ts) return why(`the project's own build does not type-check (${ts[1]}); run its build to see where, fix that error and run again`, l);
    const missing = /^(?:sh: \d+: |bash: (?:line \d+: )?)?([\w.-]{1,40}): (?:command )?not found$/.exec(l)?.[1];
    if (missing) return why(`a script of the install runs ${MISSING_KNOWN.has(missing) ? missing : 'a command'} that is not installed in the VM`, MISSING_KNOWN.has(missing) ? undefined : l);
  }
  return refusedDownload(install);
}

// A build that stopped at a font and was run again: what it printed the first time is not why the install failed.
function withoutFirstBuild(install: string[]): string[] {
  const out: string[] = [];
  for (const l of install) {
    if (l === 'guest: built again with answers for its fonts') out.length = out.findLastIndex((o) => /^guest: (?:build|siblings|addresses|step \d{1,2})$/.test(o)) + 1;
    else out.push(l);
  }
  return out;
}

// The VM's proxy alone answers 407, and only for an address the install may not reach. A download the project can do
// without gets one too, so this is asked for last. Only an address Trimates knows is named: any other is the project's
// text, and stands in its own line.
const DOWNLOADS = ['github.com', 'raw.githubusercontent.com', 'objects.githubusercontent.com', 'release-assets.githubusercontent.com', 'storage.googleapis.com', 'nodejs.org', 'binaries.prisma.sh', 'cdn.playwright.dev', 'fastdl.mongodb.org', 'dl.google.com', 'electronjs.org'];
const REFUSED_BY_PROXY = /\b(?:status(?: ?code)?|code|response|HTTP(?:\/\d(?:\.\d)?)?|error:?)\b[^\w]{0,4}407\b|\b407 Proxy Auth|\bERR_PNPM_FETCH_407\b/i;
const OF_PACKAGE = /^error: (?:\w+ )?script from "|^npm error path \S*node_modules\/|node_modules\/\S+ (?:pre|post)?install: Failed/;
function refusedDownload(install: string[]): Why | undefined {
  const at = install.findLastIndex((l) => REFUSED_BY_PROXY.test(l));
  if (at < 0) return undefined;
  // Its registry and not a file of a dependency's: the proxy lets an install out to 80 and 443 alone, and so does the
  // fence on this Mac.
  const port = /\bhttps?:\/\/[a-z0-9.-]{1,200}:(\d{1,5})\//i.exec(install[at]!)?.[1];
  if (port && port !== '80' && port !== '443') return why(`it takes packages from an address on port ${port}, and the VM lets an install out to ports 80 and 443 alone; use a registry on one of those`);
  const hosts = install.slice(Math.max(0, at - 10), at + 1).flatMap((l) => [...l.matchAll(/https?:\/\/([a-z0-9.-]{1,200})(?=[/:\s"')]|$)/gi)].map((m) => m[1]!.toLowerCase()));
  const host = hosts.findLast((h) => DOWNLOADS.includes(h));
  return why(`a dependency downloads a file ${host ? `from ${host} ` : ''}as it installs, ${host ? 'which' : 'from a site'} the install in the VM does not reach; a version of it that comes whole from the registry installs without that`, install.find((l) => OF_PACKAGE.test(l)) ?? install[at]);
}

// The step that failed: the guest stops at the first that does, so it is the last one named, and what an earlier step
// printed is not why. The steps it goes on past are read apart (wentWrongBefore).
const STEP = /^guest: (?:install|globals|steps|step \d{1,2}|siblings|build)$/;
const lastStep = (install: string[]) => install.slice(install.findLastIndex((l) => STEP.test(l)) + 1);

// The builds the guest goes on without, each with why it failed: what stops later is often for want of what they make.
function wentWrongBefore(install: string[], recipe: AppRecipe): { what: string; why: Why }[] {
  const out: { what: string; why: Why }[] = [];
  let from = 0;
  install.forEach((l, i) => {
    const dir = /^guest: (.{1,300}) did not build$/.exec(l)?.[1];
    // Only a folder the recipe names: a program of the project's can print such a line too.
    const known = dir !== undefined && recipe.siblings?.some((x) => (x.dir || '.') === dir);
    const own = l === 'guest: that step failed, and the app is started without it' && recipe.mayFail && recipe.build;
    if (known || own) {
      const before = install.slice(from, i);
      out.push({ what: known ? `${dir === '.' ? 'the top-level package' : dir}, which it uses, did not build` : `${oneLine(own as string).slice(0, 60)} failed`, why: installSaid(before, recipe.node ?? '22') ?? why('for a reason Trimates could not read', errorLine(logLines(before.join('\n'))) ?? lastLines(logLines(before.join('\n')), plainWords)) });
    }
    if (known || own || STEP.test(l)) from = i + 1;
  });
  return out;
}
const beforeSaid = (b: { what: string; why: Why }) => (b.why.said.startsWith('for ') ? `${b.what} ${b.why.said}` : `${b.what}: ${b.why.said}`);

function installFailure(lines: string[], recipe: AppRecipe): Why | undefined {
  const from = lines.findLastIndex((l) => l === 'launch: install');
  const after = lines.slice(from + 1);
  const end = after.findIndex((l) => /^launch: (run|probe)$/.test(l));
  const install = end < 0 ? after : after.slice(0, end);
  const missed = install.flatMap((l) => /^guest: github (\d{1,2}) (private|failed)$/.exec(l)?.slice(1, 3) ?? []);
  const repo = recipe.github?.[Number(missed[0])]?.repo;
  if (repo) return why(missed[1] === 'private' ? gitHubPrivateSaid(repo) : `a dependency in ${repo} on GitHub could not be downloaded; check the connection and run again`);
  // A registry can hand a package on to a host of its own that the lockfile never names, so the person was never
  // asked about it. The registry is named as the lockfile has it, and nothing of the log's is.
  const refused = install.map((l) => /^npm error 403 .{0,40}GET https:\/\/([a-z0-9.-]{1,200})\//.exec(l)?.[1]).find(Boolean);
  const under = (h: string) => h.split('.').slice(-2).join('.');
  const registry = refused && recipe.egress.find((h) => h !== refused && under(h) === under(refused) && !REGISTRIES.includes(h));
  if (registry) return why(`the lockfile takes packages from ${registry}, which hands them on to another address the install in the VM does not reach; install again from registry.npmjs.org and commit the lockfile`);
  const said = installSaid(lastStep(install), recipe.node ?? '22');
  // One the VM did without is the reason when the install says nothing, or stopped at a repository or a site.
  const left = !said || /git repository|does not reach/.test(said.said) ? gitHubLeftSaid(recipe.githubLeft ?? []) : undefined;
  return left ? why(left) : said;
}

// No install failure is said as an exit code alone. Past the ones Trimates knows, it names only what a strict
// pattern takes from the log: an error code, or the Yarn step it stopped at. The rest of the line is the
// repository's text, which is never passed on.
// What Yarn says along the way, never why it stopped.
const YARN_NOTICES = new Set(['YN0000', 'YN0002', 'YN0004', 'YN0005', 'YN0007', 'YN0008', 'YN0013', 'YN0019', 'YN0060', 'YN0061', 'YN0076', 'YN0086']);
const YARN_STEPS = ['Resolution step', 'Post-resolution validation', 'Fetch step', 'Link step'];
// What to do about a code the tools give, in words that hold whichever package it was about.
const REFUSED = 'the registry refused a package; one that is private needs a sign-in, and the VM has none of yours';
const NOT_THERE = 'a package or version the project names is not on the registry, or is private; run the install in a fresh clone to see which';
const NO_NETWORK = 'a download failed; check the connection and run again';
const CODES_SAID: Record<string, string> = {
  E401: REFUSED, E403: REFUSED, ERR_PNPM_FETCH_401: REFUSED, ERR_PNPM_FETCH_403: REFUSED,
  E404: NOT_THERE, ETARGET: NOT_THERE, ENOVERSIONS: NOT_THERE, ERR_PNPM_FETCH_404: NOT_THERE, ERR_PNPM_NO_MATCHING_VERSION: NOT_THERE,
  E500: NO_NETWORK, EAI_AGAIN: NO_NETWORK, ENOTFOUND: NO_NETWORK, ECONNRESET: NO_NETWORK, ECONNREFUSED: NO_NETWORK, ETIMEDOUT: NO_NETWORK, ERR_PNPM_META_FETCH_FAIL: NO_NETWORK,
  EINTEGRITY: 'a package is not the one the lockfile holds the hash of; install again and commit the lockfile',
  EBADPLATFORM: 'a package it needs has no version for Linux, which the VM runs',
  EBADENGINE: 'a package asks for another Node; set the one the project needs in engines in package.json',
  ERR_PNPM_UNSUPPORTED_ENGINE: 'a package asks for another Node; set the one the project needs in engines in package.json',
  ENOSPC: 'it filled the disk of the VM',
  ERR_PNPM_UNEXPECTED_STORE: 'its packages were installed from one pnpm store, and a later step asks for them from another',
};
function installLast(lines: string[], code: number | null, recipe: AppRecipe): Why {
  const from = lines.findLastIndex((l) => l === 'launch: install');
  const install = lines.slice(from + 1).filter((l) => l.trim() && !/^(?:guest|launch): |^time="/.test(l));
  // The guest names each step as it starts it; the command is the recipe's, which the person was shown.
  const step = lines.slice(from + 1).map((l) => /^guest: (install|build|step \d{1,2})$/.exec(l)?.[1]).findLast(Boolean);
  const command = oneLine((step?.startsWith('step ') ? recipe.steps?.[Number(step.slice(5))]?.run : step === 'build' ? recipe.build : recipe.install) ?? '').slice(0, 120);
  const itself = command ? `run ${command} in a fresh clone to see why` : 'install the project in a fresh clone to see why';
  const failed = lastStep(lines.slice(from + 1)).filter((l) => l.trim() && !/^(?:guest|launch): |^time="/.test(l));
  const printed = logLines(failed.join('\n'));
  // The line that says why, or else the last ones: whoever cannot be told the reason can still read it.
  const tail = (code === 124 ? undefined : errorLine(printed)) ?? lastLines(printed, plainWords);
  if (code === 124 && step !== undefined && step !== 'install') return why(`its build, ${command}, did not finish in 15 minutes`, tail);
  if (code === 124) {
    const step = install.map((l) => YARN_STEPS.find((s) => new RegExp(`^\\W*YN0000: \\W*${s}$`).test(l.trim()))).findLast(Boolean);
    return why(`the install did not finish in 15 minutes${step ? `; Yarn was at its ${step.toLowerCase()}` : ''}`, step ? undefined : tail);
  }
  if (command && failed.some((l) => /^\s*code: 'ERR_OSSL_EVP_UNSUPPORTED',?$/.test(l))) return why(`${command} needs an older Node than the ${recipe.node ?? '22'} in the VM: a package it builds with uses a hash that Node has refused since version 17 (ERR_OSSL_EVP_UNSUPPORTED)`);
  const codes = failed.flatMap((l) => /^npm error code (E[A-Z0-9_]{2,30})$|^\s*(?:Error: |\[)?(ERR_PNPM_[A-Z_]{3,60})\b|^\W*(YN\d{4}): /.exec(l)?.slice(1).filter(Boolean) ?? []);
  const last = codes.findLast((c) => !YARN_NOTICES.has(c));
  if (!last) {
    const step = install.map((l) => YARN_STEPS.find((s) => new RegExp(`^\\W*YN0000: \\W*${s}$`).test(l.trim()))).findLast(Boolean);
    return why(step ? `Yarn stopped at its ${step.toLowerCase()} without an error Trimates could read; ${itself}` : `${command && lines.some((l) => /^guest: (install|build|step \d{1,2})$/.test(l)) ? `${command} failed` : 'it failed'} for a reason Trimates could not read; ${itself}`, tail);
  }
  // An uppercase word can still carry a message: only codes the tools really use are named.
  if (Object.hasOwn(CODES_SAID, last)) return why(`${CODES_SAID[last]} (${last})`);
  return why(`it stopped with ${KNOWN_CODES.has(last) || /^YN\d{4}$/.test(last) ? last : 'an error code Trimates does not know'}; ${itself}`, tail);
}
// guest.sh ends the live check after 600 s, and its report with it: it stops by itself before, and names what is left.
export const PROBE_SECONDS = 570;
const KNOWN_CODES = new Set([
  'E401', 'E403', 'E404', 'E500', 'EACCES', 'EAI_AGAIN', 'EBADENGINE', 'EBADPLATFORM', 'ECONNREFUSED', 'ECONNRESET', 'EEXIST', 'EINTEGRITY', 'EJSONPARSE', 'ELIFECYCLE', 'ENOENT', 'ENOSPC', 'ENOTFOUND', 'ENOTSUP', 'ENOVERSIONS', 'EOVERRIDE', 'EPERM', 'ETARGET', 'ETIMEDOUT', 'EUSAGE',
  'ERR_PNPM_FETCH_404', 'ERR_PNPM_FETCH_401', 'ERR_PNPM_FETCH_403', 'ERR_PNPM_LOCKFILE_CONFIG_MISMATCH', 'ERR_PNPM_NO_MATCHING_VERSION', 'ERR_PNPM_PEER_DEP_ISSUES', 'ERR_PNPM_UNSUPPORTED_ENGINE', 'ERR_PNPM_WORKSPACE_PKG_NOT_FOUND', 'ERR_PNPM_RECURSIVE_RUN_FIRST_FAIL', 'ERR_PNPM_LIFECYCLE', 'ERR_PNPM_META_FETCH_FAIL', 'ERR_PNPM_ENOENT',
]);

function readOut(path: string): string | undefined {
  let fd: number;
  try {
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch {
    return undefined;
  }
  try {
    const st = fstatSync(fd);
    if (!st.isFile() || st.size > MAX_JSON) return undefined;
    const buf = Buffer.alloc(st.size);
    let at = 0;
    while (at < st.size) {
      const got = readSync(fd, buf, at, st.size - at, at);
      if (!got) break;
      at += got;
    }
    return buf.subarray(0, at).toString('utf8');
  } finally {
    closeSync(fd);
  }
}

function killGroup(pid: number, signal: NodeJS.Signals) {
  try {
    process.kill(-pid, signal);
  } catch {}
}

// Where a VM run is, as the launcher says it: making the VM, installing, starting the app, probing.
export const VM_STAGES = ['vm', 'install', 'start', 'probe', 'count', 'checks'] as const;
export type VmStage = (typeof VM_STAGES)[number];
const STAGE_SAID: Record<string, VmStage> = { provision: 'vm', install: 'install', run: 'start', probe: 'probe', count: 'count', checks: 'checks' };

export type VmRequest = {
  // Send back the end of the app's log when it does not start, its secrets hidden: a model works out the next recipe from it.
  log?: true;
  bundle: string;
  sha: string;
  dir: string;
  recipe: AppRecipe;
  tool: { dir: string; script: string };
  // Trimates' own ordinary requests, sent in the VM before the probe (vmrun/guest/control.mjs).
  control?: ControlInput;
  // The commit the fixes stand on, and the routes to ask of its code too, on the same database (vmrun/guest/carry.mjs).
  carry?: { sha: string; routes: string[] };
  // Claims to try on the copy, once the probe is done (vmrun/guest/plan.mjs).
  plans?: PlansInput;
  // Count what these routes cost as the tables grow, on the copy's own Postgres, once the probe is done
  // (vmrun/guest/count.mjs).
  count?: CountInput;
  // Make two people who can sign in to the copy, before the probe (vmrun/guest/accounts.mjs).
  accounts?: AccountsInput;
  // What the copy's own Postgres is known by, made for this run alone: rows go to no other.
  mark?: string;
  // Read what the app ships from other origins: after this build, when one does not run already, from the
  // first of these folders it leaves. held: the built folders of other apps it serves, from the top.
  addresses?: { build?: string; out: string[]; held?: string[] };
  // Where the scan on this Mac located a secret, and in which commit, so the VM can hide each in all it sends back.
  // Never the values themselves.
  secrets?: { at: string; located: { file: string; line: number; column?: number; length?: number; prefix?: string }[] };
  // The project's own checks, run after the probe against this checkout's build, within budget seconds.
  // browser: the folder whose own Playwright downloads Chromium for them, in the install stage.
  checks?: { list: { dir: string; run: string }[]; budget: number; browser?: string };
  out: string;
  env: NodeJS.ProcessEnv;
  home: string;
  // Folders whose programs are never run here: the project's.
  avoid: string[];
  signal?: AbortSignal;
  launcher?: string;
  timeoutMs?: number;
  onStage?: (stage: VmStage) => void;
  // Read the app's pages from this Mac, once it is up and before anything else is sent to it: at is given the one port that
  // leads there, for as long as it runs and at most seconds.
  // tries: then once more for each of these, on the same copy built and started again with only these files changed; n says
  // which, from 1. Nothing else is asked of the app in such a VM. ways stands in for ssh in a test.
  look?: { seconds: number; at: (door: Door, signal: AbortSignal, n: number) => Promise<void>; ways?: Way[]; tries?: { path: string; content: string | null }[][] };
};

export const VM_PROVER = { unavailable: (env: NodeJS.ProcessEnv, avoid: string[]) => vmUnavailable(env, avoid), tool: kerckhoffsTool, run: (r: VmRequest) => runInVm(r) };

const TRY_SAID: Record<string, string> = { unbuilt: 'the app did not build with it', unstarted: 'the app did not start with it' };
function triedOf(given: unknown, looks: { error?: string }[]): NonNullable<VmResult['tried']> {
  const { whole, each } = (given ?? {}) as { whole?: unknown; each?: unknown };
  if (whole === 'build') return { error: 'it could not be built a second time in the VM, where nothing on the internet can be reached' };
  if (whole === 'files') return { error: 'a file could not be put back in the VM as it was' };
  if (!Array.isArray(each)) return { error: 'the VM tried none of them' };
  return looks.map((l, i) => (each[i] === 'up' ? l : { error: TRY_SAID[String(each[i])] ?? 'the VM did not try it' }));
}

// One copy of the app in a fresh VM, Kerckhoffs probing it there, and the VM deleted after.
export function runInVm(r: VmRequest): Promise<VmResult | VmFailure> {
  const limaHome = r.env.LIMA_HOME ?? join(r.home, '.lima');
  if (Buffer.byteLength(limaHome) + SOCKET_TAIL > SOCKET_MAX) return Promise.resolve({ error: `Lima keeps each VM's socket under ${limaHome}, and that path is too long for macOS: set LIMA_HOME to a shorter folder`, stage: 'machine' });
  const recipeFile = join(r.out, 'recipe.json');
  writeFileSync(
    recipeFile,
    JSON.stringify({
      sha: r.sha,
      dir: r.dir,
      ...(r.recipe.install ? { install: r.recipe.install } : {}),
      ...(r.recipe.build ? { build: r.recipe.build, ...(r.recipe.mayFail ? { mayFail: true } : {}) } : {}),
      ...(r.recipe.examples?.length ? { examples: r.recipe.examples } : {}),
      ...(r.recipe.siblings?.length ? { siblings: r.recipe.siblings } : {}),
      ...(r.recipe.envFiles?.length ? { envFiles: r.recipe.envFiles } : {}),
      ...(r.recipe.spare?.length ? { spare: r.recipe.spare } : {}),
      ...(r.recipe.spareShapes ? { spareShapes: r.recipe.spareShapes } : {}),
      ...(r.recipe.globals?.length ? { globals: r.recipe.globals } : {}),
      ...(r.recipe.steps?.length ? { steps: r.recipe.steps.map(({ dir, run, env }) => ({ dir, run, ...(env ? { env } : {}) })) } : {}),
      ...(r.recipe.links?.length ? { links: r.recipe.links } : {}),
      ...(r.recipe.folders?.length ? { folders: r.recipe.folders } : {}),
      ...(r.recipe.beside ? { beside: true } : {}),
      start: r.recipe.start,
      port: r.recipe.port ?? APP_PORT,
      ready: ['/', ...(r.recipe.ready ?? []).filter((p) => p !== '/')].slice(0, 5),
      egress: r.recipe.egress,
      ...(r.recipe.github?.length ? { github: r.recipe.github } : {}),
      env: r.recipe.env,
      ...(r.recipe.appDir !== undefined ? { appDir: r.recipe.appDir } : {}),
      ...(r.recipe.installDir !== undefined ? { installDir: r.recipe.installDir } : {}),
      ...(r.recipe.services?.length ? { services: r.recipe.services } : {}),
      ...(r.recipe.store ? { store: r.recipe.store } : {}),
      ...(r.recipe.mail ? { mail: true } : {}),
      ...(r.recipe.migrate?.length ? { migrate: r.recipe.migrate } : {}),
      ...(r.recipe.seed?.length ? { seed: r.recipe.seed } : {}),
      ...(r.recipe.devVars ? { devVars: true } : {}),
      ...(r.recipe.node ? { node: r.recipe.node } : {}),
      ...(r.recipe.bun ? { bun: true } : {}),
      ...(r.recipe.shapes && Object.keys(r.recipe.shapes).length ? { shapes: r.recipe.shapes } : {}),
      ...(r.log ? { log: true } : {}),
      ...(r.look ? { hold: r.look.seconds + HOLD_MORE_S } : {}),
      ...(r.look?.tries?.length ? { tries: r.look.tries } : {}),
      probe: [r.tool.script, '{dir}', '--out', '{out}', '--live', '{url}', '--requests-only', '--time', String(PROBE_SECONDS)],
      ...(r.control ? { control: r.control } : {}),
      ...(r.carry?.routes.length ? { carry: r.carry } : {}),
      ...(r.plans?.plans.length ? { plans: r.plans } : {}),
      ...(r.count ? { count: r.count } : {}),
      ...(r.accounts ? { accounts: r.accounts } : {}),
      ...(r.mark ? { mark: r.mark } : {}),
      ...(r.addresses ? { addresses: r.addresses } : {}),
      ...(r.secrets ? { secrets: { at: r.secrets.at, located: r.secrets.located.slice(0, 200) } } : {}),
      ...(r.checks?.list.length ? { checks: r.checks.list, checksBudget: r.checks.budget, ...(r.checks.browser !== undefined ? { browser: r.checks.browser } : {}) } : {}),
    }),
    { mode: 0o600 },
  );
  const limactl = findLimactl(r.env, r.avoid);
  if (!limactl) return Promise.resolve({ error: 'Lima is not installed (brew install lima)' });
  // Only what the runner needs: the person's keys and settings stay out of it, and out of the VM. The system's
  // folders come first, so no other program there stands in for one of theirs.
  const env: Record<string, string> = {
    PATH: ['/usr/bin', '/bin', '/usr/sbin', '/sbin', dirname(limactl), dirname(process.execPath)].join(delimiter),
    HOME: r.home,
    LANG: 'C',
    // A busy machine is said at once rather than waited out for ten minutes.
    VMRUN_WAIT_S: '30',
    ...(r.env.LIMA_HOME ? { LIMA_HOME: r.env.LIMA_HOME } : {}),
  };
  const args = [r.launcher ?? LAUNCHER, '--bundle', r.bundle, '--recipe', recipeFile, '--tool', r.tool.dir, '--out', r.out, ...(r.look ? ['--hold'] : [])];

  return new Promise((settle) => {
    if (r.signal?.aborted) return settle({ error: 'the run was stopped before the VM was made', stage: 'stopped' });
    // From /, so nothing the runner runs reads the project's repository or its settings by where it started.
    const child = spawn('/bin/bash', args, { cwd: '/', env, detached: true, stdio: [r.look ? 'pipe' : 'ignore', 'ignore', 'pipe'] });
    child.stdin?.on('error', () => {});
    let said = '';
    let stopped: string | undefined;
    let killer: NodeJS.Timeout | undefined;
    const ended = new AbortController();
    const turns = 1 + (r.look?.tries?.length ?? 0);
    const looks: Promise<{ error?: string }>[] = [];
    // TERM first: the runner's trap deletes the VM before it exits.
    // Once only: the signal goes to the whole group, so a second one would end the program that deletes the VM.
    const stop = (why: string) => {
      if (stopped) return;
      stopped = why;
      ended.abort();
      if (child.pid) killGroup(child.pid, 'SIGTERM');
      killer ??= setTimeout(() => child.pid && killGroup(child.pid, 'SIGKILL'), KILL_GRACE_MS);
    };
    const limit = (r.timeoutMs ?? RUN_TIMEOUT_MS) + (r.checks?.list.length ? r.checks.budget * 1000 : 0) + (r.count ? COUNT_MS : 0) + (r.accounts ? ACCOUNTS_MS : 0) + (r.plans ? PLANS_MS : 0) + (r.look ? (r.look.seconds + HOLD_MORE_S) * 1000 * turns + (turns - 1) * TRY_MS : 0);
    const timer = setTimeout(() => stop(`the VM run took longer than ${Math.round(limit / 60_000)} minutes`), limit);
    const onAbort = () => stop('the run was stopped while the app was being proved');
    r.signal?.addEventListener('abort', onAbort, { once: true });
    const look = async ({ seconds, at, ways }: NonNullable<VmRequest['look']>, n: number, after?: Promise<unknown>): Promise<{ error?: string }> => {
      await after;
      const late = AbortSignal.timeout(seconds * 1000);
      const signal = AbortSignal.any([ended.signal, late]);
      try {
        const name = /^launch: creating (trimates-[\w-]+) \(/m.exec(said)?.[1] ?? '';
        await withDoor(ways ?? waysInto({ name, port: r.recipe.port ?? APP_PORT, limactl, limaHome, env }), signal, (door) => at(door, signal, n));
        return {};
      } catch (e) {
        return { error: late.aborted ? `its pages were not read within ${seconds} second${seconds === 1 ? '' : 's'}` : (e as Error).message };
      } finally {
        if (n === turns - 1) child.stdin!.end('done\n');
        else child.stdin!.write('next\n');
      }
    };
    let partial = '';
    let at: VmStage | undefined;
    child.stderr!.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      if (said.length < 64 * 1024) said += text;
      if (!r.onStage && !r.look) return;
      const lines = (partial + text).split('\n');
      partial = lines.pop()!.slice(-256);
      for (const line of lines) {
        if (r.look && /^launch: (?:up|down)$/.test(line) && !ended.signal.aborted && looks.length < turns) {
          // The VM waits for no answer where the app did not come up.
          if (line === 'launch: up') looks.push(look(r.look, looks.length, looks.at(-1)));
          else if (looks.push(Promise.resolve({})) === turns) child.stdin!.end('done\n');
        }
        const m = /^launch: (?:(creating) |(provision|install|run|probe|count|checks)$)/.exec(line);
        const stage = m ? (m[1] ? 'vm' : STAGE_SAID[m[2]!]) : undefined;
        if (stage && stage !== at) r.onStage?.((at = stage));
      }
    });
    const finish = async (code: number | null) => {
      ended.abort();
      const [first, ...others] = await Promise.all(looks);
      const looked = r.look && (first ?? { error: `the app did not answer on port ${r.recipe.port ?? APP_PORT} in the VM` });
      clearTimeout(timer);
      clearTimeout(killer);
      r.signal?.removeEventListener('abort', onAbort);
      const lines = said.split('\n').map(printable).filter(Boolean);
      const last = (prefix: RegExp) => lines.filter((l) => prefix.test(l)).at(-1);
      // Gone only when Lima answers and no longer lists it: a list that fails says nothing.
      const name = last(/^launch: creating trimates-[\w-]+ \(/)?.match(/^launch: creating (trimates-[\w-]+) \(/)?.[1];
      const listed = name ? spawnSync(limactl, ['list', '-q'], { cwd: '/', env, timeout: 10_000, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }) : undefined;
      const vm: VmMade | undefined = name ? { name, gone: listed?.status === 0 && !listed.stdout.split('\n').includes(name) } : undefined;
      const done = (x: VmResult | VmFailure) => settle(vm ? { ...x, vm } : x);
      const stage = last(/^launch: (provision|install|run)$/)?.slice(8) as VmFailure['stage'] | undefined;
      if (stopped) return done({ error: stopped, stage: 'stopped' });
      if (code === 75) return done({ error: `this Mac was not free for a VM: ${last(/not started after|waiting, not running alongside/)?.replace(/^.*?: (not started after \d+ s: |waiting, not running alongside: )/, '') ?? 'something else was running'}`, stage: 'machine' });
      const hole = code === 3 ? last(/^launch: (?:open|unsure)$/) : undefined;
      if (hole) return done({ error: hole === 'launch: open' ? 'the copy could reach the internet or this Mac, so your app was not started in it' : 'nothing showed that the copy was cut off from the internet and this Mac, so your app was not started in it', stage: 'wall' });
      if (code === 3) return done({ error: 'the VM had a mount of this Mac, a port forwarded to it, or a wall that did not hold, so the app was not started in it', stage: 'wall' });
      const macWall = code === 4 ? last(/^launch: the wall on this Mac: /)?.replace(/^launch: the wall on this Mac: /, '') : undefined;
      if (macWall) return done({ error: macWall, stage: 'wall' });
      if (code !== 0) {
        // The install's own output goes to the launcher's log, not to what it says here.
        const kept = readOut(join(r.out, 'launch.log'))?.slice(-512 * 1024).split('\n').map(printable).filter(Boolean) ?? [];
        const logged = stage === 'install' ? kept : [];
        const install = withoutFirstBuild(logged.includes('launch: install') ? logged : lines);
        const told = last(/^launch: (?!provision$|install$|run$|probe$|count$|checks$|creating )/)?.slice(8);
        const read = told === undefined && stage === 'install' ? (installFailure(install, r.recipe) ?? installLast(install, code, r.recipe)) : undefined;
        // What failed before, and was gone on past, is said before what stopped it.
        const before = read ? wentWrongBefore(install, r.recipe).slice(0, 1) : [];
        const said = told ?? (read && [...before.map(beforeSaid), read.said].join('; after that, '));
        // Any other step is Trimates' own or the VM's, and its last lines are all there is to say of it.
        const others = told === undefined && stage && stage !== 'install' ? kept.slice(kept.findLastIndex((l) => l === `launch: ${stage}`) + 1).filter((l) => !/^time="/.test(l)) : [];
        const line = [...before.map((b) => b.why.line), read?.line].find(Boolean) ?? words(lastLines(logLines(others.join('\n')), plainWords));
        // What the install printed, its secrets hidden in the VM, for the next recipe to be worked out from.
        const log = logged.slice(logged.findLastIndex((l) => l === 'launch: install') + 1).filter((l) => !/^time="/.test(l)).join('\n').slice(-32 * 1024);
        return done({ ...(log ? { log } : {}), error: `the VM run failed${stage ? ` during ${stage}` : ''} (exit ${code ?? 'none'})${said ? `: ${said}` : ''}`, ...(line ? { printed: line } : {}), ...(stage ? { stage } : {}) });
      }
      const run = readOut(join(r.out, 'run.json'));
      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(run ?? '') as Record<string, unknown>;
      } catch {
        return done({ error: 'the VM wrote no readable run.json' });
      }
      const wall = parsed.wall as { holds?: unknown } | undefined;
      if (parsed.format !== 'trimates-vmrun/1' || typeof parsed.appStarted !== 'boolean') return done({ error: 'the VM wrote a run.json Trimates does not know' });
      if (wall?.holds !== true) return done({ error: 'the VM says its wall did not hold', stage: 'wall' });
      const probeExit = Number.isInteger(parsed.probeExit) ? (parsed.probeExit as number) : null;
      const took = (Array.isArray(parsed.phases) ? parsed.phases : []).find((p: unknown) => (p as { name?: unknown } | null)?.name === 'probe') as { ms?: unknown } | undefined;
      const report = joinLast(readOut(join(r.out, 'probe.json')), readOut(join(r.out, 'last.json')));
      const control = readOut(join(r.out, 'control.json'));
      const addresses = readOut(join(r.out, 'addresses.json'));
      const plans = readOut(join(r.out, 'plans.json'));
      const count = readOut(join(r.out, 'count.json'));
      const accounts = readOut(join(r.out, 'accounts.json'));
      const seen = readSeen(parsed.listener);
      // The build of what the app uses can fail before it, and only the launcher's log says so.
      const past = parsed.appStarted ? [] : wentWrongBefore((readOut(join(r.out, 'launch.log')) ?? '').slice(-512 * 1024).split('\n').map(printable).filter(Boolean), r.recipe).slice(0, 2).map((b) => `${beforeSaid(b)}${b.why.line ? ` (it printed "${b.why.line}")` : ''}`);
      const told = readStart(parsed.start);
      const start = past.length ? { ...told, needs: [...past, ...(told?.needs ?? []).filter((n) => !/ failed in the VM, so what it makes is missing$/.test(n))] } : told;
      const checks = r.checks?.list.length ? readCheckResults(parsed.checks, r.checks.list.length) : undefined;
      const log = typeof parsed.appLog === 'string' ? parsed.appLog.slice(-32 * 1024).split('\n').map(printable).join('\n').trim() : '';
      const tried = r.look?.tries?.length ? triedOf(parsed.tries, others) : undefined;
      done({ ...(looked ? { looked } : {}), ...(tried ? { tried } : {}), ...(parsed.fontsAnswered === true ? { fonts: true as const } : {}), ...(checks ? { checks } : {}), ...(log ? { log } : {}), appStarted: parsed.appStarted, probeExit, ...(Number.isInteger(took?.ms) ? { probeMs: took!.ms as number } : {}), ...(start ? { start } : {}), ...(report && report.trim() !== 'null' ? { report } : {}), ...(control && control.trim() !== 'null' ? { control } : {}), ...(addresses && addresses.trim() !== 'null' ? { addresses } : {}), ...(count && count.trim() !== 'null' ? { count } : {}), ...(accounts && accounts.trim() !== 'null' ? { accounts } : {}), ...(plans && plans.trim() !== 'null' ? { plans } : {}), ...(seen ? { seen } : {}) });
    };
    child.on('error', () => void finish(null));
    child.on('close', (code) => void finish(code));
  });
}
