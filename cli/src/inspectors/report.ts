import { printOf, tellApart } from './print.js';
import { HARMS, type Finding, type Severity } from './types.js';

// report/1 and finding/1: the one format Itten, Kerckhoffs and Erlang all write, defined by Itten's schemas
// (pinned by Kerckhoffs 0.6.0 at Itten v0.3.5; read 2026-12-18). A report has status complete, partial or
// refused, a reason unless complete, and findings; a finding has check, severity (error, warning or info),
// message and where: locations (file, line), endpoints (method, route), resources (kind, name) or elements.
//
// error is a failing finding, warning one that fails a run too but may be the brief's mistake rather than
// the code's, info never fails a run. Trimates' scale has more steps than the format; nothing in it is
// critical or low.
export const SEVERITY_OF: Record<string, Severity> = { error: 'high', warning: 'medium', info: 'info' };

// One reason that many live checks share is said once, with how many: each in turn would fill the line before the next reason came.
export function whyOnce(reason: unknown): unknown {
  if (typeof reason !== 'string') return reason;
  const why = new Map<string, string[]>();
  for (const part of reason.split('; ')) {
    const [, check, same] = /^(live [^:]+): (.+)$/.exec(part) ?? [];
    why.set(same ?? part, [...(why.get(same ?? part) ?? []), check ?? '']);
  }
  return [...why].map(([said, checks]) => (!checks[0] ? said : checks.length === 1 ? `${checks[0]}: ${said}` : `${checks.length} live checks, ${checks[0]!.slice('live '.length)} among them: ${said}`)).join('; ');
}

export type Report = { status: 'complete' | 'partial' | 'refused'; reason?: string; findings: Finding[]; unread: number };

const text = (v: unknown, max = 2000): string | undefined => (typeof v === 'string' && v.trim() ? v.slice(0, max) : undefined);
const first = (v: unknown): Record<string, unknown> | undefined => (Array.isArray(v) && v[0] && typeof v[0] === 'object' ? (v[0] as Record<string, unknown>) : undefined);

// Where a finding is, as one place: its first location, else its first endpoint, resource or element.
function placeOf(where: unknown): { file: string; line?: number } | undefined {
  if (!where || typeof where !== 'object') return undefined;
  const w = where as Record<string, unknown>;
  const loc = first(w.locations);
  if (loc && text(loc.file)) return { file: text(loc.file, 500)!, ...(Number.isInteger(loc.line) && (loc.line as number) > 0 ? { line: loc.line as number } : {}) };
  const ep = first(w.endpoints);
  if (ep && text(ep.method) && text(ep.route)) return { file: `${text(ep.method, 20)} ${text(ep.route, 500)}` };
  const res = first(w.resources);
  if (res && text(res.kind) && text(res.name)) return { file: `${text(res.kind, 40)} ${text(res.name, 500)}` };
  const el = first(w.elements);
  // finding/1 names the element's selector sel (Itten 0.5.3's schema/finding.schema.json); selector is kept
  // for a report written to the contract's prose.
  if (el) return { file: text(el.sel, 500) ?? text(el.selector, 500) ?? text(el.page, 500) ?? 'the page' };
  return undefined;
}

// A finding's endpoints beside a file, each as METHOD /route; when the endpoint is its place, it is already file.
const ROUTE = /^[A-Z]{3,7} \/[\x21-\x7e]{0,200}$/;
function routesOf(where: unknown, file: string): string[] {
  const eps = where && typeof where === 'object' ? (where as Record<string, unknown>).endpoints : undefined;
  if (!Array.isArray(eps) || ROUTE.test(file)) return [];
  const out = eps.slice(0, 20).flatMap((e) => (e && typeof e === 'object' && typeof e.method === 'string' && typeof e.route === 'string' ? [`${e.method} ${e.route}`] : []));
  return [...new Set(out.filter((r) => ROUTE.test(r)))];
}

// An adapter's say in how one finding is read, given the finding as written: Kerckhoffs' findings about a
// secret are told from their fields, never from its words.
export type Shape = (written: Record<string, unknown>, finding: Finding) => Finding;

export function readFinding(v: unknown, shape?: Shape): Finding | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const f = v as Record<string, unknown>;
  const rule = text(f.check, 200);
  const severity = typeof f.severity === 'string' ? SEVERITY_OF[f.severity] : undefined;
  const message = text(f.message);
  const place = placeOf(f.where);
  if (!rule || !severity || !message || !place) return undefined;
  const routes = routesOf(f.where, place.file);
  const print = printOf(f.fingerprint);
  const project = projectOf(f, place.file);
  const read = { rule, severity, ...place, ...(print ? { print } : {}), ...(project ? { project } : {}), message, ...(routes.length ? { routes } : {}) };
  const says = saysOf(f);
  const header = headerOf(f);
  const harm = HARMS.find((h) => h === ownOf(f)?.harm);
  const said = { ...read, ...(harm ? { harm } : {}), ...(says ? { says } : {}), ...(header ? { header } : {}) };
  return shape ? shape(f, said) : said;
}

// nosniff|. is about the project at the top, wherever it is told; auth-rate-limit|.|api/login.js|POST /login is about its file.
function projectOf(f: Record<string, unknown>, file: string): string | undefined {
  if (typeof f.fingerprint !== 'string') return undefined;
  const parts = f.fingerprint.split(/[|#]/);
  const about = parts[1] === '<project>' ? '.' : parts[1];
  return about && /^[\w@.-]+(?:\/[\w@.-]+)*$/.test(about) && about.length <= 300 && !parts.includes(file) ? about : undefined;
}
function ownOf(f: Record<string, unknown>): Record<string, unknown> | undefined {
  return typeof f.specialist === 'string' && Object.hasOwn(f, f.specialist) ? (f[f.specialist] as Record<string, unknown> | undefined) : undefined;
}
function headerOf(f: Record<string, unknown>): Finding['header'] {
  const { onEveryAnswer, setAt } = ownOf(f) ?? {};
  const { file, line } = (setAt ?? {}) as Record<string, unknown>;
  const at = typeof file === 'string' && file.length <= 300 && Number.isInteger(line) ? `${file}:${line as number}` : undefined;
  return onEveryAnswer === true || at ? { ...(onEveryAnswer === true ? { onEveryAnswer: true as const } : {}), ...(at ? { setAt: at } : {}) } : undefined;
}
function saysOf(f: Record<string, unknown>): Finding['says'] {
  const s = ownOf(f)?.says;
  if (!s || typeof s !== 'object') return undefined;
  const { plain, others, live } = s as Record<string, unknown>;
  const [p, o, l] = [plain, others, live].map((v) => text(v));
  return p ? { plain: p, ...(o ? { others: o } : {}), ...(l ? { live: l } : {}) } : undefined;
}

// Whatever is hidden in a message is hidden in what stands beside it as well.
export const cleanParts = (f: Finding, clean: (s: string) => string): Pick<Finding, 'says' | 'header'> => ({
  ...(f.says ? { says: Object.fromEntries(Object.entries(f.says).map(([k, v]) => [k, clean(v)])) as Finding['says'] } : {}),
  ...(f.header ? { header: { ...f.header, ...(f.header.setAt ? { setAt: clean(f.header.setAt) } : {}) } } : {}),
});

// Kerckhoffs and Erlang make one finding of the same fault in many places, the others under same. Here each is
// a finding of its own, in the words it was found with.
const MAX_PLACES = 500;
function apart(v: unknown): unknown[] {
  const f = (v ?? {}) as Record<string, unknown>;
  const ext = ownOf(f);
  if (!ext || !Array.isArray(ext.same) || typeof f.message !== 'string') return [v];
  const { same, says: whole, ...own } = ext;
  const { others, ...alone } = (whole ?? {}) as { others?: string };
  return [
    { ...f, message: others && f.message.endsWith(others) ? f.message.slice(0, -others.length) : f.message, [f.specialist as string]: { ...own, ...(Object.keys(alone).length ? { says: alone } : {}) } },
    ...(same as unknown[]).slice(0, MAX_PLACES).map((x) => {
      const { fingerprint, message, says, locations, endpoints, fix } = (x ?? {}) as Record<string, unknown>;
      const { fix: _, ...rest } = own;
      return { ...f, fingerprint, message, where: { locations, ...(endpoints ? { endpoints } : {}) }, [f.specialist as string]: { ...rest, ...(says ? { says } : {}), ...(fix ? { fix } : {}) } };
    }),
  ];
}

// A report as written, or why it cannot be read. A finding that is not one is counted, not fatal.
export function readReport(json: string, shape?: Shape): Report | { error: string } {
  let r: unknown;
  try {
    r = JSON.parse(json);
  } catch {
    // Not the parser's message: it quotes the start of the file, and the file is not to be trusted.
    return { error: 'the report is not JSON' };
  }
  if (!r || typeof r !== 'object') return { error: 'the report is not an object' };
  const o = r as Record<string, unknown>;
  if (o.schema !== 'report/1') return { error: `the report is ${typeof o.schema === 'string' ? o.schema.slice(0, 40) : 'of no known schema'}, not report/1` };
  if (o.status !== 'complete' && o.status !== 'partial' && o.status !== 'refused') return { error: 'the report has no status' };
  if (!Array.isArray(o.findings)) return { error: 'the report has no findings list' };
  const findings: Finding[] = [];
  let unread = 0;
  for (const [i, f] of o.findings.entries()) {
    const places = apart(f);
    for (const place of places) {
      const read = readFinding(place, shape);
      if (read) findings.push(places.length > 1 ? { ...read, joined: `${read.rule} ${i}` } : read);
      else unread++;
    }
  }
  return { status: o.status, ...(text(whyOnce(o.reason)) ? { reason: text(whyOnce(o.reason))! } : {}), findings: tellApart(findings), unread };
}

// The line a specialist prints per finding: severity padded, check, file:line, message, two spaces between.
export const FINDING_LINE = /^(error|warning|info)\s+(\S+) {2}(.*?) {2}(.*)$/;

// Findings from what was printed, for when the report cannot be read.
export function findingsFromOutput(lines: string[]): Finding[] {
  const out: Finding[] = [];
  for (const l of lines) {
    const m = FINDING_LINE.exec(l);
    if (!m) continue;
    const [, sev, rule, where, message] = m;
    const at = /^(.*):(\d*)$/.exec(where!);
    const line = at?.[2] ? Number(at[2]) : undefined;
    out.push({ rule: rule!, severity: SEVERITY_OF[sev!]!, file: (at ? at[1] : where) || '(no location)', ...(line ? { line } : {}), message: message! });
  }
  return out;
}
