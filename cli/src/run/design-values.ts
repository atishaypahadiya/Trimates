// The colours, sizes, spaces and corners that one declaration uses, each told apart by what it is for.

export type Part = { kind: string; value: string; label: string };
// whole: the declaration as it is written, which is fine wherever the app has the very same one.
export type Use = { whole: string; parts: Part[] };
const never = (label: string): Part => ({ kind: 'never', value: '', label });

const COLOURS = /^(?:color|background(?:-color)?|fill|stroke|caret-color|accent-color|text-decoration-color|(?:border|outline)(?:-(?:top|right|bottom|left|block|inline)(?:-(?:start|end))?)?(?:-(?:color|width|style))?)$/;
const SPACE = /^(?:margin|padding|inset|scroll-margin|scroll-padding)(?:-.+)?$|^(?:row-|column-|grid-)?gap$|^(?:top|right|bottom|left)$/;
const SIZE = /^(?:min-|max-)?(?:width|height|inline-size|block-size)$|^(?:flex|grid|align|justify|place|overflow|object)(?:-.+)?$|^(?:display|order|position|float|clear|box-sizing|white-space|vertical-align|text-align|text-wrap|word-break|overflow-wrap|text-overflow)$/;
const LAYOUT = /^(?:flex|grid|order)/;
const lengthKind = (prop: string) => {
  if (/radius/.test(prop)) return 'radius';
  if (prop === 'font-size') return 'font';
  if (SPACE.test(prop)) return 'space';
  if (SIZE.test(prop)) return 'size';
  if (/^(?:border|outline)/.test(prop)) return 'border';
  return COLOURS.test(prop) ? 'space' : undefined;
};
const tokenKind = (name: string) => (/radius|round|corner/.test(name) ? 'radius' : /gap|spac|pad|margin|gutter/.test(name) ? 'space' : /font|text/.test(name) ? 'font' : 'any');
const FREE = new Set(['inherit', 'initial', 'unset', 'revert', 'none', 'auto', 'transparent', 'currentcolor', '0']);
const FUNCTIONS = /^(?:var|rgba?|hsla?|calc|min|max|clamp|repeat|minmax|fit-content)$/;

export const rounded = (n: number) => String(Math.round(Math.abs(n) * 100) / 100);
function colour(text: string): string {
  const t = text.toLowerCase();
  if (t === 'white' || t === 'black') return t === 'white' ? '#ffffff' : '#000000';
  if (/^#[0-9a-f]{3,4}$/.test(t)) return `#${[...t.slice(1)].map((c) => c + c).join('')}`.replace(/^(#.{6})ff$/, '$1');
  const rgb = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)\s*(?:[,/]\s*1(?:\.0+)?\s*)?\)$/.exec(t);
  return rgb ? `#${rgb.slice(1).map((n) => Number(n).toString(16).padStart(2, '0')).join('')}` : t.replace(/\s+/g, ' ').replace(/^(#.{6})ff$/, '$1');
}
export const length = (kind: string, n: string, unit: string): Part[] => {
  if (Number(n) === 0 || (unit === '%' && Number(n) === 100) || unit === 'fr') return [];
  if (unit !== 'px' && unit !== 'rem') return [{ kind, value: `${rounded(Number(n))}${unit}`, label: `${n}${unit}` }];
  const px = rounded(Number(n) * (unit === 'rem' ? 16 : 1));
  return [{ kind, value: px, label: `${px} px` }];
};

function partsOf(prop: string, value: string): Part[] {
  if (FREE.has(value)) return [];
  const token = /^(?:--|[$@])/.test(prop);
  const kind = token ? tokenKind(prop) : lengthKind(prop);
  if (!kind || [...value.matchAll(/([a-z-]+)\(/g)].some((m) => !FUNCTIONS.test(m[1]!))) return [never(/\s/.test(value) ? prop : value)];
  const parts: Part[] = [];
  let rest = value.replace(/#[0-9a-f]{3,8}\b|(?:rgba?|hsla?)\((?![^)]*var)[^)]*\)/g, (c) => (parts.push({ kind: 'colour', value: colour(c), label: c.startsWith('#') ? colour(c) : c }), ' '));
  rest = rest.replace(/var\(\s*(--[\w-]+)|[$@][\w-]+/g, (v, name?: string) => (parts.push({ kind: 'token', value: name ?? v, label: name ? `var(${name})` : v }), ' ('));
  rest = rest.replace(/(?<![\w-])-?(\d*\.?\d+)([a-z]+|%)?/g, (_, n: string, unit?: string) => {
    if (unit) parts.push(...length(kind, n, unit));
    else if (Number(n) && !LAYOUT.test(prop)) parts.push({ kind: `${kind} number`, value: n, label: n });
    return ' ';
  });
  // A text, an operator of another language or anything else that is none of these is not read.
  if (/[^\s\w(),./+*%:!#-]/.test(rest)) parts.push(never(/\s/.test(value) ? prop : value));
  for (const [word] of rest.replace(/[a-z-]+\(/g, '(').matchAll(/[a-z][a-z-]*/g)) if (kind !== 'size' && !FREE.has(word) && !(kind === 'space' && !COLOURS.test(prop))) parts.push({ kind: 'colour', value: colour(word), label: word });
  if (/(?:calc|min|max|clamp)\(/.test(value)) parts.push(never(value));
  return parts;
}

const squeezed = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase();
export const declared = (prop: string, value: string): Use => {
  const v = squeezed(value.replace(/!important/gi, ''));
  return { whole: `${prop}:${v}`, parts: partsOf(prop, v) };
};
export type Uses = { uses: Use[]; classes: string[]; tokens: string[] };
export const lengthsIn = (query: string): Part[] => [...query.matchAll(/(\d*\.?\d+)([a-z]+)/g)].flatMap((m) => length('media', m[1]!, m[2]!));
