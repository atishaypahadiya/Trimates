// The reason Kerckhoffs gives a row it leaves for its second call (checks/live.js); guest.sh looks for it too.
const LAST = 'so a write to it is asked last, after everything else';
export const LAST_NOT_DONE = 'its code could not be followed, and the requests kept for last were not finished in the VM';

const record = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const liveOf = (r: Record<string, unknown>) => record(record(r.kerckhoffs).live);
const isLeft = (v: unknown) => record(v).outcome === 'skipped' && String(record(v).reason ?? '').includes(LAST);
const rowKey = (v: unknown) => JSON.stringify([record(v).check, record(v).method, record(v).route]);

const parsed = (json: string | undefined): Record<string, unknown> | undefined => {
  try {
    return record(JSON.parse(json ?? ''));
  } catch {
    return undefined;
  }
};

export const leftForLast = (report: Record<string, unknown>) => list(liveOf(report).probed).some(isLeft);

const WHOLE = 'not everything could be read: ';
const gapsOf = (r: Record<string, unknown>) => (r.status === 'partial' && typeof r.reason === 'string' ? r.reason.replace(WHOLE, '').split('; ') : []);

// Kerckhoffs asks a copy twice: all it can judge, then, once nothing else is to be asked of it, the writes nothing shows
// to be harmless to the rest. Everything after this reads one report.
export function joinLast(report: string | undefined, last: string | undefined): string | undefined {
  const first = parsed(report);
  if (!first || !leftForLast(first)) return report;
  const second = parsed(last);
  const then = second?.schema === 'report/1' && (second.status === 'complete' || second.status === 'partial') && Array.isArray(second.findings) && Object.keys(liveOf(second)).length ? second : {};
  const [was, now] = [liveOf(first), liveOf(then)];
  const rows = new Map(list(now.probed).map((v) => [rowKey(v), v]));
  const answersAt = new Map(Object.entries(record(was.answersAt)).map(([at, lines]) => [at, list(lines)]));
  for (const [at, lines] of Object.entries(record(now.answersAt))) answersAt.set(at, [...new Set([...(answersAt.get(at) ?? []), ...list(lines)])]);
  const had = gapsOf(first);
  const more = gapsOf(then).filter((g) => !had.includes(g));
  const own = { ...record(first.kerckhoffs) };
  // What is left is told whole or not at all, and the first call knew nothing of these gaps.
  if (more.length) delete own.left;
  return JSON.stringify({
    ...first,
    ...(more.length ? { status: 'partial', reason: `${WHOLE}${[...had, ...more].join('; ')}` } : {}),
    findings: [...list(first.findings), ...list(then.findings)],
    kerckhoffs: {
      ...own,
      live: {
        ...was,
        requests: (Number(was.requests) || 0) + (Number(now.requests) || 0),
        notes: [...new Set([...list(was.notes), ...list(now.notes)])],
        probed: list(was.probed).flatMap((v) => (!isLeft(v) ? [v] : rows.has(rowKey(v)) ? [rows.get(rowKey(v))] : then.status === 'complete' ? [] : [{ ...record(v), reason: LAST_NOT_DONE }])),
        ...(answersAt.size ? { answersAt: Object.fromEntries(answersAt) } : {}),
      },
    },
  });
}
