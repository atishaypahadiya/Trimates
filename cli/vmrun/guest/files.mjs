// The files a plan may send. A plan names a kind; what is in the file, and what it is called, is made here.
import { crc32, deflateSync } from 'node:zlib';

export const SIZE = { least: 10_000, most: 1_000_000 };
const TYPES = { png: ['image/png', 'png'], jpeg: ['image/jpeg', 'jpg'], pdf: ['application/pdf', 'pdf'], text: ['text/plain', 'txt'], svg: ['image/svg+xml', 'svg'], html: ['text/html', 'html'], thin: ['image/png', 'png'], cut: ['image/png', 'png'], empty: ['application/octet-stream', 'bin'] };
export const ORDINARY = ['png', 'jpeg', 'pdf', 'text'];
export const PAGES = ['svg', 'html'];
// The only names with a folder in them. The rest of the name is random, so nothing that is there is written over.
const WAYS = { up: '../', upup: '../../', encoded: '..%2F', back: '..\\' };
const HOLDS = ['{mark}', '{mark2}'];

export const asFile = (f) => (typeof f === 'string' ? { kind: f } : f);
export const leaves = (f) => Object.hasOwn(WAYS, asFile(f).name ?? '');
// Which mark a file brings along, as the plan would have written it in a text.
export const holdsOf = (f) => (asFile(f).kind === 'empty' ? '' : (asFile(f).holds ?? HOLDS[0]));

export function fileFault(given) {
  const f = asFile(given);
  if (f === null || typeof f !== 'object' || Array.isArray(f)) return 'is no kind of file';
  const extra = Object.keys(f).find((k) => !['kind', 'as', 'name', 'holds', 'size'].includes(k));
  if (extra) return `holds ${JSON.stringify(extra.slice(0, 40))}, which no file has`;
  const known = (k) => typeof k === 'string' && Object.hasOwn(TYPES, k);
  if (!known(f.kind)) return `is one of ${Object.keys(TYPES).join(', ')}`;
  if (f.as !== undefined && !known(f.as)) return `goes as the type of one of ${Object.keys(TYPES).join(', ')}`;
  if (f.name !== undefined && !known(f.name) && !(typeof f.name === 'string' && leaves(f))) return `has the name of a kind, or one of ${Object.keys(WAYS).join(', ')}`;
  if (f.holds !== undefined && !HOLDS.includes(f.holds)) return `holds one of ${HOLDS.join(', ')}`;
  if (f.size !== undefined && !(ORDINARY.concat(PAGES).includes(f.kind) && Number.isInteger(f.size) && f.size >= SIZE.least && f.size <= SIZE.most)) return `has a size from ${SIZE.least} to ${SIZE.most} bytes`;
  return undefined;
}

const chunk = (type, data) => {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const [size, sum] = [Buffer.alloc(4), Buffer.alloc(4)];
  size.writeUInt32BE(data.length);
  sum.writeUInt32BE(crc32(body));
  return Buffer.concat([size, body, sum]);
};
const comment = (key, text) => chunk('tEXt', Buffer.from(`${key}\0${text}`, 'latin1'));
function png(mark, pad, width = 320, height = 240) {
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width);
  head.writeUInt32BE(height, 4);
  head.set([8, 2], 8);
  const row = Buffer.alloc(1 + width * 3, 0x66);
  row[0] = 0;
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', head), comment('Comment', mark), ...(pad ? [comment('Pad', 'x'.repeat(pad - 16))] : []), chunk('IDAT', deflateSync(Buffer.concat(Array(height).fill(row)))), chunk('IEND', Buffer.alloc(0))]);
}

const segment = (code, data) => Buffer.concat([Buffer.from([0xff, code, (data.length + 2) >> 8, (data.length + 2) & 255]), data]);
// One grey, 320 by 240: with these two tables of one code each, a block without any change is two zero bits.
function jpeg(mark, pad) {
  const one = (id) => Buffer.from([id, 1, ...Array(15).fill(0), 0]);
  return Buffer.concat([
    Buffer.from([0xff, 0xd8]), segment(0xe0, Buffer.from('4a46494600010100000100010000', 'hex')), segment(0xfe, Buffer.from(mark, 'latin1')),
    segment(0xdb, Buffer.from([0, ...Array(64).fill(1)])), segment(0xc0, Buffer.from([8, 0, 240, 1, 64, 3, 1, 0x11, 0, 2, 0x11, 0, 3, 0x11, 0])),
    segment(0xc4, Buffer.concat([one(0x00), one(0x10)])), segment(0xda, Buffer.from([3, 1, 0, 2, 0, 3, 0, 0, 63, 0])),
    Buffer.alloc((40 * 30 * 3 * 2) / 8), Buffer.from([0xff, 0xd9]), Buffer.alloc(pad),
  ]);
}

function pdf(mark, pad) {
  const page = 'BT /F1 18 Tf 20 100 Td (Trimates) Tj ET';
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>', `<< /Length ${page.length} >>\nstream\n${page}\nendstream`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>', `<< /Title (${mark}) >>`];
  let text = '%PDF-1.4\n';
  const at = objects.map((o, i) => { const here = text.length; text += `${i + 1} 0 obj\n${o}\nendobj\n`; return here; });
  if (pad) text += `%${'x'.repeat(pad - 2)}\n`;
  const ten = (n) => String(n).padStart(10, '0');
  return Buffer.from(`${text}xref\n0 7\n0000000000 65535 f \n${at.map((n) => `${ten(n)} 00000 n \n`).join('')}trailer\n<< /Size 7 /Root 1 0 R /Info 6 0 R >>\nstartxref\n${ten(text.length)}\n%%EOF\n`, 'latin1');
}

// It changes the title of the page it stands in, and nothing else.
export const scriptOf = (mark) => `<script>document.title="${mark}"</script>`;
const words = (text) => (mark, pad) => Buffer.from(text(mark) + ' '.repeat(pad));
const MAKE = {
  png, jpeg, pdf,
  text: words((mark) => `${mark}\n`),
  svg: words((mark) => `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="240"><rect width="320" height="240" fill="#666"/>${scriptOf(mark)}</svg>\n`),
  // Written so that it is a page as XML too.
  html: words((mark) => `<!DOCTYPE html>\n<html xmlns="http://www.w3.org/1999/xhtml"><head><title>Trimates</title></head><body>${scriptOf(mark)}</body></html>\n`),
  thin: (mark) => png(mark, 0, 320, 20_000),
  cut: (mark) => { const whole = png(mark, 0); return whole.subarray(0, whole.length - 40); },
  empty: () => Buffer.alloc(0),
};

export function makeFile(given, value) {
  const f = asFile(given);
  const make = (pad) => MAKE[f.kind](String(value(holdsOf(f).slice(1, -1)) ?? ''), pad);
  const least = make(0);
  return { bytes: f.size ? make(f.size - least.length) : least, type: TYPES[f.as ?? f.kind][0], name: `${WAYS[f.name] ?? ''}${value('filename')}.${TYPES[leaves(f) ? f.kind : (f.name ?? f.kind)][1]}` };
}

// As browsers write a name into the line it stands in.
const quoted = (text) => text.replace(/"/g, '%22').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
export function multipart(form, files, boundary) {
  // The texts first: some apps read no field that comes after the file.
  const parts = [
    ...(Array.isArray(form) ? form : Object.entries(form)).map(([k, v]) => [`name="${quoted(k)}"\r\n`, Buffer.from(String(v))]),
    ...Object.entries(files).map(([k, f]) => [`name="${quoted(k)}"; filename="${quoted(f.name)}"\r\nContent-Type: ${f.type}\r\n`, f.bytes]),
  ];
  return Buffer.concat([...parts.flatMap(([head, body]) => [Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; ${head}\r\n`), body, Buffer.from('\r\n')]), Buffer.from(`--${boundary}--\r\n`)]);
}

// Whether a browser that opens this answer runs the scripts in it as the app's own: yes, no, or undefined where only a
// browser could tell. A policy that takes scripts from the app itself is no "no": a script can be uploaded too.
export function runsAsPage(headers) {
  if (/^\s*attachment/i.test(headers['content-disposition'] ?? '')) return false;
  const type = String(headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
  if (/^(?:image\/(?:png|jpeg|gif|webp|avif)|text\/plain|application\/(?:octet-stream|json|pdf))$/.test(type)) return false;
  if (!/^(?:text\/html|application\/xhtml\+xml|image\/svg\+xml|text\/xml|application\/xml)$/.test(type)) return undefined;
  let sure = true;
  for (const policy of String(headers['content-security-policy'] ?? '').split(',')) {
    // The first of a name counts, as in a browser.
    const says = new Map(policy.split(';').map((d) => d.trim().toLowerCase().split(/\s+/)).reverse().map(([k, ...v]) => [k, v]));
    const box = says.get('sandbox');
    if (box && !box.includes('allow-scripts')) return false;
    // They run, cut off from the app.
    if (box && !box.includes('allow-same-origin')) sure = false;
    const from = says.get('script-src-elem') ?? says.get('script-src') ?? says.get('default-src');
    if (from && (!from.length || (from.length === 1 && from[0] === "'none'"))) return false;
    if (from && (!from.includes("'unsafe-inline'") || from.some((x) => /^'(?:nonce-|sha\d+-|strict-dynamic)/.test(x)))) sure = false;
  }
  return sure ? true : undefined;
}
