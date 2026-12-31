// The form a setting needs, where its example file shows it: in a comment about it, or in its sample value.
// The VM makes a throwaway value of that form (vmrun/guest/start.mjs); nothing here is a value.
// text:32:fk_ is 32 characters that start with fk_; rsa-private and rsa-public are the two halves of one pair, and
// so are vapid-private and vapid-public, in the raw form web push takes. file: and folder are places in the VM: a file
// it makes there of the kind the code reads, and an empty folder.
export type Shape = 'pem' | 'pem-base64' | 'uuid' | 'url' | 'email' | 'number' | `number:${number}` | `base64:${number}` | `hex:${number}` | `text:${number}` | `text:${number}:${string}` | `${'rsa' | 'ec'}-${'private' | 'public'}${'' | '-base64'}` | `vapid-${'private' | 'public'}` | `file:${'google' | 'key' | 'cert' | 'empty'}` | 'folder';
// The guest holds the same pattern (guest.sh), and the two are tested together.
export const SHAPE = /^(?:pem|pem-base64|uuid|url|email|number(?::[1-9]\d{0,8})?|(?:base64|hex):[1-9]\d{0,2}|text:[1-9]\d{0,2}(?::[A-Za-z][A-Za-z0-9_.-]{0,11})?|(?:rsa|ec)-(?:private|public)(?:-base64)?|vapid-(?:private|public)|file:(?:google|key|cert|empty)|folder)$/;

// Long enough for any check that names no length, unless it says how long is too long.
const LENGTH = 32;
export function textShape(o: { min?: number; max?: number; length?: number; prefix?: string }): string {
  const n = o.length ?? Math.max(o.min ?? 1, Math.min(LENGTH, o.max ?? LENGTH));
  return `text:${n}${o.prefix ? `:${o.prefix}` : ''}`;
}
// How a sample value says its real one starts: fk_..., whsec_xxxx, sk-<your key>.
const SAMPLE_START = /^([A-Za-z][A-Za-z0-9]{0,9}(?:_[a-z]{1,6})?[_-])(?:\.{2,}|\u2026|x{3,}$|X{3,}$|\*{3,}|<)/;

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
  // bytes() bounds it as the VM does, which makes no value over 512 bytes.
  const sized = bytes(String(Math.floor((v.length * 3) / 4) - (v.match(/=/g)?.length ?? 0)));
  if (sized && /^[A-Za-z0-9+/]{22,}={0,2}$/.test(v) && v.length % 4 === 0 && (/[+/=]/.test(v) || (/[A-Z]/.test(v) && /[a-z]/.test(v) && /\d/.test(v)))) return `base64:${sized}`;
  if (/^-?\d{1,15}$/.test(v)) return 'number';
  const starts = SAMPLE_START.exec(v)?.[1];
  if (starts && starts.length <= 12) return textShape({ prefix: starts }) as Shape;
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
  // A comment above several settings that say nothing of their own says which it means nowhere, so its form
  // goes to none of them; the app's own log names the one that needs it. One with a value or a comment of its
  // own is told apart.
  const group = (i: number) => {
    let n = 0;
    for (let j = i; j < lines.length && lines[j]!.trim() && !/^\s*#/.test(lines[j]!); j++) {
      const m = NAME_LINE.exec(lines[j]!);
      const bare = m && !/\s#/.test(m[2]!) && /^\s*(?:""|'')?\s*$/.test(m[2]!);
      if (bare && !about.has(m[1]!)) n++;
    }
    return n;
  };
  let shared = false;
  for (const [i, l] of lines.entries()) {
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
    if (block.length) shared = group(i) > 1;
    const [value, inline = ''] = m[2]!.split(/\s+#/, 2);
    const shape = shapeOf(`${shared ? '' : block.slice(-3).join(' ')} ${inline} ${about.get(m[1]!) ?? ''}`, value ?? '');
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

// A plain value the code allows, safe to hand to the app as a setting.
const PLAIN_VALUE = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,63}$/;
const first = (re: RegExp, text: string) => re.exec(text)?.[1];
const esc = (s: string) => s.replace(/[$]/g, '\\$');

// One value of a fixed list the code allows a setting, as a schema near its name says it: the default it names,
// or else the first allowed value. zod z.enum([...]), joi .valid(...), envalid choices: [...], JSON schema
// enum: [...], TypeBox Type.Literal / Type.Enum(OBJ) with OBJ a const object or enum in the same file.
export function choiceIn(name: string, text: string): string | undefined {
  if (text.length > 512 * 1024) return undefined;
  const at = new RegExp(`(?:^|[\\s{,(])["'\`]?${name}["'\`]?[ \\t]{0,20}[:=]`, 'm').exec(text);
  if (!at) return undefined;
  const near = text.slice(at.index, at.index + 400).split(/\n[ \t]{0,40}["'`]?[A-Z][A-Z0-9_]{2,}["'`]?[ \t]{0,20}:/)[0]!;
  // The list first; a default counts only as one of its members, so a lone default, a secret's above all, is
  // never taken.
  const QUOTED = `["'\`]([^"'\`]{1,64})["'\`]`;
  const listed = (lead: string) => {
    const m = new RegExp(`${lead}([^\\])]{0,600})`).exec(near)?.[1];
    return m ? [...m.matchAll(new RegExp(QUOTED, 'g'))].map((x) => x[1]!) : undefined;
  };
  const literals = [...near.matchAll(new RegExp(`Type\\.Literal\\(\\s{0,20}${QUOTED}`, 'g'))].map((x) => x[1]!);
  const list = listed('z\\.enum\\(\\s{0,20}\\[') ?? listed('\\.valid\\(') ?? listed('choices\\s{0,20}:\\s{0,20}\\[') ?? listed('\\benum\\s{0,20}:\\s{0,20}\\[') ?? (literals.length ? literals : undefined);
  const fallback = first(new RegExp(`default\\s{0,20}:\\s{0,20}${QUOTED}`), near);
  if (list?.length) {
    const value = fallback !== undefined && list.includes(fallback) ? fallback : list[0]!;
    return PLAIN_VALUE.test(value) ? value : undefined;
  }
  const obj = first(/(?:Type\.Enum|z\.nativeEnum)\(\s{0,20}([A-Za-z_$][\w$]{0,63})/, near);
  if (!obj) return undefined;
  const body = new RegExp(`(?:const|enum)[ \\t]{1,20}${esc(obj)}[ \\t]{0,20}(?::[^={\\n]{0,80})?(?:=[ \\t]{0,20})?\\{([^}]{0,2000})\\}`).exec(text)?.[1];
  if (!body) return undefined;
  const member = first(new RegExp(`default\\s{0,20}:\\s{0,20}${esc(obj)}\\.([A-Za-z_$][\\w$]{0,63})`), near);
  const valueOf = (key: string) => first(new RegExp(`(?:^|[\\s,{])${esc(key)}\\s{0,20}[:=]\\s{0,20}${QUOTED}`), body);
  const value = (member && valueOf(member)) ?? first(new RegExp(`[:=]\\s{0,20}${QUOTED}`), body);
  return value && PLAIN_VALUE.test(value) ? value : undefined;
}

// A setting that may hold a secret, by its name.
export const SECRET = /KEY|SECRET|TOKEN|PASSWORD|PASS|PRIVATE|CREDENTIAL|AUTH|SESSION|SALT|DSN/i;
