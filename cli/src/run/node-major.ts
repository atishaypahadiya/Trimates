// The Node majors the VM can run, each pinned by its digest in vmrun/guest/guest.sh, at the release pinned there.
export const NODE_PINNED = [
  ['22', [22, 24, 0]],
  ['24', [24, 24, 0]],
  ['26', [26, 15, 1]],
] as const;
export type NodeMajor = (typeof NODE_PINNED)[number][0];
// The Bun an app that runs on it gets, pinned there by its digest too, whatever version the project names.
export const BUN_PINNED = '1.5.0';
export const MONGO_PINNED = '8.0.40';
type V = readonly [number, number, number];

const cmp = (a: V, b: V) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
const PART = /^(\^|~|>=|<=|>|<|=)?v?(\d{1,4}|x|X|\*)(?:\.(\d{1,6}|x|X|\*))?(?:\.(\d{1,6}|x|X|\*))?(?:-[\w.]{1,40})?$/;

// One comparator as the test it puts on a version, or undefined for one this does not read.
function test(c: string): ((v: V) => boolean) | undefined {
  if (c === '' || c === '*' || c === 'x' || c === 'X') return () => true;
  const m = PART.exec(c);
  if (!m) return undefined;
  const op = m[1] ?? '';
  const nums = [m[2], m[3], m[4]].map((p) => (p === undefined || /^[xX*]$/.test(p) ? undefined : Number(p)));
  const [M, mi, pa] = nums;
  if (M === undefined) return op === '' || op === '=' || op === '>=' || op === '<=' ? () => true : undefined;
  const low: V = [M, mi ?? 0, pa ?? 0];
  // The first version past what a partial version names: 26 names all of 26.x.
  const past: V = mi === undefined ? [M + 1, 0, 0] : pa === undefined ? [M, mi + 1, 0] : [M, mi, pa + 1];
  switch (op) {
    case '^': {
      const top: V = M > 0 ? [M + 1, 0, 0] : mi === undefined ? [1, 0, 0] : mi > 0 ? [0, mi + 1, 0] : [0, 0, (pa ?? 0) + 1];
      return (v) => cmp(v, low) >= 0 && cmp(v, top) < 0;
    }
    case '~': {
      const top: V = mi === undefined ? [M + 1, 0, 0] : [M, mi + 1, 0];
      return (v) => cmp(v, low) >= 0 && cmp(v, top) < 0;
    }
    case '>=':
      return (v) => cmp(v, low) >= 0;
    case '>':
      return pa === undefined ? (v) => cmp(v, past) >= 0 : (v) => cmp(v, low) > 0;
    case '<':
      return (v) => cmp(v, low) < 0;
    case '<=':
      return (v) => cmp(v, past) < 0;
    default:
      return (v) => cmp(v, low) >= 0 && cmp(v, past) < 0;
  }
}

// Whether a version meets an engines range, or undefined for a range this does not read.
export function meets(v: V, range: string): boolean | undefined {
  if (range.length > 200) return undefined;
  let any = false;
  for (const set of range.split('||')) {
    const hyphen = /^\s*(\S+)\s+-\s+(\S+)\s*$/.exec(set);
    const parts = hyphen ? [`>=${hyphen[1]}`, `<=${hyphen[2]}`] : set.trim().replace(/(>=|<=|>|<|=|\^|~)\s+/g, '$1').split(/\s+/);
    const tests = parts.map(test);
    if (tests.some((t) => !t)) return undefined;
    if (tests.every((t) => t!(v))) any = true;
  }
  return any;
}

// The pinned major a project asks for: an .nvmrc or .node-version first, then engines.node; the lowest that
// meets it. undefined leaves the VM's default.
export function nodeMajor(file: string | undefined, engines: string | undefined): NodeMajor | undefined {
  const pin = file?.trim().split(/\s/)[0];
  const asked = pin && /^v?(\d{1,3})(?:\.\d{1,6}){0,2}$/.exec(pin)?.[1];
  if (asked) return NODE_PINNED.find(([, v]) => v[0] >= Number(asked))?.[0] ?? '26';
  if (!engines) return undefined;
  return NODE_PINNED.find(([, v]) => meets(v, engines))?.[0];
}
