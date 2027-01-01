// What a tool's report says of a lock. Read from the report as the tool wrote it: what is shown of one has had values hidden
// in it, and a name changed there would match nothing. why holds none of the report's words; at is the report's own, and is
// to be cleaned before it is shown.
// twins: where the same mistake surely is as well.
export type Held = { state: 'holds'; twins?: Spot[] } | { state: 'broken'; line?: number } | { state: 'unsure'; why: string; at?: Spot; twins?: Spot[] };
export type Spot = { file: string; line: number };

// Asks a report of a lock, for whoever is not to have the report itself.
export type Judge = (lock: { check: string; file: string }) => Held;

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {});
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const texts = (v: unknown): string[] => list(v).filter((x): x is string => typeof x === 'string');
const covers = (place: string, file: string) => file === place || file.startsWith(`${place.replace(/\/+$/, '')}/`);
const pathOf = (place: string) => place.replace(/:\d+$/, '');

// Why Itten could not tell, by the words of its list (packages/itten/inspector/held.js).
const DESIGN_WHY: Record<string, string> = {
  unread: 'it was not read',
  gone: 'what mended it is no longer there',
  none: 'what it is about is no longer there',
  open: 'a class, a style or an id is worked out as the app runs',
  twin: 'another place has the same mistake',
  elsewhere: 'another file has a say in it',
  unloaded: 'no file of the app names it, so it may be on no page',
  kind: 'a part of the code is written in a way Trimates does not read',
  colour: 'the colour is not known as one of the app',
};
const isLine = (v: unknown): v is number => Number.isInteger(v) && (v as number) > 0;
const spotOf = (v: unknown): Spot[] => ((o) => (typeof o.file === 'string' && isLine(o.line) ? [{ file: o.file.slice(0, 500), line: o.line }] : []))(obj(v));

function designHeld(r: Obj, lock: { check: string; file: string }): Held {
  const mine = list(obj(r.itten).held).map(obj).filter((l) => l.check === lock.check && l.file === lock.file);
  const l = obj(mine[0]);
  const [at] = spotOf(l.at);
  const twins = list(l.places).flatMap(spotOf);
  if (mine.length === 1 && l.state === 'holds') return { state: 'holds', ...(twins.length ? { twins } : {}) };
  if (mine.length === 1 && l.state === 'broken') return { state: 'broken', ...(isLine(l.line) ? { line: l.line } : {}) };
  const why = mine.length === 1 && l.state === 'unsure' && typeof l.why === 'string' && Object.hasOwn(DESIGN_WHY, l.why) ? DESIGN_WHY[l.why] : undefined;
  return { state: 'unsure', why: why ?? 'its report could not be read', ...(why && at ? { at } : {}), ...(twins.length ? { twins } : {}) };
}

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
  if (by === 'itten') return designHeld(r, lock);
  if (by !== 'kerckhoffs' && by !== 'erlang') return unsure('its report could not be read');
  const own = obj(r[by]);
  const findings = list(r.findings).map(obj);
  if (!Array.isArray(r.findings) || findings.some((f) => typeof f.check !== 'string')) return unsure('its report could not be read');
  const notJudged = 'the check did not judge all there';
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
    if (told.some((l) => !l.length) || (ext.same !== undefined && !Array.isArray(ext.same))) doubt ??= unsure('this check was reported without saying in which file');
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
