import type { CommitFiles } from './commit-files.js';

// Kerckhoffs in the VM only asks the running app. What it saw is joined here to what Kerckhoffs read on this Mac, as its
// own mergeLive would: by check and route, or by the line of the code. The places are this Mac's own. From the VM come
// only findings it says it saw live, and each is cleaned as before once it is read.

// Where a finding of this Mac's report is, and none of its words. where: as the report writes it.
type Place = { check: string; severity: string; where: Record<string, unknown>; detection: string[] };
// at: each finding as its check made it, before findings alike were made one or lowered: a sighting at one place says
// nothing of the others. told: the places that a finding of the report starts at. gaps: what the checks could not read.
export type Places = { at: Place[]; told: string[]; gaps: string[] };

type Route = { method: string; route: string };
type Seen = Place & { message: string; mine?: 'read' | 'set' };
const record = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const parsed = (json: string): Record<string, unknown> => {
  try {
    return record(JSON.parse(json));
  } catch {
    return {};
  }
};
const routesOf = (f: Place): Route[] => list(f.where.endpoints).map((e) => record(e) as Route);
const key = (r: Route) => `${r.method} ${r.route}`;
const lineOf = (l: unknown) => `${record(l).file}:${record(l).line}`;
const linesOf = (f: Place) => list(f.where.locations).map(lineOf);
const placed = (check: string, line: string) => `${check} ${line}`;
const live = (f: Place) => f.detection.includes('live');
const isPlace = (v: unknown): v is Place => {
  const f = record(v);
  return typeof f.check === 'string' && typeof f.severity === 'string' && Array.isArray(f.detection) && f.detection.length > 0 && f.detection.every((d) => typeof d === 'string') && Object.keys(record(f.where)).length > 0;
};

// Undefined when the report does not say where its findings were.
export function placesOf(report: string): Places | undefined {
  const r = parsed(report);
  const asRead = record(record(r.kerckhoffs).asRead);
  if (!Array.isArray(asRead.places)) return undefined;
  const told = list(r.findings).filter(isPlace).flatMap((f) => [f.where, ...list(record((f as unknown as Record<string, unknown>).kerckhoffs).same)].map((w) => placed(f.check, lineOf(list(record(w).locations)[0]))));
  return {
    at: asRead.places.filter(isPlace).map(({ check, severity, where, detection }) => ({ check, severity, where, detection })),
    told: [...new Set(told)],
    gaps: list(asRead.gaps).filter((g): g is string => typeof g === 'string'),
  };
}

const RANK: Record<string, number> = { info: 0, warning: 1, error: 2 };
const UNREAD = /^(.+?): (?:not read|too large)/;
const BY_LINE = new Set(['unsafe-url-scheme', 'redirect-filter']);

// The VM's report with this Mac's places in it, or as it is when the VM read the code itself.
// inCopy: whether a file is in the commit the VM ran. What only this Mac has, such as an .env file, the copy never had.
// Without the places, or without the list of the commit, nothing is joined, and the report says so.
export function joinSeen(report: string, places: Places | undefined, inCopy: ((file: string) => boolean) | undefined): string {
  const r = parsed(report);
  const probe = record(record(r.kerckhoffs).live);
  if (probe.apart !== true || !Array.isArray(r.findings)) return report;
  if (!places || !inCopy) return JSON.stringify({ ...r, kerckhoffs: { ...record(r.kerckhoffs), live: { ...probe, unjoined: places ? 'commit' : 'places' } } });
  const told = new Set(places.told);
  const answersAt = new Map(Object.entries(record(probe.answersAt)).map(([route, lines]) => [route, new Set(list(lines))]));
  const joined: unknown[] = places.at
    .filter((p) => !live(p) && list(p.where.locations).every((l) => inCopy(String(record(l).file))))
    .map((p) => ({ ...p, detection: [...p.detection], where: { ...p.where }, message: 'read on this Mac', mine: p.detection.includes('static') ? 'read' : 'set' }));
  const all = joined as Seen[];
  for (const v of r.findings) {
    // Only what was seen live is the VM's to tell. Anything else stays as it is, to be counted as a line that could not be read.
    if (!isPlace(v) || v.detection.some((d) => d !== 'live')) {
      joined.push({});
      continue;
    }
    const got = v as Seen;
    const on = routesOf(got).map(key);
    const same = on.length ? sameAs(all.filter(isPlace), got, on, answersAt) : undefined;
    if (!same || got.severity === 'info') {
      joined.push(got);
      continue;
    }
    // No report names this place, as where it is one of several under one doubt. What was seen there is told as a report
    // of its own, and elsewhere is how it is kept from proving the others.
    if (same.mine && !live(same) && linesOf(same).length && !told.has(placed(same.check, linesOf(same)[0]!))) {
      Object.assign(same, got, { where: { ...got.where, locations: list(same.where.locations).slice(0, 1) }, elsewhere: true });
      continue;
    }
    const more = live(same) && (on.every((x) => answersAt.has(x)) || BY_LINE.has(got.check));
    if (more || !same.where.endpoints || BY_LINE.has(same.check)) {
      const had = routesOf(same);
      same.where = { ...same.where, endpoints: [...had, ...routesOf(got).filter((e) => !had.some((h) => key(h) === key(e)))] };
    }
    same.message += more ? ` The same on ${on.join(', ')}.` : ` Confirmed live: ${String(got.message)}`;
    if (more) continue;
    same.detection = [...new Set([...same.detection, 'live'])];
    if ((RANK[got.severity] ?? 0) > (RANK[same.severity] ?? 0)) same.severity = got.severity;
  }
  const gaps = places.gaps.filter((g) => !String(r.reason ?? '').includes(g) && (UNREAD.exec(g)?.slice(1, 2).every(inCopy) ?? true));
  const findings = joined.map((f) => ({ ...record(f), mine: undefined }));
  if (!gaps.length) return JSON.stringify({ ...r, findings });
  // What a check could not read may be what the requests were not sent for, and it is then more than the routes left.
  const reason = r.status === 'partial' && typeof r.reason === 'string' ? `${r.reason}; ${gaps.join('; ')}` : `not everything could be read: ${gaps.join('; ')}`;
  return JSON.stringify({ ...r, status: 'partial', reason, findings, kerckhoffs: { ...record(r.kerckhoffs), left: undefined } });
}

function sameAs(all: Seen[], got: Seen, on: string[], answersAt: Map<string, Set<unknown>>): Seen | undefined {
  const read = (f: Seen) => f.mine === 'read';
  return (
    all.find((f) => f.check === got.check && routesOf(f).some((e) => on.includes(key(e)))) ??
    (BY_LINE.has(got.check) ? all.find((f) => BY_LINE.has(f.check) && read(f) && linesOf(f).some((l) => linesOf(got).includes(l))) : undefined) ??
    (got.check === 'error-detail' ? all.find((f) => f.check === got.check && read(f) && linesOf(f).some((l) => on.some((x) => answersAt.get(x)?.has(l)))) : undefined)
  );
}

// The files of the commit, asked by their path from the folder that was read.
export const inCommit = (committed: CommitFiles | undefined, rel: string) => {
  if (!committed) return undefined;
  const files = new Set(committed.files);
  return (file: string) => files.has(rel && rel !== '.' ? `${rel}/${file}` : file);
};
