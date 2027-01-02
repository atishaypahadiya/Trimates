// The contract every inspector meets, whatever it inspects: Kerckhoffs, Itten and Erlang. The runner, the
// tool and the screen know only this.

import type { Looks } from '../run/design-looks.js';
import type { Places } from '../run/seen-places.js';
import type { Beside } from '../run/control.js';
import type { Inspector } from '../ui/theme.js';

export type InspectorKind = 'security' | 'design' | 'reliability';

export type Severity = 'critical' | 'high' | 'medium' | 'low' | 'info';
// Most severe first: the order findings are shown and sent in.
export const SEVERITIES: readonly Severity[] = ['critical', 'high', 'medium', 'low', 'info'];

export type Counts = Record<Severity, number>;

// data: people, their data or their accounts. body: somebody's body. down: the app stops answering or loses data.
// way: somebody cannot read, reach or use something. none: no harm is told.
export const HARMS = ['data', 'body', 'down', 'money', 'slower', 'way', 'practice', 'none'] as const;
export type Harm = (typeof HARMS)[number];

// One request and its answer, in nothing but these: never a body, a header, a cookie or a value. route: as the code
// writes it, so no id is in it. as: nobody signed in, or one of the two people made up for the copy.
export type Asked = { method: string; route: string; as: 'anonymous' | 'a' | 'b'; status: number; got: 'let-in' | 'refused' | 'not-found' | 'failed' | 'held-back' | 'unclear' };

export type Finding = {
  // The check, as the inspector names it.
  rule: string;
  severity: Severity;
  // Where it is: a file relative to the folder inspected, or, for a finding on no file, the endpoint or
  // resource it is on (GET /orders, table public.payouts).
  file: string;
  line?: number;
  // Tells it from another report of its check on the same line (print.ts).
  print?: string;
  message: string;
  // The message in its parts, where it holds more than what was found: plain without a doubt around it, others for what it says
  // of other places, live for what a running app showed.
  says?: { plain: string; others?: string; live?: string };
  // What it would mean if it is right, by the rule and by what was seen. It says nothing of how sure the report is.
  harm?: Harm;
  // Room for the security request that showed it, before and after a fix. Nothing fills it yet.
  asked?: { before?: Asked; after?: Asked };
  // Of a header that is missing: no answer has it, so any one answer can show that; and where the project may set it all the same.
  header?: { onEveryAnswer?: true; setAt?: string };
  // Set on the places an inspector reports as one fault, alike on each of them. Each is proved and fixed on its
  // own, since what was seen at one place says nothing of the others; only the counts take them as one.
  joined?: string;
  snippet?: string;
  // What the report says it is about in place of its file: for one about a whole project, that project's folder.
  project?: string;
  // It is about a key or a password in the code.
  secret?: true;
  // The routes it is on, as METHOD /route, when the report gives them beside a file: a fix run checks them
  // still answer.
  routes?: string[];
  // What it is about, where the report says so beside its words: a table and its columns, the kind of
  // payload, or whose query it lets wait for ever.
  about?: { table?: string; columns?: string[]; payload?: string; waits?: 'pg'; covers?: string[] };
  // Set on a finding that only says a check did not run: what was left unjudged. It is no problem found.
  notRun?: NotRun;
  // Info the inspector wants a person to look at: a finding it is not sure of, what it took on the owner's word,
  // or what is worth doing and no problem where it is not done.
  look?: 'by-hand' | 'owner-word' | 'good-practice';
  sort?: Sort;
  shown?: Shown;
  // Where to change it, when that is not where it shows.
  cause?: { file: string; line: number };
  // The inspector's own edits that mend it: all of them go in, or none.
  ready?: ReadyEdit[];
  // Edits that change what the app's users see or can do, which go in only when the person takes them. They are never in
  // ready, so that nothing which puts those in can reach them.
  offer?: Offer;
  // A finding about the whole running app, in its check's own words for a person.
  design?: DesignSaid;
  // Found by the closer look at the first page alone, and only in dark mode.
  closer?: true;
  dark?: true;
  // The selectors of the elements it is on, where two looks at one page are laid side by side.
  on?: string[];
  // A finding about the whole app that layout or structure leaves without an edit: what it is about, for whoever writes one.
  // The words in it are the page's.
  work?: OpenWork;
};

export type Spot = { words: string; kind: string; page: string; h?: number; size?: number; by?: number; file?: string; line?: number; beside?: { words: string; kind: string; h: number } };
// sizes: what the app uses and how often, by Itten's own count.
export const SIZES = ['buttonHeights', 'fieldHeights', 'fieldText', 'textSizes', 'corners'] as const;
export type AppSizes = { [K in (typeof SIZES)[number]]?: { value: number; count: number }[] } & { textColours?: { value: string; count: number }[] };
export type OpenWork = { spots: Spot[]; sizes: AppSizes };

// pages: where it was seen. rest: what of it the edits beside it leave as it is; unready: why there are none. edits and
// offered are those of ready and offer in the words a person reads, which is all of an edit a screen or a record gets;
// choice: why the offered ones are the person's to choose.
export type DesignSaid = { head: string; change: string; pages: string[]; edits?: ToldEdit[]; choice?: string; offered?: ToldEdit[]; rest?: string; unready?: string; places?: PlacesSaid; mends?: PlaceNamed[]; leaves?: PlaceNamed[] };
// One measured place of a finding. mends and leaves: those its offer is for, and those it says it leaves open.
// field: the name a field sends its value under.
export type PlaceNamed = { page: string; words: string; field?: string };
const PLACES_NAMED = 200;
// All of them or none: a place that is left out would not be held against the offer. clean: what takes secrets out of each.
export function namedPlaces(design: { mends?: unknown; leaves?: unknown }, clean = (s: string) => s): Pick<DesignSaid, 'mends' | 'leaves'> {
  const text = (s: unknown, most: number): s is string => typeof s === 'string' && s.length <= most && !/[\p{C}\p{Zl}\p{Zp}]/u.test(s);
  const list = (v: unknown) => (Array.isArray(v) && v.length <= PLACES_NAMED && v.every((p: Partial<PlaceNamed> | null) => text(p?.page, 2000) && p.page && text(p.words, 60) && (p.field === undefined || text(p.field, 200))) ? (v as PlaceNamed[]).map((p) => ({ page: clean(p.page), words: clean(p.words), ...(p.field === undefined ? {} : { field: clean(p.field) }) })) : undefined);
  const [mends, leaves] = [list(design.mends), list(design.leaves)];
  return mends?.length && leaves ? { mends, leaves } : {};
}
// How many places the edits mend, by the code. seen: those on a page that was opened; forms: of those, the ones that can look
// otherwise where another part asks for it.
export type PlacesSaid = { all: number; seen: number; forms: number };
export const placesOf = (v: unknown): PlacesSaid | undefined => {
  const p = (v ?? {}) as Partial<PlacesSaid>;
  const whole = (n: unknown, most: number): n is number => Number.isInteger(n) && (n as number) >= 0 && (n as number) <= most;
  return whole(p.all, 100_000) && p.all > 0 && whole(p.seen, p.all) && whole(p.forms, p.seen) ? { all: p.all, seen: p.seen, forms: p.forms } : undefined;
};
// The whole lines as they stand, and as they would be.
export type ToldEdit = { file: string; line: number; from: string; to: string };
// Which pages of a running app were opened. door: those that ask for a sign-in, so nothing of them was seen. left: acts may
// do more than show a page; more are past the most it opens or one more of a kind; time, there was none left for.
// unread: files that could not be read for where a fix goes; noCode: there was no code to read for it. dropped: findings
// with an edit that does not fit the code in the person's folder. smaller: notes of the closer look that are only counted.
// turnedAway: the app refused to give them for a while, all of it or one width.
export type PagesRead = { read: string[]; door: string[]; failed: string[]; turnedAway?: string[]; held?: string[]; left: { acts: number; more: number; time: number }; unread?: number; noCode?: true; dropped?: number; smaller?: number };

// Every list in it, so that one added later is cleaned as well.
export const cleanPages = (pages: PagesRead, clean: (text: string) => string): PagesRead => Object.fromEntries(Object.entries(pages).map(([k, v]) => [k, Array.isArray(v) ? v.map(clean) : v])) as PagesRead;

// changes: what is different for a user. may: the parts of the answers it is declared to alter.
// why is left out where the message of the finding says it: that is cut to a line only once secrets are out of the whole of it.
export type Offer = { changes: string; why?: string; may: Beside[]; edits: ReadyEdit[] };

// What works but is done in a riskier way, or is not there at all, is never called a hole.
export const SORTS = ['hole', 'crash', 'slow', 'riskier', 'missing', 'stray'] as const;
export type Sort = (typeof SORTS)[number];

// What must come once a finding is mended, where no one status says it.
export const MUST = {
  'turned-away': 'the app must turn this request away, and neither show nor change anything for it',
  'same-answer': 'the app must answer the same whether or not the address has an account',
  stops: 'the app must stop wrong sign-ins before it has taken this many',
  'goes-on': 'the app must refuse this request itself and go on answering others',
  'not-shown': 'the answer must come without what was seen in it',
  'file-refused': 'the app must refuse this file',
  'not-kept': 'the app must not keep what this request sent',
  'session-over': 'a session that was ended must open nothing any more',
  'not-heard': 'this message must not arrive at this socket',
  'own-value': 'the app must work this value out from its own data, whatever the request says',
  'needs-setting': 'the app must refuse to start without this setting, and say which one',
  'no-more': 'starting the app again must add nothing to what is there',
} as const;
export type Must = keyof typeof MUST;
export const ASKERS = ['nobody', 'A', 'B', 'owner'] as const;
export const COUNTED = ['statements', 'writes', 'calls'] as const;
export const MEASURED = ['font-size', 'line-height', 'letter-spacing', 'line-length', 'contrast', 'target-size', 'border-radius', 'gap', 'row-gap', 'column-gap', 'width', 'height', ...(['margin', 'padding'] as const).flatMap((p) => [p, `${p}-top`, `${p}-right`, `${p}-bottom`, `${p}-left`] as const)] as const;

// What was seen on the copy, as facts and never as words: it goes to the fixer as sentences of Trimates' own, so the
// app under test, its answers and the inspectors' reports have no field here to speak through.
export type Shown =
  | { kind: 'answer'; who: (typeof ASKERS)[number]; route: string; came: number | 'none'; must: { status: number } | { is: Must } }
  // A setting that is missing is on no route; every other sentence says where.
  | { kind: 'answer'; who: (typeof ASKERS)[number]; route?: undefined; came: number | 'none'; must: { is: 'needs-setting' } }
  | { kind: 'count'; route: string; of: (typeof COUNTED)[number]; one: { rows: number; number: number }; many: { rows: number; number: number } }
  | { kind: 'page'; what: (typeof MEASURED)[number]; value: number; scale: number[] };

// digest: of the whole file. lines: every line the edit touches, whole, and once when no other place in the file read
// the same, which is what lets the place be found again after an earlier fix has moved it. end: it adds after the last line.
export type Was = { digest: string; lines?: string; once?: true; end?: true };
// The edit unit the three inspectors share (packages/*/lib/fix.js, packages/itten/inspector/edits.js), with what stood
// there when it was read. line and column count from 1, column and length in UTF-16 units, after a byte order mark.
export type ReadyEdit = { file: string; line: number; column: number; length: number; replace: string; was?: Was } | { create: string; content: string } | { remove: string; was?: Was };

export type NotRun = { what: 'routes'; framework: string; app?: string; checks?: number; left?: number } | { what: 'advisories'; packages: number };

// pass: it judged and found nothing failing. findings: it found something. error: it judged nothing that
// can be relied on (refused, crashed, timed out, stopped, or its report could not be read).
export type InspectorStatus = 'pass' | 'findings' | 'error';

// files: each as file or file:line, and none where it is not in a file of the folder.
export type Unread = { by: Inspector; why: string; files: string[] };

export type InspectorResult = {
  status: InspectorStatus;
  counts: Counts;
  findings: Finding[];
  // Set when it ran but not everything could be judged: what was left out. Silence then vouches for nothing.
  partial?: string;
  // The same, place by place: only there when it names every one, so that two runs can be held against each other.
  notRead?: Unread[];
  // Why there is no result to rely on, when status is error.
  error?: string;
  // Set when it was cut short rather than ending by itself.
  ended?: 'stopped' | 'timedOut' | 'memory';
  ms: number;
  // Everything it printed, cleaned and scrubbed, newest kept when there was too much.
  raw: string[];
  // Where the secrets it found sit, places only and never a value, so what else is said of the same code can
  // hide them too.
  located?: Located[];
  // Where each finding is, in all its places and none of its words: what a copy shows is joined to it.
  places?: Places;
  // The routes the code shows, as METHOD /path, when the inspector lists them: what a fix run compares.
  routes?: string[];
  // How many it lists, 0 included: routes is cut at what a fix run can compare.
  routesSeen?: number;
  routesFollowed?: RoutesFollowed;
  routesApart?: number;
  pages?: PagesRead;
  // What look.js measured, twice, for laying beside the same pages with an edit.
  looks?: Looks;
  // How long until the app takes as many requests again as before that look, where its answers say so.
  allowance?: { seconds: number };
};

// What the runner hands an adapter to read: how the program ended, what it printed, and the report it wrote.
export type RunOutput = { code: number | null; lines: string[]; report?: string; reportError?: string; also?: readonly string[] };

// Where a value an inspector read is, as its report places it: a line of a file in the folder, and, when the
// report says, the column it starts at, its length and the public prefix it opens with. Trimates reads it
// there only to hide it.
export type Located = { file: string; line: number; column?: number; length?: number; prefix?: string };

// Of the routes seen, how many were followed (of), how many of those to the end, and how many of these with a
// step that was read in part. Unknown for a framework that is read and not followed.
export type RoutesFollowed = { of: number; toTheEnd: number; withDoubt: number };

// What an adapter makes of a run.
export type Parsed = Omit<InspectorResult, 'ms' | 'raw'> & { located?: Located[] };

export type InspectorAdapter = {
  id: string;
  name: string;
  kind: InspectorKind;
  description: string;
  // The command's name, as the person would type it.
  binary: string;
  // Its entry script within its bundled folder, inspectors/<id>/.
  entry: string;
  // What it inspects: a folder (left out), or a page served on this computer at an address.
  input?: 'folder' | 'page';
  // Whether a run reaches no network. An offline inspector is fenced off the network as well, and runs
  // without asking inside the project; any other asks first, as a coding agent does.
  offline: boolean;
  // Whether it must read files named like credentials in the folder it inspects (.env, *.pem), as a
  // security scanner must. Its own code is readable either way.
  readsSecrets: boolean;
  // Whether it may read the example env files at the top of the folder it inspects (.env.example and the like),
  // when it does not read credentials otherwise: Erlang alone, for the database settings in them. Their values
  // are hidden in all it says (cli/CONTRACT.md).
  readsEnvExamples?: boolean;
  // Set for one that may read source files and migrations that only the word "secret" in their path keeps closed: the names
  // its checks go by, since of those files nothing else it says is taken.
  readsSecretSources?: readonly string[];
  // Whether a run starts other programs. One that does not may start nothing but itself and its interpreter.
  startsProcesses: boolean;
  // The folders whose programs one that starts others may start, as a browser's; left out, it may start any.
  programs?(input: { env: NodeJS.ProcessEnv; home: string; code: string }): string[];
  // Variables that send what it would write outside its report into scratch, the run's own folder.
  // send: a header to send with every request for a page.
  envFor?(scratch: string, send?: { name: string; value: string }): Record<string, string>;
  // How long a run may take, where the shared limit is too short for it.
  timeoutMs?: number;
  // The most memory it and all it started may hold together, where what it reads may mean to fill this Mac's.
  memoryBytes?: number;
  // What a run leaves unchecked by design, for the model to pass on.
  scope?: string;
  // The arguments for one read-only run on target ('.', the folder it runs in, which is folder), writing its
  // report to out; url is the page, for an inspector of pages.
  // also: paths of the app to open beside the page, for one that reads several. files: a list of the only files of the
  // folder it may read for the code; none given, it reads no code. locks: a list of the locks to tell of.
  args(input: { target: string; out: string; folder: string; url?: string; also?: readonly string[]; files?: string; locks?: string }): string[];
  // The result, from however the run went. Never throws: anything it cannot read is an error result.
  parse(run: RunOutput): Parsed;
  // What it printed, as it may be shown, given the findings parse made of it (none when the run never got
  // that far). One that reads credentials says them in its own words, which Trimates does not pass on.
  retell?(lines: string[], findings: Finding[]): string[];
};

export const noCounts = (): Counts => ({ critical: 0, high: 0, medium: 0, low: 0, info: 0 });

export function countOf(findings: Finding[]): Counts {
  const counts = noCounts();
  for (const severity of SEVERITIES) counts[severity] = faultsIn(findings.filter((f) => f.severity === severity));
  return counts;
}

export const faultsIn = (findings: Finding[]): number => new Set(findings.map((f) => f.joined ?? f)).size;

// Most severe first, then by file and line, so the same report always reads the same way.
export function bySeverity(findings: Finding[]): Finding[] {
  return [...findings].sort((a, b) => SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity) || a.file.localeCompare(b.file) || (a.line ?? 0) - (b.line ?? 0) || a.rule.localeCompare(b.rule));
}

// "2 high, 1 medium", or "no findings".
export function countsText(counts: Counts): string {
  const parts = SEVERITIES.filter((s) => counts[s]).map((s) => `${counts[s]} ${s}`);
  return parts.length ? parts.join(', ') : 'no findings';
}
