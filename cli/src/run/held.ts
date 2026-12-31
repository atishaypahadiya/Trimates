// What a tool's report says of a lock. Read from the report as the tool wrote it: what is shown of one has had values hidden
// in it, and a name changed there would match nothing. why holds none of the report's words.
export type Held = { state: 'holds' } | { state: 'broken'; line?: number } | { state: 'unsure'; why: string };

// Asks a report of a lock, for whoever is not to have the report itself.
export type Judge = (lock: { check: string; file: string }) => Held;

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {});
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const texts = (v: unknown): string[] => list(v).filter((x): x is string => typeof x === 'string');
const covers = (place: string, file: string) => file === place || file.startsWith(`${place.replace(/\/+$/, '')}/`);
const pathOf = (place: string) => place.replace(/:\d+$/, '');

// Finding nothing is a sign only where the file was read, the check judged it, and nothing took its finding out.
export function heldIn(json: string, lock: { check: string; file: string }): Held {
  const unsure = (why: string): Held => ({ state: 'unsure', why });
  let r: Obj;
  try {
    r = obj(JSON.parse(json));
  } catch {
    return unsure('its report could not be read');
  }
  const by = String(r.specialist);
  if (by !== 'kerckhoffs' && by !== 'erlang') return unsure('its report could not be read');
  const own = obj(r[by]);
  const findings = list(r.findings).map(obj);
  if (!Array.isArray(r.findings) || findings.some((f) => typeof f.check !== 'string')) return unsure('its report could not be read');
  const notJudged = 'the tool says that it did not judge all there';
  let doubt: Held | undefined;
  for (const f of findings) {
    const ext = obj(f[by]);
    // The other places of the same fault, which the tool tells once.
    const told = [obj(f.where), ...list(ext.same).map(obj)].map((w) => list(w.locations).map(obj));
    const at = told.flat();
    const files = at.map((l) => l.file);
    const same = f.check === lock.check;
    if (ext.notJudged !== undefined) {
      const n = obj(ext.notJudged);
      const routes = list(n.routes).map((x) => obj(x).file);
      if (same || list(n.checks).includes(lock.check) || [...files, ...routes].includes(lock.file) || n.unlisted) doubt ??= unsure(notJudged);
      continue;
    }
    const word = obj(ext.word);
    // The tool lists at most 50 places of such a route.
    if (list(word.checks).includes(lock.check) && (files.includes(lock.file) || files.length >= 50)) doubt ??= unsure(`${by}.config.json calls a route in it public`);
    if (!same) continue;
    const here = at.find((l) => l.file === lock.file);
    if (here) return { state: 'broken', ...(Number.isInteger(here.line) && (here.line as number) > 0 ? { line: here.line as number } : {}) };
    if (told.some((l) => !l.length) || (ext.same !== undefined && !Array.isArray(ext.same))) doubt ??= unsure('the tool reports this check without saying in which file');
  }
  if (texts(obj(own.scope).exclude).some((p) => covers(p, lock.file))) return unsure(`${by}.config.json leaves it out`);
  if (doubt) return doubt;
  if (list(own.notJudged).map(obj).some((n) => leftOut(n, lock.file))) return unsure(notJudged);
  // A file that a check passed over is said in its notes alone, and the report is still called complete.
  const notes = [obj(own.scope), ...Object.values(obj(own.checks)).map(obj)].flatMap((c) => [...list(c.notes), ...list(c.gaps)]).map((n) => (typeof n === 'string' ? n : JSON.stringify(n)));
  const named = new RegExp(`(?<![\\w./-])${lock.file.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w/-]|\\.\\w)`);
  return notes.some((n) => named.test(n)) ? unsure('the tool has a note about it, so it may not have judged it') : { state: 'holds' };
}

// One kind of place Erlang did not judge: how many there are, and the first three in order of their names.
function leftOut(n: Obj, file: string): boolean {
  const places = texts(n.places).map(pathOf);
  if (places.some((p) => covers(p, file))) return true;
  if (!(typeof n.count === 'number') || n.count <= places.length) return !(typeof n.count === 'number');
  // Those left out of the list come after the last one in it, and some kinds can only be files of their own.
  if (n.kind === 'file-type' && !/\.(?:vue|svelte|astro)$/.test(file)) return false;
  if (n.kind === 'folder' && !/(?:^|\/)(?:dist|build|out|coverage)\//.test(file)) return false;
  const last = places.at(-1);
  return last === undefined || file >= last;
}
