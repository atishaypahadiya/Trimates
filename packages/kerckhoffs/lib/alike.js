// Whether a stranger was answered as a signed-in person is. A write that adds
// something seldom answers twice in the same words (a new id, a time, a count),
// so the person asks twice: what changed between those two answers may be
// another for the stranger too, and nothing else may.

// An answer nested past this is not compared, so none can run the stack out.
const DEEPEST = 40;
const NAMES_CALLER = /^(?:(?:created|updated|added|sent|posted|owned|submitted|requested|uploaded)_?by|(?:user|owner|author|member|creator|sender|account|customer|profile)(?:_?id)?)$/i;
const kind = (v) => (v === null ? 'null' : Array.isArray(v) ? 'list' : typeof v);
const FORMS = [/^\d{4}-\d\d-\d\d[T ]\d\d:\d\d/, /^\d{4}-\d\d-\d\d$/, /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i, /^\d+$/];
const form = (s) => FORMS.findIndex((f) => f.test(s));
const DAY = 86_400_000;
// A clock moves whoever asks, and may stand still between two quick answers.
const time = (v) => (typeof v === 'string' ? [0, 1].includes(form(v)) : typeof v === 'number' && [v, v * 1000].some((ms) => Math.abs(ms - Date.now()) < DAY));
const bare = (s) => s.replace(/\d+/g, '0');

export function alike(stranger, first, second) {
  if (stranger.status !== first.status || first.status !== second.status) return false;
  const said = [stranger, first, second].map((r) => r.text.replaceAll(r.path, ''));
  if (said[0] === said[1] || said[0] === said[2]) return true;
  const read = [stranger, first, second].map((r) => r.json ?? null);
  // Words around a number that went up, and no more than that.
  if (read.some((v) => v === null || typeof v !== 'object')) return said[1] !== said[2] && bare(said[0]) === bare(said[1]) && bare(said[1]) === bare(said[2]);
  let fresh = false;
  let nameless = false;
  const moved = (s, a, b) => {
    if (typeof s === 'boolean') return true;
    // Nothing was made for a stranger who is given nothing.
    if (!s) return false;
    if (typeof s === 'string' && (form(s) !== form(a) || form(a) !== form(b) || (form(s) < 0 && a.length === b.length && s.length !== a.length))) return false;
    if (s !== a && s !== b) fresh = true;
    return true;
  };
  const same = (s, a, b, key, deep) => {
    if (deep > DEEPEST || kind(a) !== kind(b)) return false;
    if (key && NAMES_CALLER.test(key) && (s === null || s === undefined) && a !== null && a !== undefined) return nameless = true;
    if (kind(s) !== kind(a)) return false;
    if (kind(a) === 'list') {
      const n = Math.min(a.length, b.length);
      return (a.length === b.length ? s.length === n : s.length >= n) && Array.from({ length: n }, (_, i) => i).every((i) => same(s[i], a[i], b[i], null, deep + 1));
    }
    if ([s, a, b].every(time)) return form(String(s)) === form(String(a));
    if (kind(a) !== 'object') return a === b ? s === a : moved(s, a, b);
    const names = new Set([s, a, b].flatMap(Object.keys));
    return [...names].every((k) => same(...[s, a, b].map((o) => (Object.hasOwn(o, k) ? o[k] : undefined)), k, deep + 1));
  };
  // Without a caller's name it is still the same write only where something new came of it.
  return same(...read, null, 0) && (!nameless || fresh);
}
