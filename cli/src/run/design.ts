import { countOf, type Finding, type InspectorResult, type PagesRead, type ReadyEdit, type ToldEdit } from '../inspectors/types.js';
import { placeNow, readBeside } from './ready.js';

// Why the edits a run tells are in nobody's code. fixing: the run puts ready ones in, and says of each what became of it.
export function notPutIn(findings: { design?: { edits?: unknown; offered?: unknown }; fix?: unknown }[], fixing: boolean): string | undefined {
  const ready = !fixing && findings.some((f) => f.design?.edits && !f.fix);
  const offered = findings.some((f) => f.design?.offered);
  return [ready && '/run fix tries each ready design fix in a VM, and keeps it only if it helps and makes nothing worse on the pages it opens.', offered && 'A fix that is your choice goes in only on your word.'].filter(Boolean).join(' ') || undefined;
}

// Edits on the same lines are one change to a reader. undefined when what stands there is not known.
export function toldEdits(edits: ReadyEdit[]): ToldEdit[] | undefined {
  const places = new Map<string, { file: string; line: number; lines: string; spans: { at: number; length: number; replace: string }[] }>();
  for (const e of edits) {
    if (!('file' in e) || e.was?.lines === undefined) return undefined;
    const key = JSON.stringify([e.file, e.line, e.was.lines]);
    const place = places.get(key) ?? { file: e.file, line: e.line, lines: e.was.lines, spans: [] };
    place.spans.push({ at: e.column - 1, length: e.length, replace: e.replace });
    places.set(key, place);
  }
  return [...places.values()].map(({ file, line, lines, spans }) => ({
    file,
    line,
    from: lines,
    to: spans.sort((a, b) => b.at - a.at).reduce((t, s) => t.slice(0, s.at) + s.replace + t.slice(s.at + s.length), lines),
  }));
}

// What is wrong to a person who uses the page, whatever sizes the rest of the app has. The rest of the closer look is a
// matter of craft, which a whole app is not told for its first page alone.
const ACTED_ON = new Set(['page-load', 'overflow', 'clipping', 'overlap', 'text-resize', 'target-size', 'contrast', 'font-fallback', 'image-broken', 'image-aspect', 'focus-visible', 'placeholder-text', 'broken-word', 'flash']);
const FAINT = new Set(['faint-text', 'faint-colour']);

// The list of the whole app, and after it what only the closer look at its first page finds.
export function bothLooks(app: InspectorResult, close: InspectorResult): InspectorResult {
  if (app.ended) return app;
  const first = app.pages?.read[0];
  if (app.status === 'error') {
    if (close.status === 'error') return app;
    return { ...close, findings: close.findings.map((f) => ({ ...f, closer: true as const })), partial: [`only the first page was read: ${app.error ?? 'the others could not be'}`, close.partial].filter(Boolean).join('; ') };
  }
  const pages = app.pages!;
  if (close.status === 'error') return { ...app, partial: [app.partial, `the closer look at ${first ?? 'the first page'} did not end: ${close.error ?? 'it was cut short'}`].filter(Boolean).join('; ') };
  const faint = new Set(app.findings.filter((f) => FAINT.has(f.rule) && first !== undefined && f.design?.pages.includes(first)).flatMap((f) => f.on ?? []));
  const told = (f: Finding) => f.rule === 'contrast' && !f.dark && Boolean(f.on?.length) && f.on!.every((sel) => faint.has(sel));
  // A note is no fault, as a tap target of 40 px is none: it waits with the smaller ones.
  const acted = (f: Finding) => ACTED_ON.has(f.rule) && f.severity !== 'info';
  const kept = close.findings.filter((f) => acted(f) && !told(f)).map((f) => ({ ...f, closer: true as const }));
  const smaller = close.findings.filter((f) => !acted(f)).length;
  const findings = [...app.findings, ...kept];
  const partial = [app.partial, close.partial && `the closer look at ${first ?? 'the first page'}: ${close.partial}`].filter(Boolean).join('; ');
  return { ...app, status: app.status === 'findings' || close.status === 'findings' ? 'findings' : 'pass', counts: countOf(findings), findings, ms: app.ms + close.ms, raw: [...app.raw, ...close.raw], ...(partial ? { partial } : {}), pages: { ...pages, ...(smaller ? { smaller } : {}) } };
}

// Each finding with what its edits stand on, and without one that does not fit: read reads the code the check read, and
// here the same file in the person's folder, which is what their app runs. An edit beside a secret is left out as well.
export function editsThatFit(result: InspectorResult, read: (file: string) => string | undefined, here: (file: string) => string | undefined, safe: (text: string) => boolean): InspectorResult {
  const fits = (edits: ReadyEdit[] | undefined) =>
    edits?.every((e) => {
      if (!('file' in e) || e.was?.lines === undefined || !safe(e.was.lines)) return false;
      const now = here(e.file);
      return now !== undefined && placeNow(now, e) !== undefined;
    });
  let dropped = 0;
  const findings = readBeside(result.findings, { read }, '').map((f, i): Finding => {
    const given = result.findings[i]!;
    const { ready, offer, ...rest } = f;
    const [keep, offered] = [fits(ready), fits(offer?.edits)];
    if ((given.ready && !keep) || (given.offer && !offered)) dropped++;
    const [edits, choices] = [ready && keep && toldEdits(ready), offer && offered && toldEdits(offer.edits)];
    return { ...rest, ...(edits ? { ready: ready! } : {}), ...(choices ? { offer: offer! } : {}), ...(rest.design ? { design: { ...rest.design, ...(edits ? { edits } : {}), ...(choices ? { choice: offer!.changes, offered: choices } : {}) } } : {}) };
  });
  return { ...result, findings, ...(dropped && result.pages ? { pages: { ...result.pages, dropped } satisfies PagesRead } : {}) };
}
