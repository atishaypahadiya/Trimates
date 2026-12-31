import type { Shape } from './env-shape.js';

// Which settings the code takes for the place of a file or a folder, read from what it does with them: a made-up word
// there stops the app at the first read. The kind of file is known only where the code or the name says it; for any
// other the setting is best left out, as a file of the wrong kind stops the app no later.
const READS = /\b(readFileSync|readFile|existsSync|createReadStream|statSync|accessSync|openSync|mkdirSync|mkdir|readdirSync|readdir|opendirSync|opendir)\(\s*([\w$.?!]{1,120})/g;
const FOLDER_READS = /^(?:mkdir|readdir|opendir)/;
const LIBRARY = /\b(?:keyFilename|keyFile)\s*:\s*([\w$.?!]{1,120})/g;
const FOLDER_NAME = /_(?:DIR|FOLDER|DIRECTORY)$/;
const GOOGLE = /SERVICE_?ACCOUNT|GOOGLE|FIREBASE|GCP|GCLOUD/i;
const CERT = /(?:^|_)(?:CERT|CERTIFICATE|CRT|CHAIN|FULLCHAIN|CA)(?:_|$)/;
const KEY = /(?:^|_)(?:KEY|PEM|P8)(?:_|$)/;
// A name shorter than this is used for too many things to be followed out of its file.
const TELLS = 12;

type Use = { file: string; ident: string; folder: boolean; library: boolean; near: string };
const lastOf = (path: string) => path.replace(/[?!]/g, '').split('.').pop()!;

// A place no code is seen to use: a folder by its name, a file whose kind is not known.
export const PLACE_NAME = /_(?:FILE|FILENAME|FILEPATH)$|(?<!(?:^|_)(?:BASE|API|URL|ROUTE|COOKIE|PUBLIC|ADMIN|WEBHOOK))_PATH$/;

export function filesNamed(texts: [file: string, text: string][], names: Iterable<string>): Map<string, Shape | 'unknown'> {
  const uses: Use[] = [];
  const aliases = new Map<string, { file: string; as: string }[]>();
  for (const [file, text] of texts) {
    for (const m of text.matchAll(READS)) uses.push({ file, ident: lastOf(m[2]!), folder: FOLDER_READS.test(m[1]!), library: false, near: text.slice(Math.max(0, m.index - 200), m.index + 400) });
    for (const m of text.matchAll(LIBRARY)) uses.push({ file, ident: lastOf(m[1]!), folder: false, library: true, near: '' });
    for (const m of text.matchAll(/\b([\w$]+)\s*(?::[^=,;\n]{0,40})?[:=]\s*(?:process\.)?env\.([A-Z_][A-Z0-9_]*)\b/g)) {
      const all = aliases.get(m[2]!) ?? [];
      if (all.length < 20) aliases.set(m[2]!, [...all, { file, as: m[1]! }]);
    }
  }
  const out = new Map<string, Shape | 'unknown'>();
  for (const name of new Set(names)) {
    const mine = uses.filter((u) => u.ident === name || (aliases.get(name) ?? []).some((a) => (u.ident === a.as && (u.file === a.file || a.as.length >= TELLS)) || (u.ident.length >= TELLS && a.as.toLowerCase().endsWith(u.ident.toLowerCase()))));
    const near = mine.map((u) => u.near).join('\n');
    if (name === 'GOOGLE_APPLICATION_CREDENTIALS' || mine.some((u) => u.library)) out.set(name, 'file:google');
    else if (mine.some((u) => u.folder) || (!mine.length && FOLDER_NAME.test(name))) out.set(name, 'folder');
    else if (!mine.length) { if (PLACE_NAME.test(name)) out.set(name, 'unknown'); }
    else if (/\bJSON\.parse\(/.test(near)) out.set(name, GOOGLE.test(name) || /\bcredential\.cert\(/.test(near) ? 'file:google' : 'unknown');
    else if (CERT.test(name)) out.set(name, 'file:cert');
    else if (KEY.test(name)) out.set(name, 'file:key');
    else out.set(name, /\bsqlite/i.test(near) ? 'file:empty' : 'unknown');
  }
  return out;
}
