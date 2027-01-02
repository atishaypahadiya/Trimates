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
export const aside = (why) => ` This is not counted as a problem: ${why}.`;
export const doubted = (f, why) => say(f, [['lead', 'Check by hand: '], ...partsOf(f), ['doubt', aside(why)]]);
export const undoubted = (f) => { const parts = partsOf(f); const end = parts.findIndex(([n]) => n === 'doubt'); return say(f, (end < 0 ? parts : parts.slice(0, end)).filter(([n]) => n !== 'lead')); };
// What is added to what was found stands before the doubt of it.
export function put(f, text, name = 'more') {
  const parts = partsOf(f);
  const at = parts.findIndex(([n]) => n === 'doubt');
  return say(f, at < 0 ? [...parts, [name, text]] : [...parts.slice(0, at), [name, text], ...parts.slice(at)]);
}
// Another reason in the place of the one that stands there.
export function redoubt(f, text) { const parts = partsOf(f); const at = parts.findIndex(([n]) => n === 'doubt'); return say(f, [...(at < 0 ? parts : parts.slice(0, at)), ['doubt', text]]); }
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

// What a sentence stands for, kept by kind with the sentence itself. A look that goes on from one asks for this,
// so its words are nobody's business but the reader's.
const meant = new Map();
export function means(kind, text, fact = {}) {
  if (!meant.has(kind)) meant.set(kind, new Map());
  meant.get(kind).set(text, fact);
  return text;
}
// For a doubt about an error's text: what would have to be so for it to be a problem.
export const because = (cause, text) => means('cause', text, { cause });
export const meaning = (kind, text) => meant.get(kind)?.get(text) ?? null;
// The longest one that a message holds: one that ends at line 12 begins like the one at line 1.
export function meaningIn(kind, message) {
  let best = null;
  for (const [text, fact] of meant.get(kind) ?? []) if (text.length > (best?.text.length ?? 0) && message.includes(text)) best = { ...fact, text };
  return best;
}

// Each one that a message holds, in the order they are read; of two that begin at one place, the longer.
export function meaningsIn(kind, message) {
  const all = [];
  for (const [text, fact] of meant.get(kind) ?? []) for (let at = message.indexOf(text); at >= 0; at = message.indexOf(text, at + text.length)) all.push({ ...fact, text, at });
  all.sort((a, b) => a.at - b.at || b.text.length - a.text.length);
  return all.filter((m, i) => !all.slice(0, i).some((q) => m.at < q.at + q.text.length));
}

// Each one that a report holds, written anew by what tell() gives back for it.
export function each(f, kind, tell) {
  let out = '', from = 0;
  for (const m of meaningsIn(kind, f.message)) { out += f.message.slice(from, m.at) + tell(m); from = m.at + m.text.length; }
  return from ? reword(f, out + f.message.slice(from)) : f;
}

// The same sentence with another name in it stands for the same.
export function alsoMeans(from, to) {
  for (const all of meant.values()) if (all.has(from) && !all.has(to)) all.set(to, all.get(from));
  return to;
}

// For whoever reads the report: what was found without the doubt around it,
// what is said of other places, and what was seen live. Null where the message is all of it.
export function spoken(f) {
  const parts = partsOf(f);
  const of = (name) => joined(parts.filter(([n]) => n === name));
  if (!parts.some(([n]) => /^(?:lead|doubt|others|live-lead)$/.test(n))) return null;
  const end = parts.findIndex(([n]) => /^(?:doubt|others|live-lead)$/.test(n));
  return { plain: joined((end < 0 ? parts : parts.slice(0, end)).filter(([n]) => n !== 'lead')), ...(of('others') ? { others: of('others') } : {}), ...(of('live') ? { live: of('live') } : {}) };
}
