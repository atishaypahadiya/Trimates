// What a report says, kept as named parts beside its message. A later look
// asks for a part by its name or changes that one, and the words can change
// without anything that reads them breaking.
const kept = new WeakMap();
const joined = (parts) => parts.map(([, text]) => text).join('');

// parts: [[name, text], ...], in the order they are read. An empty one is none.
export function say(f, parts) {
  const all = parts.filter(([, text]) => text);
  kept.set(f, all);
  f.message = joined(all);
  return f;
}

// A message that was written anew as a whole has no parts but itself.
export function partsOf(f) {
  const parts = kept.get(f);
  return parts && joined(parts) === f.message ? parts : [['what', f.message]];
}
export const partOf = (f, name) => partsOf(f).find(([n]) => n === name)?.[1] ?? null;
export const sameParts = (from, to) => { kept.set(to, partsOf(from)); return to; };

// text: what stands there instead, a function of what does, or null for nothing.
export const change = (f, name, text) => say(f, partsOf(f).map(([n, t]) => [n, n === name ? (typeof text === 'function' ? text(t) : text) : t]));

// The words of a doubt stand around what was found: lead before it, doubt after.
export const doubted = (f, why) => say(f, [['lead', 'Check by hand: '], ...partsOf(f), ['doubt', ` This is not counted as a problem: ${why}.`]]);
export const undoubted = (f) => { const parts = partsOf(f); const end = parts.findIndex(([n]) => n === 'doubt'); return say(f, (end < 0 ? parts : parts.slice(0, end)).filter(([n]) => n !== 'lead')); };
// What is added to what was found stands before the doubt of it.
export function put(f, text, name = 'more') {
  const parts = partsOf(f);
  const at = parts.findIndex(([n]) => n === 'doubt');
  return say(f, at < 0 ? [...parts, [name, text]] : [...parts.slice(0, at), [name, text], ...parts.slice(at)]);
}
// A message changed in one place: the parts it still begins and ends with stay, and what is new belongs to the one
// between, or is a part of its own where none is.
export function reword(f, message) {
  const parts = partsOf(f);
  let from = 0, to = parts.length, rest = message;
  while (from < to && rest.startsWith(parts[from][1])) rest = rest.slice(parts[from++][1].length);
  while (to > from && rest.endsWith(parts[to - 1][1])) rest = rest.slice(0, rest.length - parts[--to][1].length);
  return say(f, [...parts.slice(0, from), [parts[from < to ? from : -1]?.[0] ?? 'more', rest], ...parts.slice(to)]);
}
export const swap = (f, was, text) => reword(f, f.message.replace(was, text));
export const add = (f, text, name) => say(f, [...partsOf(f), [name, text]]);

// For whoever reads the report: what was found without the doubt around it,
// what is said of other places, and what was seen live. Null where the message is all of it.
export function spoken(f) {
  const parts = partsOf(f);
  const of = (name) => joined(parts.filter(([n]) => n === name));
  if (!parts.some(([n]) => /^(?:lead|doubt|others|live-lead)$/.test(n))) return null;
  const end = parts.findIndex(([n]) => /^(?:doubt|others|live-lead)$/.test(n));
  return { plain: joined((end < 0 ? parts : parts.slice(0, end)).filter(([n]) => n !== 'lead')), ...(of('others') ? { others: of('others') } : {}), ...(of('live') ? { live: of('live') } : {}) };
}
