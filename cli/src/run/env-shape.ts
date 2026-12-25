// The form a setting needs, where its example file shows it: in a comment about it, or in its sample value.
// The VM makes a throwaway value of that form (vmrun/guest/start.mjs); nothing here is a value.
export type Shape = 'pem' | 'pem-base64' | 'uuid' | 'number' | `base64:${number}` | `hex:${number}`;
export const SHAPE = /^(?:pem|pem-base64|uuid|number|(?:base64|hex):(?:[1-9]\d{0,2}))$/;

const NAME_LINE = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]{0,127})\s*=(.*)$/;
const COMMENTED = /^\s*#\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]{0,127})\s*=/;
const bytes = (n: string | undefined) => (n && Number(n) >= 1 && Number(n) <= 512 ? Number(n) : undefined);

function shapeOf(hint: string, value: string): Shape | undefined {
  const v = value.trim().replace(/^(['"])(.*)\1$/, '$2');
  if (v.startsWith('-----BEGIN') || /-----BEGIN|\bPEM\b|\.p8\b|\.pem\b/i.test(hint)) return /base64/i.test(hint) ? 'pem-base64' : 'pem';
  const hex = bytes(/openssl rand -hex (\d{1,3})/.exec(hint)?.[1] ?? /\b(\d{1,3})[- ]?bytes?\b[^.\n]{0,30}\bhex\b|\bhex\b[^.\n]{0,30}\b(\d{1,3})[- ]?bytes?\b/i.exec(hint)?.slice(1).find(Boolean));
  if (hex) return `hex:${hex}`;
  const hexChars = /\b(\d{2,4})[- ]?(?:hex(?:adecimal)? )?char(?:acter)?s?\b[^.\n]{0,20}\bhex|\bhex[^.\n]{0,20}\b(\d{2,4})[- ]?char/i.exec(hint)?.slice(1).find(Boolean);
  if (hexChars && Number(hexChars) % 2 === 0 && bytes(String(Number(hexChars) / 2))) return `hex:${Number(hexChars) / 2}`;
  const b64 = bytes(/openssl rand -base64 (\d{1,3})/.exec(hint)?.[1] ?? /\b(\d{1,3})[- ]?bytes?\b[^.\n]{0,30}\bbase64\b|\bbase64\b[^.\n]{0,30}\b(\d{1,3})[- ]?bytes?\b/i.exec(hint)?.slice(1).find(Boolean));
  if (b64) return `base64:${b64}`;
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v) || /\buuid\b/i.test(hint)) return 'uuid';
  if (/^[0-9a-f]{32,1024}$/i.test(v) && v.length % 2 === 0) return `hex:${v.length / 2}`;
  if (v.length <= 1024 && /^[A-Za-z0-9+/]{22,}={0,2}$/.test(v) && v.length % 4 === 0 && (/[+/=]/.test(v) || (/[A-Z]/.test(v) && /[a-z]/.test(v) && /\d/.test(v)))) return `base64:${Math.floor((v.length * 3) / 4) - (v.match(/=/g)?.length ?? 0)}`;
  if (/^-?\d{1,15}$/.test(v)) return 'number';
  return undefined;
}

// Each set name's shape, and the names the file lists only commented out: "# NAME=" says the app runs without it.
export function exampleShapes(text: string | undefined): { shapes: Map<string, Shape>; optional: Set<string> } {
  const shapes = new Map<string, Shape>();
  const optional = new Set<string>();
  const set = new Set<string>();
  // As dotenv reads them: a line past 2000 characters is no setting anyone wrote by hand.
  const lines = (text ?? '').split('\n').slice(0, 1000).filter((l) => l.length <= 2000);
  // What a comment block says of a name it names, as "# NAME — what it is", wherever the block is.
  const about = new Map<string, string>();
  for (const l of lines) {
    const m = /^\s*#\s*([A-Za-z_][A-Za-z0-9_]{0,127})\b\s*(?:[-—:]|\()\s*(.{0,300})/.exec(l);
    if (m && !COMMENTED.test(l)) about.set(m[1]!, `${about.get(m[1]!) ?? ''} ${m[2]}`);
  }
  let block: string[] = [];
  for (const l of lines) {
    if (/^\s*#/.test(l)) {
      const c = COMMENTED.exec(l);
      if (c) optional.add(c[1]!);
      else block.push(l.replace(/^\s*#\s?/, ''));
      continue;
    }
    const m = NAME_LINE.exec(l);
    if (!m) {
      if (!l.trim()) block = [];
      continue;
    }
    set.add(m[1]!);
    const [value, inline = ''] = m[2]!.split(/\s+#/, 2);
    const shape = shapeOf(`${block.slice(-3).join(' ')} ${inline} ${about.get(m[1]!) ?? ''}`, value ?? '');
    if (shape) shapes.set(m[1]!, shape);
    block = [];
  }
  for (const n of set) optional.delete(n);
  // A name only commented out still has its form told by what is said of it, for when the code needs it anyway.
  for (const n of optional) {
    const shape = about.has(n) ? shapeOf(about.get(n)!, '') : undefined;
    if (shape) shapes.set(n, shape);
  }
  return { shapes, optional };
}
