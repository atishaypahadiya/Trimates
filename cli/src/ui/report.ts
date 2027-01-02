import stringWidth from 'string-width';
import { PAGES_MOST } from '../inspectors/itten.js';
import type { Harm, PagesRead, PlaceNamed, Severity, ToldEdit } from '../inspectors/types.js';
import { bySeverity, faultsIn } from '../inspectors/types.js';
import { notPutIn } from '../run/design.js';
import { type ComparedSummary, leftToCheck, type Left, besideSaid, notReadSaid, measuredAt, ON_ONE, placesSaid, ratioSaid, refusedSaid, routesSaid, unprobedSaid, unsafeSaid, writtenSaid } from '../run/control.js';
import { againSaid, countedSaid } from '../run/count-again.js';
import { sizesSaid } from '../run/sizes.js';
import type { PartResult, Phase, ProvedFinding, RunPlan } from '../run/types.js';
import type { UnreadCode } from '../run/unread-code.js';
import type { VmMade } from '../run/vm.js';
import { hardWrap, type Line, type Seg, wrap } from './lines.js';
import { printable } from './printable.js';
import { AMBER, ERROR, INLINE_CODE, INSPECTORS, SUCCESS } from './theme.js';
import { titleOf } from './titles.js';

// The report Trimates draws at the end of a run, from the run's own data, the same for every model: each part's
// findings in sections, then what was not checked, then what became of the person's folder. No boxes or rules:
// spacing and alignment do the work. Wording lives here so it can change in one place.
// stopped: the person stopped the run, in which phase, and each VM it made with whether Lima still lists it.
export type RunStop = { phase: Phase; vms: VmMade[] };
export type RunReport = { parts: PartResult[]; plan?: RunPlan; compared?: ComparedSummary; savedStart?: boolean; notes?: string[]; stopped?: RunStop };

// Agreed word for word: each is said only where all of it is true.
const SEEN_AND_READ = 'Trimates saw some of these problems happen on a copy of your app. Others it only found by reading your code. It can fix both, and tells you which is which.';
const ONLY_READ = "Trimates found these problems by reading your code and hasn't seen them happen. It can fix them, and says so on each.";

const PATH = INLINE_CODE;
const INDENT = 4;
// Between the widest title and the place column.
const GAP = 3;
const SEVERITY_COLOR: Partial<Record<Severity, string>> = { critical: ERROR, high: ERROR, medium: AMBER };

// To check: fixed and held, but with addresses the app ships, or files, that its new policy could not be shown to
// leave working.
// Seen on a copy: not proved, since a setting of that copy was not the app's, and still open.
// In tests and examples: not the app's, so it counts for nothing in the first line and stays closed.
// Fixed, found by reading: nobody proved the problem, so it never stands among those that were.
type Section = 'Fixed' | 'Fixed, found by reading' | 'To check' | 'Still open' | 'Proved' | 'Seen on a copy' | 'To review' | 'In a closer look at the first page' | 'Check by hand' | 'Good practice' | 'Ruled out' | 'In tests and examples' | 'Not checked';
const ORDER: Section[] = ['Fixed', 'Fixed, found by reading', 'To check', 'Still open', 'Proved', 'Seen on a copy', 'To review', 'In a closer look at the first page', 'Check by hand', 'Good practice', 'Ruled out', 'In tests and examples', 'Not checked'];

// One line of a section: a severity and a title, or what was not checked; where it is, or why not; what is
// said under it; and, opened, the findings in it whole. test: every finding in it is in a test or fixture file.
type Row = { severity?: Severity; title: string; place?: string; placeIsPath: boolean; detail?: string; findings: ProvedFinding[]; test?: boolean };

// Code that does not ship: a secret or a missing header there is not the first thing a person should read.
const TEST_FILE = /(?:^|\/)(?:__tests__|__mocks__|__fixtures__|tests?|spec|fixtures?|e2e)\/|\.(?:test|spec|e2e)\.[cm]?[jt]sx?$|_test\.go$/;
// A section longer than this shows its most serious rows and folds the rest into one, which Ctrl+O opens.
const FOLD_AT = 8;
// Past this many files, or this many characters, a row says how many, and where they share a folder, in place of
// naming each: one long place would put every row's place under its title.
const NAMED_FILES = 3;
const NAMED_WIDTH = 60;
const NAMED_FOLDERS = 3;
const RANK: Record<Severity, number> = { critical: 0, high: 1, medium: 2, low: 3, info: 4 };
// People first, then the app and its money, then what is in the way, then good practice, last what tells of no harm.
const STEP: Record<Harm, number> = { data: 1, body: 1, down: 2, money: 2, slower: 3, way: 3, practice: 4, none: 5 };
// One that an older tool reports without its harm stands in the middle: too high would cry wolf, too low would hide it.
const stepOf = (r: Row) => Math.min(...r.findings.map((f) => (f.harm ? STEP[f.harm] : 3)));

const s = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const listed = (items: string[]) => (items.length <= 1 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`);

const LEFT_SAID: Record<Left, [string, string]> = {
  parameter: ['with a parameter in the path', 'no value to put in it'],
  example: ['that change data', 'no example request to compare'],
  route: ['Trimates can’t send a request to', 'not a route it can call'],
  cap: ['past the most one VM compares', 'over the limit'],
  unsteady: ['that answered two ways before', 'no steady answer to compare'],
  status: ['that answered 404, 405, 429 or 5xx before', 'no ordinary answer to compare'],
  unreachable: ['that did not answer before', 'no answer to compare'],
  unreached: ['not reached in time', 'the check ran out of time'],
};

const sawIt = (f: ProvedFinding) => f.proof.state === 'couldnt-test' && f.proof.saw === true;
function sectionOf(f: ProvedFinding): Section {
  if (f.notRun) return 'Not checked';
  // A fix beside project checks that told nothing, or whose record of what was checked was lost, is never Fixed.
  if (f.fix) return f.fix.state === 'fixed' ? (leftToCheck(f.fix.checked) ? 'To check' : f.fix.checked?.read ? 'Fixed, found by reading' : 'Fixed') : 'Still open';
  if (f.standsIn) return 'In tests and examples';
  if (sawIt(f)) return 'Seen on a copy';
  if (f.look === 'good-practice' && f.proof.state !== 'not-reproducible') return 'Good practice';
  if (f.proof.state === 'proved') return 'Proved';
  if (f.proof.state === 'not-reproducible') return 'Ruled out';
  return f.look ? 'Check by hand' : f.closer ? 'In a closer look at the first page' : 'To review';
}

// Said whole beside the finding while it is this short; more of it waits for Ctrl+O, and is never cut.
const EDIT_WIDTH = 160;

const linesOf = (text: string) => (text.trim() ? text.replace(/\n$/, '').split('\n').map((l) => printable(l)) : []);
const PLACES_SAID = 6;
const places = (edits: ToldEdit[]) => {
  const files = new Set(edits.map((e) => e.file)).size;
  return edits.length > PLACES_SAID ? `${edits.length} lines in ${s(files, 'file')}` : listed(edits.map((e) => `${printable(e.file)}:${e.line}`));
};
function editsSaid(edits: ToldEdit[], expanded: boolean): string {
  const [one] = edits;
  if (expanded) return `The edit is for ${places(edits)}:`;
  const [from, to] = [one!.from.trim(), one!.to.trim()];
  return edits.length === 1 && !/\n/.test(from + to) && from.length + to.length <= EDIT_WIDTH
    ? `In ${places(edits)}, ${from ? `“${printable(from)}” becomes “${printable(to)}”` : `add “${printable(to)}”`}.`
    : `The edit is for ${places(edits)}. Ctrl+O shows it.`;
}

const didSaid = ({ file, line, from, to }: ToldEdit) => `In ${printable(file)}:${line}, ${!from ? `“${printable(to)}” was added` : !to ? `“${printable(from)}” was taken out` : `“${printable(from)}” became “${printable(to)}”`}.`;

// Each place an offer leaves, so that anybody can look: a few unless opened.
function leavesSaid(leaves: PlaceNamed[], expanded: boolean): string {
  const shown = expanded ? leaves : leaves.slice(0, 3);
  const more = leaves.length - shown.length;
  return `${shown.map((p) => `“${printable(p.words)}” on ${printable(p.page)}`).join(', ')}${more ? ` and ${more} more` : ''}`;
}

// What a design finding asks for, each part a paragraph of its own once opened: nothing of it goes in by itself.
function designSaid(f: ProvedFinding, expanded: boolean): string[] {
  const { change, edits: ready, choice, offered, rest, unready, leaves } = f.design!;
  const tried = f.fix?.state === 'fixed' || Boolean(f.fix?.attempts);
  const lines = (edits: ToldEdit[]) => (expanded ? edits.flatMap((e) => [...linesOf(e.from).map((l) => `- ${l}`), ...linesOf(e.to).map((l) => `+ ${l}`)]) : []);
  const until = (s: string) => `${printable(s)}${/[.!?]$/.test(s) ? '' : '.'}`;
  // What the point asked for is done: what was done is said in its place, or nothing.
  const written = f.fix?.state === 'fixed' && f.fix.checked?.measured?.by ? f.fix.checked.measured : undefined;
  return [
    ...(written?.did ? [didSaid(written.did)] : []),
    ...(change && !written ? [until(change)] : []),
    ...(ready ? [editsSaid(ready, expanded), ...lines(ready)] : []),
    ...(offered ? [`Your choice, since ${until(choice ?? '')} ${editsSaid(offered, expanded)}`, ...lines(offered)] : []),
    ...(rest ? [`Left without an edit: ${until(rest)}`] : []),
    ...(leaves?.length ? [`${f.fix?.state === 'open' && f.fix.part ? 'Still open' : 'It leaves open'}: ${leavesSaid(leaves, expanded)}.`] : []),
    ...(unready && !tried ? [`No edit is ready: ${until(unready)}`] : []),
  ];
}

// The project's own checks that told nothing of a fix that held: named, a few unless opened.
function ownSaid(own: { passed: number; unchecked: string[] } | undefined, expanded: boolean): string {
  if (!own?.unchecked.length) return '';
  const named = (expanded ? own.unchecked : own.unchecked.slice(0, 3)).map((u) => printable(u));
  const more = own.unchecked.length - named.length;
  return ` The project's own checks did not all tell whether it still works: ${named.join('; ')}${more ? `; and ${more} more` : ''}.`;
}

const passSaid = (own: { passed: number } | undefined) => (own?.passed ? `; the project's own ${s(own.passed, 'check')} ${own.passed === 1 ? 'passes' : 'pass'} after it` : '');

function detailOf(f: ProvedFinding, section: Section, unproved: boolean, expanded: boolean): string | undefined {
  if (section === 'To review' && f.design) return expanded ? undefined : designSaid(f, false).join(' ');
  if (f.design && f.fix) {
    const edit = expanded ? '' : ` ${designSaid(f, false).join(' ')}`;
    const partly = f.fix.state === 'open' ? f.fix.part?.measured?.places : undefined;
    const ratio = (f.fix.state === 'open' ? f.fix.part : f.fix.checked)?.measured?.ratio;
    const stands = ratio ? ` ${ratioSaid(ratio)}` : '';
    if (f.fix.state === 'open') return FROM_THE_STOP.test(f.fix.reason) ? 'not checked: the run was stopped' : `${printable(f.fix.reason)}.${partly && placesSaid(partly) ? ` ${placesSaid(partly)}` : ''}${stands}${edit}${f.fix.part ? ownSaid(f.fix.part.own, expanded) : ''}`;
    const own = f.fix.checked?.own;
    const by = f.fix.checked?.measured?.by;
    const places = f.fix.checked?.measured?.places;
    return `${by ? ` ${printable(writtenSaid(by))}` : ''}${places && placesSaid(places) ? ` ${placesSaid(places)}` : ''}${stands}${edit}${own?.passed ? ` The project's own ${s(own.passed, 'check')} ${own.passed === 1 ? 'passes' : 'pass'} after it.` : ''}${ownSaid(own, expanded)}`.trim() || undefined;
  }
  const read = f.fix?.state === 'fixed' && f.fix.checked?.read ? `Trimates found it by reading the code and no longer finds it there; the app answers as before${f.fix.checked.onOne ? `; ${ON_ONE}` : ''}` : undefined;
  if (section === 'Fixed, found by reading' && f.fix?.state === 'fixed') return `${read}${passSaid(f.fix.checked?.own)}${f.fix.checked?.sizes ? `.${sizesSaid(f.fix.checked.sizes).replace(/\.$/, '')}` : ''}${f.fix.checked?.notRead ? `.${printable(notReadSaid(f.fix.checked))}` : ''}`;
  const counts = f.counted ? printable(countedSaid(f.counted)) : undefined;
  const again = f.fix?.state === 'fixed' && f.fix.checked?.counted ? `${counts ? `${counts}. ` : ''}${againSaid(f.fix.checked.counted)}` : undefined;
  if (section === 'Fixed' && again && f.fix?.state === 'fixed') return `${again}${passSaid(f.fix.checked?.own)}${f.fix.checked?.sizes ? `.${sizesSaid(f.fix.checked.sizes).replace(/\.$/, '')}` : ''}`;
  if (section === 'Fixed' && f.fix?.state === 'fixed') {
    const answers = f.fix.checked?.answers ?? [];
    const dev = f.proof.state === 'proved' && f.proof.dev ? '; it was seen only on the dev server' : '';
    const own = passSaid(f.fix.checked?.own);
    if (answers.length) return `${listed(answers.map((a) => a.route))} still ${answers.length === 1 ? 'answers as it' : 'answer as they'} did before the fix${dev}${own}`;
    return f.fix.checked?.routes.length ? `Trimates no longer sees it on ${listed(f.fix.checked.routes)}` : undefined;
  }
  if (section === 'To check' && f.fix?.state === 'fixed' && !f.fix.checked?.check) return `${read ? `${read}.` : again ? `${again}.` : ''}${sizesSaid(f.fix.checked?.sizes)}${unprobedSaid(f.fix.checked)}${printable(refusedSaid(f.fix.checked))}${printable(besideSaid(f.fix.checked))}${ownSaid(f.fix.checked?.own, expanded)}`.trim();
  if (section === 'To check' && f.fix?.state === 'fixed' && f.fix.checked?.check) {
    const { hosts, unread, text = [], uses = [], unsafe = [] } = f.fix.checked.check;
    const did = f.rule === 'csp-missing' ? 'Added a Content-Security-Policy' : 'Changed the Content-Security-Policy';
    // Hosts the code hands on are named; those seen only as words are counted, and named when opened.
    const named = expanded ? hosts : hosts.slice(0, 8);
    const more = hosts.length - named.length;
    const listed = named.map((h) => printable(h)).join(', ') + (more ? ` and ${more} more` : '');
    const n = text.length;
    const words = !n ? '' : expanded ? `seen only as links or text: ${text.map((h) => printable(h)).join(', ')}` : hosts.length ? `${n} more that ${n === 1 ? 'looks' : 'look'} like links or text` : `${s(n, 'address', 'addresses')} that ${n === 1 ? 'looks' : 'look'} like links or text`;
    const these = [listed, words].filter(Boolean).join(hosts.length && n ? (expanded ? '; and, ' : ', and ') : '');
    // What the code does with no address comes first: it is what breaks a page with no error a person sees.
    const forbids = uses.length ? ` It forbids what these files do, if a page loads them: ${(expanded ? uses : uses.slice(0, 3)).map((u) => printable(u)).join('; ')}${!expanded && uses.length > 3 ? `; and ${uses.length - 3} more` : ''}. Check that this still works.` : '';
    const loose = unsafeSaid(unsafe.map((u) => printable(u)));
    const what = these ? `${did}.${loose}${forbids} Check these before you merge: ${these}.` : forbids || loose ? `${did}.${loose}${forbids}` : `${did}, and not everything the app ships was checked against it.`;
    const why = unread.length ? ` Not checked: ${unread.slice(0, 3).map((u) => printable(u)).join('; ')}.` : '';
    // Advice, not what the fix did: the fixer writes a policy that is enforced, since one that blocks nothing
    // protects no one.
    return `${what}${why}${unprobedSaid(f.fix.checked)}${printable(refusedSaid(f.fix.checked))}${printable(besideSaid(f.fix.checked))}${ownSaid(f.fix.checked.own, expanded)} To see on the live site what it would block before it blocks anything, ship it first as Content-Security-Policy-Report-Only.`;
  }
  if (section === 'Still open' && f.fix?.state === 'open' && FROM_THE_STOP.test(f.fix.reason)) return `${f.fix.attempts ? `${s(f.fix.attempts, 'attempt')}, ` : ''}not checked: the run was stopped`;
  if (section === 'Still open' && f.fix?.state === 'open') return `${f.inspector === 'erlang' && f.proof.state !== 'proved' ? 'found by reading the code, not seen happen. ' : ''}${f.fix.attempts ? `${s(f.fix.attempts, 'attempt')}: ` : ''}${printable(f.fix.reason)}${counts ? `. ${counts}` : ''}`;
  // A place in the page says little to a person, so what was seen there stands under it; opened, the whole of it does.
  if (f.closer) return expanded ? undefined : firstSentence(f.message);
  // With several apps each says why it was not tried under its own rows, and the one thing to do when known.
  if (section === 'To review' && f.proof.state === 'couldnt-test' && !unproved) {
    const can = whatYouCanDo(printable(f.proof.reason));
    // One that was seen, or looked for, has been tested: only what that is worth is open.
    return `${/^(?:not )?seen on the copy(?:, but| with) /.test(f.proof.reason) ? '' : 'not tested: '}${printable(f.proof.reason)}${can ? `. What you can do: ${can}` : ''}`;
  }
  if (section === 'Seen on a copy' && f.proof.state === 'couldnt-test') return printable(f.proof.reason);
  if (section === 'Ruled out' && f.proof.state === 'not-reproducible' && f.proof.reason) return printable(f.proof.reason);
  if (section === 'Proved' && counts) return counts;
  if (section === 'Proved' && f.proof.state === 'proved' && f.proof.dev) return 'seen only on the dev server, which your live site does not run';
  if (section === 'Proved' && f.proof.state === 'proved' && f.proof.turned) return `${printable(f.proof.turned)}${f.proof.unset ? ', and without NODE_ENV=production, since the app did not start with it' : ''}`;
  if (section === 'Proved' && f.proof.state === 'proved' && f.proof.unset) return 'seen on a copy that ran without NODE_ENV=production, since the app did not start with it';
  return undefined;
}

const firstSentence = (message: string) => printable(message).replace(/\s*\((?:WCAG|[A-Z]{3}-\d)[^)]*\)/g, '').split(/(?<=[.!?])\s/)[0]!;

// What a finding's place is: its file and line, or the route or resource it is on.
const placeOf = (f: ProvedFinding) => printable(f.file);

const commonDir = (files: string[]) => {
  const dirs = files.map((f) => f.split('/').slice(0, -1));
  const first = dirs[0] ?? [];
  let n = 0;
  while (n < first.length && dirs.every((d) => d[n] === first[n])) n++;
  return first.slice(0, n).join('/');
};

// One row for each kind of finding in a section, whatever file it is in; those in test files after the rest.
function rowsOf(findings: ProvedFinding[], section: Section, unproved: boolean, expanded = false): Row[] {
  const rows: Row[] = [];
  // The list of the whole app is in an order of its own within each step of harm, what touches most of it first.
  const designed = findings.filter((f) => f.design && (section === 'To review' || f.fix));
  for (const f of designed) {
    const detail = detailOf(f, section, unproved, expanded);
    rows.push({ severity: f.severity, title: printable(f.design!.head.replace(/\.$/, '')), place: f.cause ? `${printable(f.cause.file)}:${f.cause.line}` : `on ${listed(f.design!.pages.map((p) => printable(p)))}`, placeIsPath: Boolean(f.cause), ...(detail ? { detail } : {}), findings: [f] });
  }
  if (designed.length) return [...rows.sort((a, b) => stepOf(a) - stepOf(b)), ...rowsOf(findings.filter((f) => !designed.includes(f)), section, unproved, expanded)];
  for (const f of bySeverity(findings) as ProvedFinding[]) {
    const test = section !== 'In tests and examples' && TEST_FILE.test(f.file);
    const title = `${titleOf(f.rule)}${f.dark ? ', in dark mode' : ''}${test ? ', in test files' : ''}`;
    const detail = detailOf(f, section, unproved, expanded);
    const same = rows.find((r) => r.title === title && r.severity === f.severity && (r.detail === detail || (f.closer && !r.test === !test)));
    if (same) same.findings.push(f);
    else rows.push({ severity: f.severity, title, placeIsPath: true, ...(detail ? { detail } : {}), findings: [f], ...(test ? { test } : {}) });
  }
  for (const r of rows) {
    if (!expanded && r.detail && new Set(r.findings.map((f) => f.closer && detailOf(f, section, unproved, expanded))).size > 1) r.detail = `For one: ${r.detail}`;
    const files = [...new Set(r.findings.map((f) => f.file))];
    const named = files
      .map((file) => {
        const lines = r.findings.flatMap((f) => (f.file === file && f.line ? [f.line] : [])).sort((a, b) => a - b);
        return `${printable(file)}${lines.length ? `:${lines.join(', ')}` : ''}`;
      })
      .join('; ');
    if (files.length === 1 || (files.length <= NAMED_FILES && stringWidth(named) <= NAMED_WIDTH)) r.place = named;
    else {
      const dir = commonDir(files);
      r.place = r.findings.every((f) => f.closer) ? s(r.findings.length, 'place') : `${s(r.findings.length, 'place')} in ${files.length} files${dir ? ` in ${printable(dir)}` : ''}`;
      r.placeIsPath = false;
    }
  }
  // What could do the most harm first, then the most serious, and of one severity the kind found in the most places.
  const order = (a: Row, b: Row) => stepOf(a) - stepOf(b) || RANK[a.severity!] - RANK[b.severity!] || b.findings.length - a.findings.length;
  return [...rows.filter((r) => !r.test).sort(order), ...rows.filter((r) => r.test).sort(order)];
}

// Collapsed, a long section keeps its most serious rows in code that ships, and at least FOLD_AT - 1 rows, and says
// how many more kinds and places there are; every one of them is a Ctrl+O away.
function folded(rows: Row[], expanded: boolean): Row[] {
  if (expanded || rows.length <= FOLD_AT) return rows;
  const keep = rows.filter((r, i) => i < FOLD_AT - 1 || (!r.test && (r.severity === 'critical' || r.severity === 'high')));
  const rest = rows.filter((r) => !keep.includes(r));
  if (rest.length < 2) return rows;
  const places = rest.reduce((n, r) => n + r.findings.length, 0);
  // A reason all the folded rows share is said under the fold, as it would have been under the last of them.
  const shared = rest.every((r) => r.detail === rest[0]!.detail) ? rest[0]!.detail : undefined;
  return [...keep, { title: `${s(rest.length, 'more kind')}, in ${s(places, 'place')}`, place: 'Ctrl+O shows them', placeIsPath: false, findings: [], ...(shared ? { detail: shared } : {}) }];
}

// The one thing a person can do about why the app did not start, where Trimates knows it; otherwise nothing is said.
export function whatYouCanDo(why: string): string | undefined {
  if (/could not tell how to start the app/.test(why)) return 'Add the command that starts it to TRIMATES.md, under ## Start command';
  if (/^Trimates found no command that starts an app here/.test(why)) return 'If there is an app, add its start command to TRIMATES.md under ## Start command, then type /run again';
  // Before all else: what fails later is often for want of what the submodule holds.
  if (/\bgit submodules? .{1,400} empty in the copy/.test(why)) return 'Commit the files of the submodule in its place, since a copy of a commit never holds them';
  const service = /it needs (Postgres|Redis|MySQL|MongoDB), and nothing in the repository said so/.exec(why)?.[1];
  if (service) return `Add ${service.toLowerCase()} to TRIMATES.md, under ## Services`;
  if (/its start command runs [\w.-]+, which is not installed in the VM/.test(why)) return 'Put a start command that runs on Node in TRIMATES.md, under ## Start command';
  if (/entry-point file at .{0,80}(?:dist|build|out)\/.{0,80} was not found|a module could not be found \((?:\.\/)?(?:[\w@.-]+\/){0,4}(?:dist|build|out)\//.test(why)) return 'Put its build before the start command in TRIMATES.md, under ## Start command';
  const setting = /\b([A-Z][A-Z0-9_]{2,63})\b["'`]? (?:must be|must start with|is required|is not set|is missing|is not defined)/.exec(why)?.[1];
  if (setting) return `Set ${setting} in .env.example to a value of the form it needs`;
  if (/without listening on any port/.test(why)) return 'If this is a server, put the command that starts it in TRIMATES.md, under ## Start command';
  if (/reaches no name but localhost|cut off from it once the app runs/.test(why)) return 'Let it start when that call fails; the VM has no internet once the app runs';
  if (/so Trimates does not know why|and Trimates does not know more|answered every request with/.test(why)) return 'Run its start command in a fresh clone, with only what .env.example sets, to see why';
  return undefined;
}
const DID_NOT_START = /did not answer in the VM|could not tell how to start the app|started none of the|did not start /;

const appOf = (file: string) => {
  const dir = file.split('/').slice(0, -1).join('/');
  return dir ? printable(dir) : 'this folder';
};

const appIn = (f: ProvedFinding) => (f.notRun?.what === 'routes' && f.notRun.app ? (f.notRun.app === '.' ? 'this folder' : printable(f.notRun.app)) : appOf(f.file));

// Which pages of a running app nobody looked at, and why, so that a short list is not taken for a whole app that is fine.
function pageRows({ read, door, failed, turnedAway, held, left, unread, noCode, dropped, smaller }: PagesRead): Row[] {
  const row = (title: string, place: string): Row => ({ title, place, placeIsPath: false, findings: [] });
  const named = (list: string[]) => listed(list.map((p) => printable(p)));
  return [
    ...(door.length ? [row(`${s(door.length, 'page')} behind a sign-in`, `${named(door)}; Trimates signs in nowhere`)] : []),
    ...(failed.length ? [row(`${s(failed.length, 'page')} that could not be read`, named(failed))] : []),
    ...(turnedAway ? [row(`${s(turnedAway.length, 'page')} that could not be measured`, `${named(turnedAway)}; the app turned away Trimates’ requests for a while`)] : []),
    ...(held ? [row(`${s(held.length, 'page')} that tried to send something`, `${named(held)}; Trimates held it back, so ${held.length === 1 ? 'it' : 'they'} may look half empty`)] : []),
    ...(left.acts ? [row(s(left.acts, 'address', 'addresses'), `not opened, since ${left.acts === 1 ? 'it' : 'they'} may change something`)] : []),
    ...(left.more ? [row(s(left.more, 'more page'), `Trimates opens up to ${PAGES_MOST}, and one of each kind`)] : []),
    ...(left.time ? [row(s(left.time, 'page'), 'no time was left')] : []),
    ...(read.length === 1 && !door.length && !failed.length && !turnedAway && !left.acts && !left.more && !left.time ? [row('Any other page', `none is linked on ${named(read)} or named in the code Trimates can read, and it clicks nothing to find one`)] : []),
    ...(noCode ? [row('Where a fix goes', 'there is no committed code to read')] : []),
    ...(unread ? [row(s(unread, 'file'), 'could not be read, so an edit may miss a place')] : []),
    ...(dropped ? [row(`The edits of ${s(dropped, 'finding')}`, 'left out: they don’t fit the code in your folder')] : []),
    ...(smaller ? [row(s(smaller, 'smaller note'), `on ${printable(read[0] ?? 'the first page')}; ask for the design check of that page to see ${smaller === 1 ? 'it' : 'them'}`)] : []),
  ];
}

function notCheckedRows(findings: ProvedFinding[], part: PartResult, compared: ComparedSummary | undefined, unread: UnreadCode | undefined, expanded: boolean): Row[] {
  const rows: Row[] = [];
  const routes = new Map<string, { app: string; framework: string; n: number; findings: ProvedFinding[] }>();
  for (const f of findings) {
    if (f.notRun?.what === 'routes' && f.notRun.left) {
      const { checks = 1, left } = f.notRun;
      rows.push({ title: `${s(left, `${printable(f.notRun.framework)} route`)} in ${appIn(f)}`, place: `Trimates couldn’t follow ${left === 1 ? 'it' : 'them'} for ${s(checks, 'check')}`, placeIsPath: false, findings: [f] });
    } else if (f.notRun?.what === 'routes') {
      const key = `${f.notRun.framework}\0${appIn(f)}`;
      const at = routes.get(key) ?? { app: appIn(f), framework: f.notRun.framework, n: 0, findings: [] };
      at.n += f.notRun.checks ?? 1;
      at.findings.push(f);
      routes.set(key, at);
    }
  }
  // Folders of code that ships come first; past a few, the rest are counted, and Ctrl+O names them.
  const inTests = (app: string) => TEST_FILE.test(`${app}/`);
  const folders = [...routes.values()].sort((a, b) => Number(inTests(a.app)) - Number(inTests(b.app)));
  const kept = expanded || folders.length <= NAMED_FOLDERS + 1 ? folders : folders.slice(0, NAMED_FOLDERS);
  for (const r of kept) rows.push({ title: `${s(r.n, 'route check')} in ${r.app}`, place: `Trimates can’t read ${printable(r.framework)} routes yet`, placeIsPath: false, findings: r.findings });
  const rest = folders.slice(kept.length);
  if (rest.length) rows.push({ title: `Route checks in ${rest.length} more folders${rest.every((r) => inTests(r.app)) ? ', all test files' : ''}`, place: 'Ctrl+O shows them', placeIsPath: false, findings: [] });
  for (const f of findings) if (f.notRun?.what === 'advisories') rows.push({ title: `Known vulnerabilities in ${s(f.notRun.packages, 'package')}`, place: 'no advisory file', placeIsPath: false, findings: [f] });
  for (const l of compared?.left ?? []) {
    const [what, why] = LEFT_SAID[l.left];
    rows.push({ title: `${s(l.count, 'route')} ${l.count === 1 ? what.replace('that change ', 'that changes ') : what}, after the fix`, place: why, placeIsPath: false, findings: [] });
  }
  if (compared?.untested?.length) rows.push({ title: `${s(compared.untested.length, 'app')} not started again after the fixes`, place: printable(compared.untested.map((a) => a || 'the top of the repository').join(', ')), placeIsPath: false, findings: [] });
  for (const l of unread?.languages ?? []) rows.push({ title: `The code in ${s(l.files, `${l.name} file`)}`, place: `Trimates can’t read ${l.name}`, placeIsPath: false, findings: [] });
  if (part.pages) rows.push(...pageRows(part.pages));
  if (part.partial) rows.push({ title: part.inspector === 'itten' && part.pages ? 'Part of the app' : 'Part of the folder', place: printable(part.partial), placeIsPath: false, findings: [] });
  return rows;
}

function headline(part: PartResult, sections: Map<Section, ProvedFinding[]>, stopped: boolean, unread: UnreadCode | undefined): Seg[] {
  const { name, color } = INSPECTORS[part.inspector];
  // An unfinished run's dot takes no colour: Kerckhoffs' own is green, which reads as done.
  const tint = color && !stopped ? { color } : {};
  const dot: Seg = { text: '● ', chrome: true, ...(stopped ? { dim: true } : tint) };
  const n = (sec: Section) => faultsIn(sections.get(sec) ?? []);
  if (part.unproved && !stopped) {
    const read = n('To review');
    const inTests = read - faultsIn((sections.get('To review') ?? []).filter((f) => !TEST_FILE.test(f.file)));
    const where = !inTests ? `${s(read, 'problem')} found by reading the code` : read === inTests ? `${s(read, 'problem')} found in test files by reading the code` : `${s(read - inTests, 'problem')} found by reading the code, and ${inTests} in test files`;
    return [dot, { text: name, bold: true, ...tint }, { text: read ? ` · ${where}, none tried on the running app` : ' · no problems found by reading the code' }];
  }
  const read = n('Fixed, found by reading');
  const toReview = n('To review') + n('In a closer look at the first page');
  const verb = n('Fixed') ? `${s(n('Fixed'), 'problem')} fixed` : n('Proved') ? `${s(n('Proved'), 'problem')} proved` : read ? `${s(read, 'problem')} found by reading the code and fixed` : undefined;
  const rest = [verb && read && (n('Fixed') || n('Proved')) && `${read} found by reading fixed`, n('To check') && `${n('To check')} to check before merging`, n('Still open') && `${n('Still open')} still open`, sections.get('Seen on a copy')?.length && `${sections.get('Seen on a copy')!.length} seen on a copy, not proved`, toReview && `${toReview} to review`, n('Check by hand') && `${n('Check by hand')} to check by hand`, n('Ruled out') && `${n('Ruled out')} ruled out`].filter((x): x is string => Boolean(x));
  const practice = n('Good practice') ? ` · ${n('Good practice')} good practice` : '';
  const said = verb ? ` · ${[verb, ...rest].join(' · ')}` : rest.length ? ` · ${rest.join(' · ')}` : unread?.mostly ? ` · Trimates checks JavaScript, TypeScript and HTML, and most of this project is ${unread.languages[0]!.name}, which it can’t read` : unread ? ' · no problems found in the code Trimates can read' : ' · no problems found';
  if (!verb && !rest.length && unread?.mostly) return [{ text: '● ', chrome: true, dim: true }, { text: name, bold: true }, { text: said + practice }];
  return [dot, { text: name, bold: true, ...tint }, { text: said + practice }];
}

// What was seen and sent for one finding, as the run recorded it, for Ctrl+O.
function evidenceOf(f: ProvedFinding): string | undefined {
  const parts: string[] = [];
  if (f.proof.state === 'proved' && f.counted) parts.push(`Trimates asked ${listed(f.counted.on)} on the running copy, and again with more rows in its tables`);
  else if (f.proof.state === 'proved') parts.push(f.seen?.length ? `Trimates saw it live on ${listed(f.seen)}` : 'Trimates saw it on the running copy of the app');
  if (f.proof.state === 'not-reproducible') parts.push('Trimates probed the running copy of the app and did not see it');
  if (f.fix?.state === 'fixed' && f.fix.checked && !f.fix.checked.read && !f.fix.checked.measured) {
    parts.push(f.fix.checked.counted ? `after the fix it counted the same on ${listed(f.fix.checked.routes)} again` : `after the fix it ran the check on ${listed(f.fix.checked.routes)} again and no longer saw it`);
    const signIns = f.fix.checked.answers.filter((a) => a.signIn);
    if (signIns.length) parts.push(`${listed(signIns.map((a) => `${a.route} answered ${a.status}`))} to a sign-in with a wrong password, as before`);
  }
  return parts.length ? `${parts.join('; ')}.` : undefined;
}

// Said as it is: nothing went wrong, so no cross.
const nothingLines = (part: PartResult, width: number): Line[] => wrap([{ text: '● ', chrome: true, dim: true }, { text: INSPECTORS[part.inspector].name, bold: true }, { text: ` · ${printable(part.couldntTest ?? '')}` }], width, [{ text: '  ', chrome: true }]);

// What each inspector did and did not do, in the same place for all three, so a short part never reads as a full check.
function didLine(part: PartResult, reads: string | undefined): string | undefined {
  if (!reads) return undefined;
  if (part.pages) return `Opened ${s(part.pages.read.length, 'page')} of your running app and clicked nothing: ${listed(part.pages.read.map((p) => printable(p)))}.`;
  if (part.inspector === 'itten') return `Measured ${printable(reads)} on phone, tablet and desktop widths. No other page was opened.`;
  if (part.inspector === 'erlang') return `Read ${printable(reads)}. No load was sent to the app.`;
  const tried = part.findings.some((f) => f.proof.state !== 'couldnt-test' || f.proof.saw || f.fix);
  return `Read ${printable(reads)}${tried ? ', and tried what it found on a running copy of the app' : ''}.${part.routesSeen !== undefined ? ` ${routesSaid(part.routesSeen, part.routesFollowed, part.routesApart)}` : ''}`;
}

// Which of the two a run that fixed something it had only read can say; none when it fixed nothing of that kind.
function sourcesSaid(report: RunReport): string | undefined {
  const found = report.parts.flatMap((p) => p.findings);
  if (!report.plan?.fix || report.stopped || !found.some((f) => f.fix?.state === 'fixed' && f.fix.checked?.read)) return undefined;
  return found.some((f) => f.proof.state === 'proved' || sawIt(f)) ? SEEN_AND_READ : ONLY_READ;
}

const APART_SKIPPED = 'Some checks skip tests and examples, so there may be more issues in them than are listed here.';
const apartSaid = (n: number) => `${s(n, 'issue')} in tests and examples. ${n === 1 ? "It doesn't" : "They don't"} count as your app's.`;

function partLines(part: PartResult, report: RunReport, width: number, expanded: boolean): Line[] {
  const name = INSPECTORS[part.inspector].name;
  if (part.nothing) return nothingLines(part, width);
  if (part.couldntTest) return wrap([{ text: '✗ ', color: ERROR, chrome: true }, { text: `${name} · couldn’t test: ${printable(part.couldntTest)}` }], width, [{ text: '  ', chrome: true }]);
  const sections = new Map<Section, ProvedFinding[]>();
  for (const f of part.findings) {
    const sec = sectionOf(f);
    sections.set(sec, [...(sections.get(sec) ?? []), f]);
  }
  // With several apps, each app's findings under its folder, in the order they were proved; what belongs to no
  // one app, and what was not checked of the whole run, last.
  const apps = [...new Set(part.findings.flatMap((f) => (f.app !== undefined ? [f.app] : [])))];
  const apart = new Set(sections.get('In tests and examples'));
  const groups = apps.length > 1 ? [...apps.map((app) => ({ app, findings: part.findings.filter((f) => f.app === app && !apart.has(f)) })), { app: undefined, findings: part.findings.filter((f) => f.app === undefined || !apps.includes(f.app) || apart.has(f)) }] : [{ app: undefined, findings: part.findings }];
  const saidAbove = (list: ProvedFinding[]) => list.every((f) => f.proof.state === 'couldnt-test' && part.unfinished?.includes(f.proof.reason));
  const grouped = groups.map(({ app, findings }) => {
    const bySection = new Map<Section, Row[]>();
    const whole = app === undefined;
    for (const sec of ORDER) {
      const these = findings.filter((f) => sectionOf(f) === sec);
      const rows = sec === 'Not checked' ? notCheckedRows(these, whole ? part : { ...part, partial: undefined }, whole && part.inspector === 'kerckhoffs' ? report.compared : undefined, whole && part.inspector === 'kerckhoffs' ? report.plan?.unread : undefined, expanded) : folded(rowsOf(these, sec, Boolean(part.unproved) || saidAbove(these), expanded), expanded);
      if (rows.length) bySection.set(sec, rows);
    }
    return { app, bySection };
  });
  const head = wrap(headline(part, sections, Boolean(report.stopped), part.inspector === 'kerckhoffs' ? report.plan?.unread : undefined), width, [{ text: '  ', chrome: true }]);

  // Closed, they are one line, and their places take no part in where the others stand.
  const shownRows = (sec: Section, rows: Row[]) => (sec === 'In tests and examples' && !expanded ? [] : rows);
  const rows = grouped.flatMap((g) => [...g.bySection].flatMap(([sec, r]) => shownRows(sec, r)));
  const sevWidth = Math.max(0, ...rows.map((r) => (r.severity ? r.severity.length : 0)));
  const titleAt = INDENT + (sevWidth ? sevWidth + 2 : 0);
  const leftOf = (r: Row) => (r.severity ? titleAt : INDENT) + stringWidth(r.title);
  const placeAt = Math.max(0, ...rows.map(leftOf)) + GAP;
  // Wide when every row fits on one line; otherwise each place goes under its title.
  const wide = rows.every((r) => placeAt + stringWidth(r.place ?? '') <= width);

  const did = report.stopped ? undefined : didLine(part, report.plan?.parts.find((p) => p.inspector === part.inspector)?.reads);
  const read = part.findings.some((f) => f.fix?.state === 'fixed' && f.fix.checked?.read) && sourcesSaid(report) === ONLY_READ ? ONLY_READ : undefined;
  const out: Line[] = [...head, ...[did, read].flatMap((said) => (said ? wrap([{ text: said, dim: true }], Math.max(1, width - 2)).map((l): Line => [{ text: '  ', chrome: true }, ...l]) : []))];
  const unfinished = report.stopped ? undefined : part.unfinished;
  if (unfinished) out.push(...wrap([{ text: `${printable(unfinished).replace(/^the app/, 'The app')}.` }], Math.max(1, width - 2)).map((l): Line => [{ text: '  ', chrome: true }, ...l]));
  for (const { app, bySection } of grouped) {
    for (const [sec, secRows] of bySection) {
      // With several apps what no one app holds has a heading of its own, so it is never read as the last app's.
      const heading = app !== undefined ? (app ? printable(app) : 'the top folder') : grouped.length > 1 ? 'The whole repository' : undefined;
      if (heading && sec === [...bySection.keys()][0]) out.push([], [{ text: '  ', chrome: true }, { text: heading, bold: true, ...(app !== undefined ? { color: PATH } : {}) }]);
      const said = sec === 'To review' && part.unproved && !report.stopped ? 'Found in the code' : sec;
      if (sec === 'In tests and examples') out.push([], ...[apartSaid(faultsIn([...apart])), ...(expanded ? [APART_SKIPPED] : [])].flatMap((t) => wrap([{ text: t }], Math.max(1, width - 2)).map((l): Line => [{ text: '  ', chrome: true }, ...l])));
      else out.push([], [{ text: '  ', chrome: true }, { text: said, bold: true, ...(sec === 'Fixed' ? { color: SUCCESS } : {}) }]);
      const secShown = shownRows(sec, secRows);
      secShown.forEach((r, i) => {
        const lead = r.severity ? titleAt : INDENT;
        const first: Seg[] = r.severity
          ? [{ text: ' '.repeat(INDENT), chrome: true }, { text: r.severity, ...(SEVERITY_COLOR[r.severity] ? { color: SEVERITY_COLOR[r.severity] } : { dim: true }) }, { text: ' '.repeat(titleAt - INDENT - r.severity.length) }]
          : [{ text: ' '.repeat(INDENT), chrome: true }];
        const under: Seg = { text: ' '.repeat(lead), chrome: true };
        const place: Seg = { text: r.place ?? '', ...(r.placeIsPath ? { color: PATH } : { dim: true }) };
        if (wide) {
          out.push([...first, { text: r.title }, ...(r.place ? [{ text: ' '.repeat(placeAt - leftOf(r)) }, place] : [])]);
        } else {
          const titles = wrap([{ text: r.title }], Math.max(1, width - lead));
          out.push([...first, ...titles[0]!], ...titles.slice(1).map((l) => [under, ...l]));
          // A path breaks anywhere rather than be cut off; a reason breaks between words.
          if (r.place) out.push(...(r.placeIsPath ? hardWrap([place], Math.max(1, width - lead)) : wrap([place], Math.max(1, width - lead))).map((l) => [under, ...l]));
        }
        const manyFiles = new Set(r.findings.map((f) => f.file)).size > 1;
        if (expanded) {
          // What is said in the same words of several places is said once, after all of them.
          const told = new Map<string, ProvedFinding[]>();
          for (const f of r.findings) {
            const key = f.design ? JSON.stringify(f.design) : JSON.stringify([f.rule, f.message, evidenceOf(f)]);
            told.set(key, [...(told.get(key) ?? []), f]);
          }
          for (const [f, ...others] of [...told.values()] as [ProvedFinding, ...ProvedFinding[]][]) {
            // The row already says where when it is one file; a rule names its line only when several share the row.
            const all = [f, ...others];
            const at = manyFiles ? ` in ${listed(all.map((x) => `${printable(x.file)}${x.line ? `:${x.line}` : ''}`))}` : r.findings.length > 1 && f.line ? ` at ${all.length === 1 ? 'line' : 'lines'} ${listed(all.flatMap((x) => (x.line ? [String(x.line)] : [])))}` : '';
            const said = [`${f.rule}${at}`, printable(f.message), ...(f.design ? designSaid(f, true) : []), evidenceOf(f)].filter((x): x is string => Boolean(x));
            for (const para of said) out.push(...wrap([{ text: para, dim: true }], Math.max(1, width - titleAt)).map((l) => [{ text: ' '.repeat(titleAt), chrome: true }, ...l]));
          }
        }
        // A reason neighbours share is said once, under the last of them.
        const next = secShown[i + 1];
        if (r.detail && next?.detail !== r.detail) out.push(...wrap([{ text: r.detail, dim: true }], Math.max(1, width - titleAt)).map((l) => [{ text: ' '.repeat(titleAt), chrome: true }, ...l]));
      });
    }
  }
  if (part.unproved && !unfinished && !report.stopped) out.push(...whyLines(part.unproved, width));
  // What was measured is one set for all that stayed, so it is said once.
  const all = part.findings.flatMap((f) => ((c) => (c?.measured ? [{ ...c, measured: c.measured }] : []))(f.fix?.state === 'fixed' ? f.fix.checked : f.fix?.part))[0];
  const on = all?.measured;
  const shownBeside = on && (expanded ? on.beside : on.beside.slice(0, 3));
  const measured = on && `Measured in a VM with the design fixes that stayed: ${printable(measuredAt(on))}.${unprobedSaid(all)}${shownBeside!.length ? ` What also changed there: ${shownBeside!.map((b) => printable(b)).join('; ')}${on.beside.length > shownBeside!.length ? `; and ${on.beside.length - shownBeside!.length} more` : ''}.` : ''}`;
  const not = part.inspector === 'itten' ? notPutIn(part.findings, report.plan?.fix === true) : undefined;
  for (const said of [measured, not]) if (said) out.push([], ...wrap([{ text: said }], Math.max(1, width - 2)).map((l): Line => [{ text: '  ', chrome: true }, ...l]));
  return out;
}

// Why none of the findings was tried, and the one thing to do about it when Trimates knows one: after them, as
// the findings are what a person came for.
function whyLines(unproved: string, width: number): Line[] {
  const why = printable(unproved);
  const pairs: [string, string][] = [[DID_NOT_START.test(why) ? 'Why it didn’t start' : /^Trimates found no command that starts an app here|^there is no package\.json here/.test(why) ? 'Not started' : 'Why none was tried', why]];
  const can = whatYouCanDo(why);
  if (can) pairs.push(['What you can do', can]);
  const at = 2 + Math.max(...pairs.map(([label]) => stringWidth(label))) + GAP;
  const out: Line[] = [[]];
  for (const [label, text] of pairs) {
    // Beside its label when there is room for the words; under it otherwise.
    if (width - at >= 30) {
      const lines = wrap([{ text }], width - at);
      out.push([{ text: '  ', chrome: true }, { text: label, bold: true }, { text: ' '.repeat(at - 2 - stringWidth(label)) }, ...lines[0]!], ...lines.slice(1).map((l): Line => [{ text: ' '.repeat(at), chrome: true }, ...l]));
    } else out.push([{ text: '  ', chrome: true }, { text: label, bold: true }], ...wrap([{ text }], Math.max(1, width - INDENT)).map((l): Line => [{ text: ' '.repeat(INDENT), chrome: true }, ...l]));
  }
  return out;
}

// What became of the person's folder and where the fixes are, said once for the whole run; for a stopped run,
// where it stopped and what became of each VM it made, as Lima says.
// What follows only from the person stopping the run is one fact, said once at the end, not an error for each fix.
const FROM_THE_STOP = /the run was stopped/;

function closing(report: RunReport): string | undefined {
  if (!report.plan) return undefined;
  const branch = report.plan.fix ? report.plan.parts.find((p) => p.branch)?.branch : undefined;
  if (report.stopped) {
    const where = report.stopped.phase === 'fix' ? 'Stopped before the fixes were all checked.' : 'Stopped before proving.';
    const saved = branch ? ` Saved on ${printable(branch)}.` : '';
    const folder = report.savedStart ? 'in your folder only TRIMATES.md changed' : branch ? 'nothing in your folder changed' : 'nothing changed';
    const vms = report.stopped.vms;
    const left = vms.filter((v) => !v.gone).map((v) => printable(v.name));
    const vm = !vms.length
      ? `${folder[0]!.toUpperCase()}${folder.slice(1)}.`
      : left.length
        ? `The VM ${listed(left)} may still be there: ${left.map((n) => `limactl delete -f ${n}`).join(', ')}. ${folder[0]!.toUpperCase()}${folder.slice(1)}.`
        : `The VM is gone${report.savedStart ? ',' : ''} and ${folder}.`;
    const lost = report.notes?.some((n) => FROM_THE_STOP.test(n) && /could not be kept as a patch/.test(n)) ? ' The changes it was trying were not kept.' : '';
    return `${where}${saved}${lost} ${vm} To go on from there, ask to continue the last run.`;
  }
  const folder = report.savedStart ? 'In your folder, only TRIMATES.md changed: it now holds the start command.' : 'Nothing in your folder changed.';
  if (!report.plan.fix) return folder;
  return branch ? `Saved on ${printable(branch)}. ${folder}` : `No fix held, so no branch was made. ${folder}`;
}

// Said last, where the eye is when a report ends. Red is kept for what was confirmed, and stays once it is fixed: the fix
// is on a branch that nobody has merged. That something is safe to ship is never said.
function verdict(report: RunReport): Seg[] | undefined {
  const parts = report.parts.filter((p) => !p.nothing);
  if (!report.plan || report.stopped || !parts.length) return undefined;
  const found = parts.flatMap((p) => p.findings).filter((f) => !f.notRun && !f.standsIn);
  const confirmed = found.filter((f) => f.proof.state === 'proved');
  const atRisk = (list: ProvedFinding[]) => list.filter((f) => f.harm && STEP[f.harm] <= 2);
  const risk = faultsIn(atRisk(confirmed));
  if (risk) return [{ text: "Don't ship yet", bold: true, color: ERROR }, { text: ` · ${s(risk, 'confirmed issue')} ${risk === 1 ? 'puts' : 'put'} people, their data or your app at risk` }];
  const maybe = atRisk(found).filter((f) => f.proof.state === 'couldnt-test' && f.severity !== 'info' && !f.look);
  if (maybe.length) {
    const saw = maybe.filter(sawIt).length;
    const how = saw === maybe.length ? 'seen in testing' : saw ? 'seen in testing or found in your code' : 'found in your code';
    return [{ text: 'Check this before you ship', bold: true }, { text: ` · ${s(faultsIn(maybe), 'issue')} ${how} could put people, their data or your app at risk` }];
  }
  const n = faultsIn(confirmed);
  if (n) return [{ text: s(n, 'confirmed issue'), bold: true }, ...(confirmed.every((f) => f.harm) ? [{ text: ', none that puts people or their data at risk' }] : [])];
  if (parts.every((p) => p.couldntTest || p.unproved)) return [{ text: "Trimates couldn't test your app, so nothing is confirmed.", bold: true }];
  const less = parts.some((p) => p.couldntTest || p.unproved || p.unfinished || p.partial) ? ', but not everything was checked' : '';
  const left = (...secs: Section[]) => faultsIn(found.filter((f) => secs.includes(sectionOf(f))));
  const [review, byHand] = [left('To review', 'In a closer look at the first page', 'Seen on a copy', 'Still open'), left('Check by hand')];
  return [{ text: 'No confirmed issues', bold: true }, { text: `${less}${review ? ` · ${review} to review` : ''}${byHand ? ` · ${byHand} to check by hand` : ''}` }];
}

export function reportLines(report: RunReport, width: number, expanded = false): Line[] {
  const out: Line[] = [];
  report.parts.forEach((p, i) => out.push(...(i ? [[]] : []), ...partLines(p, report, width, expanded)));
  for (const note of (report.notes ?? []).filter((n) => !report.stopped || !FROM_THE_STOP.test(n))) out.push([], ...wrap([/^(?:This run continued run |\d+ offers? |To be asked again|Not locked: |Trimates wrote (?:a lock|locks) into |.{1,80} was asked for fixes (?:once|\d+ times)[. ]|The last commit is no longer the one check )/.test(note) ? { text: '● ', dim: true, chrome: true } : { text: '✗ ', color: ERROR, chrome: true }, { text: printable(note) }], width, [{ text: '  ', chrome: true }]));
  if (sourcesSaid(report) === SEEN_AND_READ) out.push([], ...wrap([{ text: SEEN_AND_READ }], Math.max(1, width - 2)).map((l): Line => [{ text: '  ', chrome: true }, ...l]));
  const end = closing(report);
  if (end) out.push([], ...wrap([{ text: end }], Math.max(1, width - 2)).map((l): Line => [{ text: '  ', chrome: true }, ...l]));
  const last = verdict(report);
  if (last) out.push([], ...wrap(last, Math.max(1, width - 2)).map((l): Line => [{ text: '  ', chrome: true }, ...l]));
  return out;
}

// The line a part shows while the run goes on: how many issues and checks not run it has, and what the run is
// doing now. "Couldn't test" is only for a part that was really stopped, always with its reason.
export function progressLine(part: PartResult, doing: string | undefined, width: number): Line[] {
  const { name, color } = INSPECTORS[part.inspector];
  const tint = color ? { color } : {};
  if (part.nothing) return nothingLines(part, width);
  if (part.couldntTest) return wrap([{ text: '✗ ', color: ERROR, chrome: true }, { text: `${name} · couldn’t test: ${printable(part.couldntTest)}` }], width, [{ text: '  ', chrome: true }]);
  const own = part.findings.filter((f) => !f.standsIn);
  const issues = own.filter((f) => !f.notRun && !f.look).length;
  const practice = own.filter((f) => f.look === 'good-practice').length;
  const look = own.filter((f) => f.look && !f.notRun).length - practice;
  let notRun = 0;
  let left = 0;
  for (const { notRun: n } of part.findings) {
    if (n?.what === 'routes' && n.left) left += n.left;
    else if (n) notRun += n.what === 'routes' ? (n.checks ?? 1) : 1;
  }
  // Nothing found by reading is no result while the app is still to be tried.
  const said = [...(issues || !doing ? [s(issues, 'issue')] : []), ...(look ? [`${look} to check by hand`] : []), ...(practice ? [`${practice} good practice`] : []), ...(notRun ? [`${s(notRun, 'check')} not run`] : []), ...(left ? [`${s(left, 'route')} not followed`] : []), ...(doing ? [doing] : [])].join(' · ');
  return wrap([{ text: '● ', chrome: true, ...tint }, { text: name, bold: true, ...tint }, { text: ` · ${said}` }], width, [{ text: '  ', chrome: true }]);
}
