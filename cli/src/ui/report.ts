import stringWidth from 'string-width';
import type { Severity } from '../inspectors/types.js';
import { bySeverity } from '../inspectors/types.js';
import type { ComparedSummary, Left } from '../run/control.js';
import type { PartResult, Phase, ProvedFinding, RunPlan } from '../run/types.js';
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

const PATH = INLINE_CODE;
const INDENT = 4;
// Between the widest title and the place column.
const GAP = 3;
const SEVERITY_COLOR: Partial<Record<Severity, string>> = { critical: ERROR, high: ERROR, medium: AMBER };

// To check: fixed and held, but with addresses the app ships, or files, that its new policy could not be shown to
// leave working.
type Section = 'Fixed' | 'To check' | 'Still open' | 'Proved' | 'To review' | 'Ruled out' | 'Not checked';
const ORDER: Section[] = ['Fixed', 'To check', 'Still open', 'Proved', 'To review', 'Ruled out', 'Not checked'];

// One line of a section: a severity and a title, or what was not checked; where it is, or why not; what is
// said under it; and, opened, the findings in it whole.
type Row = { severity?: Severity; title: string; place?: string; placeIsPath: boolean; detail?: string; findings: ProvedFinding[] };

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

function sectionOf(f: ProvedFinding): Section {
  if (f.notRun) return 'Not checked';
  if (f.fix) return f.fix.state === 'fixed' ? (f.fix.checked?.check ? 'To check' : 'Fixed') : 'Still open';
  if (f.proof.state === 'proved') return 'Proved';
  if (f.proof.state === 'not-reproducible') return 'Ruled out';
  return 'To review';
}

function detailOf(f: ProvedFinding, section: Section, unproved: boolean): string | undefined {
  if (section === 'Fixed' && f.fix?.state === 'fixed') {
    const answers = f.fix.checked?.answers ?? [];
    const dev = f.proof.state === 'proved' && f.proof.dev ? '; it was seen only on the dev server' : '';
    if (answers.length) return `${listed(answers.map((a) => a.route))} still ${answers.length === 1 ? 'answers as it' : 'answer as they'} did before the fix${dev}`;
    return f.fix.checked?.routes.length ? `Kerckhoffs no longer sees it on ${listed(f.fix.checked.routes)}` : undefined;
  }
  if (section === 'To check' && f.fix?.state === 'fixed' && f.fix.checked?.check) {
    const { hosts, unread } = f.fix.checked.check;
    const did = f.rule === 'csp-missing' ? 'Added a Content-Security-Policy' : 'Changed the Content-Security-Policy';
    const what = hosts.length ? `${did}. Check these before you merge: ${hosts.slice(0, 8).map((h) => printable(h)).join(', ')}${hosts.length > 8 ? ` and ${hosts.length - 8} more` : ''}.` : `${did}, and not everything the app ships was checked against it.`;
    const why = unread.length ? ` Not checked: ${unread.slice(0, 3).map((u) => printable(u)).join('; ')}.` : '';
    return `${what}${why} Sent first as Content-Security-Policy-Report-Only, it shows on the live site what it would block.`;
  }
  if (section === 'Still open' && f.fix?.state === 'open') return `${f.fix.attempts ? `${s(f.fix.attempts, 'attempt')}: ` : ''}${printable(f.fix.reason)}`;
  if (section === 'To review' && f.proof.state === 'couldnt-test' && !unproved) return `not tested: ${printable(f.proof.reason)}`;
  if (section === 'Ruled out' && f.proof.state === 'not-reproducible' && f.proof.reason) return printable(f.proof.reason);
  if (section === 'Proved' && f.proof.state === 'proved' && f.proof.dev) return 'seen only on the dev server, which your live site does not run';
  return undefined;
}

// What a finding's place is: its file and line, or the route or resource it is on.
const placeOf = (f: ProvedFinding) => printable(f.file);

function rowsOf(findings: ProvedFinding[], section: Section, unproved: boolean): Row[] {
  const rows: Row[] = [];
  for (const f of bySeverity(findings) as ProvedFinding[]) {
    const title = titleOf(f.rule);
    const detail = detailOf(f, section, unproved);
    const same = rows.find((r) => r.title === title && r.severity === f.severity && r.findings[0]!.file === f.file && r.detail === detail);
    if (same) same.findings.push(f);
    else rows.push({ severity: f.severity, title, placeIsPath: true, ...(detail ? { detail } : {}), findings: [f] });
  }
  for (const r of rows) {
    const lines = r.findings.flatMap((f) => (f.line ? [f.line] : [])).sort((a, b) => a - b);
    r.place = `${placeOf(r.findings[0]!)}${lines.length ? `:${lines.join(', ')}` : ''}`;
  }
  return rows;
}

const appOf = (file: string) => {
  const dir = file.split('/').slice(0, -1).join('/');
  return dir ? printable(dir) : 'this folder';
};

function notCheckedRows(findings: ProvedFinding[], part: PartResult, compared: ComparedSummary | undefined): Row[] {
  const rows: Row[] = [];
  const routes = new Map<string, { app: string; framework: string; n: number; findings: ProvedFinding[] }>();
  for (const f of findings) {
    if (f.notRun?.what === 'routes') {
      const key = `${f.notRun.framework}\0${appOf(f.file)}`;
      const at = routes.get(key) ?? { app: appOf(f.file), framework: f.notRun.framework, n: 0, findings: [] };
      at.n++;
      at.findings.push(f);
      routes.set(key, at);
    }
  }
  for (const r of routes.values()) rows.push({ title: `${s(r.n, 'route check')} in ${r.app}`, place: `${INSPECTORS[part.inspector].name} can’t read ${printable(r.framework)} routes yet`, placeIsPath: false, findings: r.findings });
  for (const f of findings) if (f.notRun?.what === 'advisories') rows.push({ title: `Known vulnerabilities in ${s(f.notRun.packages, 'package')}`, place: 'no advisory file', placeIsPath: false, findings: [f] });
  for (const l of compared?.left ?? []) {
    const [what, why] = LEFT_SAID[l.left];
    rows.push({ title: `${s(l.count, 'route')} ${what}, after the fix`, place: why, placeIsPath: false, findings: [] });
  }
  if (part.partial) rows.push({ title: 'Part of the folder', place: printable(part.partial), placeIsPath: false, findings: [] });
  return rows;
}

function headline(part: PartResult, sections: Map<Section, ProvedFinding[]>, stopped: boolean): Seg[] {
  const { name, color } = INSPECTORS[part.inspector];
  // An unfinished run's dot takes no colour: Kerckhoffs' own is green, which reads as done.
  const tint = color && !stopped ? { color } : {};
  const dot: Seg = { text: '● ', chrome: true, ...(stopped ? { dim: true } : tint) };
  const n = (sec: Section) => sections.get(sec)?.length ?? 0;
  if (part.unproved && !stopped) return [dot, { text: name, bold: true, ...tint }, { text: ` couldn’t test: ${printable(part.unproved)}` }];
  const verb = n('Fixed') ? `fixed ${s(n('Fixed'), 'problem')}` : n('Proved') ? `proved ${s(n('Proved'), 'problem')}` : undefined;
  const rest = [n('To check') && `${n('To check')} to check before merging`, n('Still open') && `${n('Still open')} still open`, n('To review') && `${n('To review')} to review`, n('Ruled out') && `${n('Ruled out')} ruled out`].filter((x): x is string => Boolean(x));
  const said = verb ? [` ${verb}`, ...rest].join(' · ') : rest.length ? ` · ${rest.join(' · ')}` : ' found no problems';
  return [dot, { text: name, bold: true, ...tint }, { text: said }];
}

// What was seen and sent for one finding, as the run recorded it, for Ctrl+O.
function evidenceOf(f: ProvedFinding, inspector: string): string | undefined {
  const parts: string[] = [];
  if (f.proof.state === 'proved') parts.push(f.seen?.length ? `${inspector} saw it live on ${listed(f.seen)}` : `${inspector} saw it on the running copy of the app`);
  if (f.proof.state === 'not-reproducible') parts.push(`${inspector} probed the running copy of the app and did not see it`);
  if (f.fix?.state === 'fixed' && f.fix.checked) {
    parts.push(`after the fix it ran the check on ${listed(f.fix.checked.routes)} again and no longer saw it`);
    const signIns = f.fix.checked.answers.filter((a) => a.signIn);
    if (signIns.length) parts.push(`${listed(signIns.map((a) => `${a.route} answered ${a.status}`))} to a sign-in with a wrong password, as before`);
  }
  return parts.length ? `${parts.join('; ')}.` : undefined;
}

function partLines(part: PartResult, report: RunReport, width: number, expanded: boolean): Line[] {
  const name = INSPECTORS[part.inspector].name;
  if (part.couldntTest) return wrap([{ text: '✗ ', color: ERROR, chrome: true }, { text: `${name} couldn’t test: ${printable(part.couldntTest)}` }], width, [{ text: '  ', chrome: true }]);
  const sections = new Map<Section, ProvedFinding[]>();
  for (const f of part.findings) {
    const sec = sectionOf(f);
    sections.set(sec, [...(sections.get(sec) ?? []), f]);
  }
  // With several apps, each app's findings under its folder, in the order they were proved; what belongs to no
  // one app, and what was not checked of the whole run, last.
  const apps = [...new Set(part.findings.flatMap((f) => (f.app !== undefined ? [f.app] : [])))];
  const groups = apps.length > 1 ? [...apps.map((app) => ({ app, findings: part.findings.filter((f) => f.app === app) })), { app: undefined, findings: part.findings.filter((f) => f.app === undefined || !apps.includes(f.app)) }] : [{ app: undefined, findings: part.findings }];
  const grouped = groups.map(({ app, findings }) => {
    const bySection = new Map<Section, Row[]>();
    const whole = app === undefined;
    for (const sec of ORDER) {
      const these = findings.filter((f) => sectionOf(f) === sec);
      const rows = sec === 'Not checked' ? notCheckedRows(these, whole ? part : { ...part, partial: undefined }, whole && part.inspector === 'kerckhoffs' ? report.compared : undefined) : rowsOf(these, sec, Boolean(part.unproved));
      if (rows.length) bySection.set(sec, rows);
    }
    return { app, bySection };
  });
  const head = wrap(headline(part, sections, Boolean(report.stopped)), width, [{ text: '  ', chrome: true }]);

  const rows = grouped.flatMap((g) => [...g.bySection.values()].flat());
  const sevWidth = Math.max(0, ...rows.map((r) => (r.severity ? r.severity.length : 0)));
  const titleAt = INDENT + (sevWidth ? sevWidth + 2 : 0);
  const leftOf = (r: Row) => (r.severity ? titleAt : INDENT) + stringWidth(r.title);
  const placeAt = Math.max(0, ...rows.map(leftOf)) + GAP;
  // Wide when every row fits on one line; otherwise each place goes under its title.
  const wide = rows.every((r) => placeAt + stringWidth(r.place ?? '') <= width);

  const out: Line[] = [...head];
  for (const { app, bySection } of grouped) {
    for (const [sec, secRows] of bySection) {
      if (app !== undefined && sec === [...bySection.keys()][0]) out.push([], [{ text: '  ', chrome: true }, { text: app ? printable(app) : 'the top folder', bold: true, color: PATH }]);
      out.push([], [{ text: '  ', chrome: true }, { text: sec, bold: true, ...(sec === 'Fixed' ? { color: SUCCESS } : {}) }]);
      secRows.forEach((r, i) => {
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
        if (expanded)
          for (const f of r.findings) {
            // The row already says where; a rule names its line only when several share the row.
            const said = [`${f.rule}${r.findings.length > 1 && f.line ? ` at line ${f.line}` : ''}`, printable(f.message), evidenceOf(f, name)].filter((x): x is string => Boolean(x));
            for (const para of said) out.push(...wrap([{ text: para, dim: true }], Math.max(1, width - titleAt)).map((l) => [{ text: ' '.repeat(titleAt), chrome: true }, ...l]));
          }
        // A reason neighbours share is said once, under the last of them.
        const next = secRows[i + 1];
        if (r.detail && next?.detail !== r.detail) out.push(...wrap([{ text: r.detail, dim: true }], Math.max(1, width - titleAt)).map((l) => [{ text: ' '.repeat(titleAt), chrome: true }, ...l]));
      });
    }
  }
  return out;
}

// What became of the person's folder and where the fixes are, said once for the whole run; for a stopped run,
// where it stopped and what became of each VM it made, as Lima says.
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
    return `${where}${saved} ${vm}`;
  }
  const folder = report.savedStart ? 'In your folder, only TRIMATES.md changed: it now holds the start command.' : 'Nothing in your folder changed.';
  if (!report.plan.fix) return folder;
  return branch ? `Saved on ${printable(branch)}. ${folder}` : `No fix held, so no branch was made. ${folder}`;
}

export function reportLines(report: RunReport, width: number, expanded = false): Line[] {
  const out: Line[] = [];
  report.parts.forEach((p, i) => out.push(...(i ? [[]] : []), ...partLines(p, report, width, expanded)));
  for (const note of report.notes ?? []) out.push([], ...wrap([{ text: '✗ ', color: ERROR, chrome: true }, { text: printable(note) }], width, [{ text: '  ', chrome: true }]));
  const end = closing(report);
  if (end) out.push([], ...wrap([{ text: end }], Math.max(1, width - 2)).map((l): Line => [{ text: '  ', chrome: true }, ...l]));
  return out;
}

// The line a part shows while the run goes on: how many issues and checks not run it has, and what the run is
// doing now. "Couldn't test" is only for a part that was really stopped, always with its reason.
export function progressLine(part: PartResult, doing: string | undefined, width: number): Line[] {
  const { name, color } = INSPECTORS[part.inspector];
  const tint = color ? { color } : {};
  if (part.couldntTest) return wrap([{ text: '✗ ', color: ERROR, chrome: true }, { text: `${name} couldn’t test: ${printable(part.couldntTest)}` }], width, [{ text: '  ', chrome: true }]);
  const issues = part.findings.filter((f) => !f.notRun).length;
  const notRun = part.findings.length - issues;
  const said = [s(issues, 'issue'), ...(notRun ? [`${s(notRun, 'check')} not run`] : []), ...(doing ? [doing] : [])].join(' · ');
  return wrap([{ text: '● ', chrome: true, ...tint }, { text: name, bold: true, ...tint }, { text: ` · ${said}` }], width, [{ text: '  ', chrome: true }]);
}
