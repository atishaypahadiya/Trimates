// The contract every inspector meets, whatever it inspects: Kerckhoffs, Itten and Erlang. The runner, the
// tool and the screen know only this.

export type InspectorKind = 'security' | 'design' | 'reliability';

export type Severity = 'critical' | 'high' | 'medium' | 'low' | 'info';
// Most severe first: the order findings are shown and sent in.
export const SEVERITIES: readonly Severity[] = ['critical', 'high', 'medium', 'low', 'info'];

export type Counts = Record<Severity, number>;

export type Finding = {
  // The check, as the inspector names it.
  rule: string;
  severity: Severity;
  // Where it is: a file relative to the folder inspected, or, for a finding on no file, the endpoint or
  // resource it is on (GET /orders, table public.payouts).
  file: string;
  line?: number;
  message: string;
  snippet?: string;
  // The routes it is on, as METHOD /route, when the report gives them beside a file: a fix run checks them
  // still answer.
  routes?: string[];
  // What it is about, where the report says so beside its words: a table and its columns, the kind of
  // payload, or whose query it lets wait for ever.
  about?: { table?: string; columns?: string[]; payload?: string; waits?: 'pg' };
  // Set on a finding that only says a check did not run: what was left unjudged. It is no problem found.
  notRun?: NotRun;
  // Info the inspector wants a person to look at: a finding it is not sure of, what it took on the owner's word,
  // or what is worth doing and no problem where it is not done.
  look?: 'by-hand' | 'owner-word' | 'good-practice';
};

export type NotRun = { what: 'routes'; framework: string; app?: string; checks?: number; left?: number } | { what: 'advisories'; packages: number };

// pass: it judged and found nothing failing. findings: it found something. error: it judged nothing that
// can be relied on (refused, crashed, timed out, stopped, or its report could not be read).
export type InspectorStatus = 'pass' | 'findings' | 'error';

export type InspectorResult = {
  status: InspectorStatus;
  counts: Counts;
  findings: Finding[];
  // Set when it ran but not everything could be judged: what was left out. Silence then vouches for nothing.
  partial?: string;
  // Why there is no result to rely on, when status is error.
  error?: string;
  // Set when it was cut short rather than ending by itself.
  ended?: 'stopped' | 'timedOut';
  ms: number;
  // Everything it printed, cleaned and scrubbed, newest kept when there was too much.
  raw: string[];
  // Where the secrets it found sit, places only and never a value, so what else is said of the same code can
  // hide them too.
  located?: Located[];
  // The routes the code shows, as METHOD /path, when the inspector lists them: what a fix run compares.
  routes?: string[];
  // The kinds of problem its checks judge, when the report lists them.
  known?: KnownCheck[];
};

// One check, or several that ran as one, by the rules it reports. quiet: the places it judged and found fine,
// each with its reason; judgedNothing: it had nothing of its kind to judge, so its silence says nothing.
export type KnownCheck = { rules: string[]; quiet: { file: string; line?: number; route?: string; reason: string }[]; judgedNothing?: true };

// What the runner hands an adapter to read: how the program ended, what it printed, and the report it wrote.
export type RunOutput = { code: number | null; lines: string[]; report?: string; reportError?: string };

// Where a value an inspector read is, as its report places it: a line of a file in the folder, and, when the
// report says, the column it starts at, its length and the public prefix it opens with. Trimates reads it
// there only to hide it.
export type Located = { file: string; line: number; column?: number; length?: number; prefix?: string };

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
  // Whether a run starts other programs. One that does not may start nothing but itself and its interpreter.
  startsProcesses: boolean;
  // The folders whose programs one that starts others may start, as a browser's; left out, it may start any.
  programs?(input: { env: NodeJS.ProcessEnv; home: string; code: string }): string[];
  // Variables that send what it would write outside its report into scratch, the run's own folder.
  envFor?(scratch: string): Record<string, string>;
  // What a run leaves unchecked by design, for the model to pass on.
  scope?: string;
  // The arguments for one read-only run on target ('.', the folder it runs in, which is folder), writing its
  // report to out; url is the page, for an inspector of pages.
  args(input: { target: string; out: string; folder: string; url?: string }): string[];
  // The result, from however the run went. Never throws: anything it cannot read is an error result.
  parse(run: RunOutput): Parsed;
  // What it printed, as it may be shown, given the findings parse made of it (none when the run never got
  // that far). One that reads credentials says them in its own words, which Trimates does not pass on.
  retell?(lines: string[], findings: Finding[]): string[];
};

export const noCounts = (): Counts => ({ critical: 0, high: 0, medium: 0, low: 0, info: 0 });

export function countOf(findings: Finding[]): Counts {
  const counts = noCounts();
  for (const f of findings) counts[f.severity]++;
  return counts;
}

// Most severe first, then by file and line, so the same report always reads the same way.
export function bySeverity(findings: Finding[]): Finding[] {
  return [...findings].sort((a, b) => SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity) || a.file.localeCompare(b.file) || (a.line ?? 0) - (b.line ?? 0) || a.rule.localeCompare(b.rule));
}

// "2 high, 1 medium", or "no findings".
export function countsText(counts: Counts): string {
  const parts = SEVERITIES.filter((s) => counts[s]).map((s) => `${counts[s]} ${s}`);
  return parts.length ? parts.join(', ') : 'no findings';
}
