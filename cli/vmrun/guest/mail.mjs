// The app's mail, caught in the VM, for people whose sign-up ends with a code or a link from an e-mail:
//   node mail.mjs <certificate> <its key> <socket>
// It takes what the app sends over SMTP and passes nothing on. Whoever sends a plan's requests asks it over a socket of
// its own for the mails to one address. What a mail holds comes from the app: a code only ever becomes a value in a
// request to the copy, and of a link only the path and query are used, checked as any path of a plan is.
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, readFileSync } from 'node:fs';
import { connect, createServer } from 'node:net';
import { TLSSocket, createSecureContext } from 'node:tls';
import { pathToFileURL } from 'node:url';

const USER = 'postbox';
const FOLDER = '/run/trimates-mail';
const [CERT, KEY] = ['/etc/trimates-mail/mail.crt', '/etc/trimates-mail/mail.key'];
export const SOCKET = `${FOLDER}/box`;
// An app that turns to TLS checks who answers, as it should; this has it know the catcher's certificate and changes no check.
export const MAIL_ENV = { NODE_EXTRA_CA_CERTS: CERT };
// Those a mail server is found at when the code writes the port itself; the setting is given 587.
const PORTS = [587, 465, 25, 1025, 2525];
export const LIMITS = { message: 2 * 1024 * 1024, held: 32 * 1024 * 1024, mails: 200, to: 50, line: 4096, clients: 50, idleMs: 120_000, waitMs: 10_000 };

export function postbox(limits = LIMITS) {
  const mails = [];
  let last = 0;
  let size = 0;
  return {
    put(to, raw) {
      mails.push({ n: ++last, to, raw });
      size += raw.length;
      while (mails.length > limits.mails || size > limits.held) size -= mails.shift().raw.length;
    },
    since: (to, after) => ({ last, mails: mails.filter((m) => m.n > after && m.to.includes(to.toLowerCase())).slice(-10).map((m) => ({ n: m.n, raw: m.raw.toString('base64') })) }),
  };
}

const ADDRESS = /^(?:MAIL FROM|RCPT TO):\s*<([^<>\s]{0,320})>/i;
// One client's talk. secure: it speaks TLS already.
function talk(socket, box, { limits, context }, secure) {
  let rest = Buffer.alloc(0);
  let [from, to, data, size, asks] = [undefined, [], undefined, 0, 0];
  const say = (line) => socket.writable && socket.write(`${line}\r\n`);
  const clear = () => ([from, to, data, size] = [undefined, [], undefined, 0]);
  const command = (line) => {
    // What it signs in with is taken whatever it is, and neither read nor kept.
    if (asks) return say(--asks ? '334 UGFzc3dvcmQ6' : '235 2.7.0 Accepted');
    const verb = line.slice(0, 8).split(/[ :]/)[0].toUpperCase();
    if (verb === 'EHLO') {
      clear();
      // STARTTLS is not offered and yet taken: a client that turns to TLS where it can would check the certificate, and
      // one that must turn asks anyway.
      return say(`250-trimates\r\n250-SIZE ${limits.message}\r\n250-8BITMIME\r\n250-SMTPUTF8\r\n250 AUTH PLAIN LOGIN`);
    }
    if (verb === 'HELO') return clear(), say('250 trimates');
    if (verb === 'STARTTLS' && context && !secure) {
      socket.removeAllListeners('data');
      socket.pause();
      return socket.write('220 2.0.0 Ready\r\n', () => overTls(socket, box, { limits, context }));
    }
    if (verb === 'AUTH') {
      const [, how = '', first] = line.split(/\s+/);
      asks = /^LOGIN$/i.test(how) ? (first ? 1 : 2) : first ? 0 : 1;
      return say(!asks ? '235 2.7.0 Accepted' : /^LOGIN$/i.test(how) ? (asks === 2 ? '334 VXNlcm5hbWU6' : '334 UGFzc3dvcmQ6') : '334 ');
    }
    if (verb === 'MAIL') {
      const m = ADDRESS.exec(line);
      if (!m) return say('501 5.5.4 No address');
      if (Number(/\bSIZE=(\d{1,12})/i.exec(line)?.[1] ?? 0) > limits.message) return say('552 5.3.4 Too large');
      clear();
      from = m[1];
      return say('250 2.1.0 Ok');
    }
    if (verb === 'RCPT') {
      const m = ADDRESS.exec(line);
      if (from === undefined) return say('503 5.5.1 MAIL first');
      if (!m?.[1]) return say('501 5.5.4 No address');
      if (to.length >= limits.to) return say('452 4.5.3 Too many');
      to.push(m[1].toLowerCase());
      return say('250 2.1.5 Ok');
    }
    if (verb === 'DATA') return to.length ? ((data = []), say('354 Go on')) : say('503 5.5.1 RCPT first');
    if (verb === 'RSET') return clear(), say('250 2.0.0 Ok');
    if (verb === 'NOOP') return say('250 2.0.0 Ok');
    if (verb === 'QUIT') return socket.end('221 2.0.0 Bye\r\n');
    return say('502 5.5.2 Not known');
  };
  const written = (line) => {
    if (line.length === 1 && line[0] === 0x2e) {
      const large = size > limits.message;
      if (!large) box.put(to, Buffer.concat(data));
      clear();
      return say(large ? '552 5.3.4 Too large' : '250 2.0.0 Taken');
    }
    const own = line[0] === 0x2e ? line.subarray(1) : line;
    size += own.length + 2;
    if (size <= limits.message) data.push(own, Buffer.from('\r\n'));
  };
  socket.on('data', (d) => {
    rest = rest.length ? Buffer.concat([rest, d]) : d;
    for (let end; (end = rest.indexOf('\n')) >= 0; ) {
      const line = rest.subarray(0, end > 0 && rest[end - 1] === 0x0d ? end - 1 : end);
      rest = rest.subarray(end + 1);
      if (data) written(line);
      else command(line.toString('utf8'));
      if (!socket.listenerCount('data')) return;
    }
    if (rest.length > (data ? limits.message : limits.line)) socket.destroy();
  });
  if (!secure || secure === 'first') say('220 trimates ESMTP');
}
function overTls(socket, box, how, first) {
  const inside = new TLSSocket(socket, { isServer: true, secureContext: how.context });
  inside.on('error', () => socket.destroy());
  talk(inside, box, how, first ? 'first' : true);
}

// Plain or TLS on any port: a client of TLS speaks first, and one of plain SMTP waits to be greeted.
export function catcher(box, { limits = LIMITS, context, waitMs = 1000 } = {}) {
  const how = { limits, context };
  const server = createServer((socket) => {
    socket.on('error', () => socket.destroy());
    socket.setTimeout(limits.idleMs, () => socket.destroy());
    const begin = (d) => {
      clearTimeout(timer);
      socket.off('data', begin);
      if (d) {
        socket.pause();
        socket.unshift(d);
      }
      if (d?.[0] === 0x16 && context) overTls(socket, box, how, true);
      else talk(socket, box, how);
    };
    const timer = setTimeout(begin, waitMs);
    socket.on('close', () => clearTimeout(timer));
    socket.on('data', begin);
  });
  server.maxConnections = limits.clients;
  return server;
}

// One question a connection, an address and the number of the last mail known, on one line of JSON.
export const boxServer = (box) => createServer((c) => {
  let asked = '';
  c.on('error', () => c.destroy());
  c.on('data', (d) => {
    asked += d;
    if (asked.length > 2000) return c.destroy();
    if (!asked.endsWith('\n')) return undefined;
    try {
      const { to, after } = JSON.parse(asked);
      return c.end(JSON.stringify(box.since(String(to), Number(after) || 0)));
    } catch {
      return c.destroy();
    }
  });
});
const ask = (path, to, after) => new Promise((done) => {
  const got = [];
  const c = connect(path);
  c.setTimeout(5000, () => c.destroy());
  c.on('connect', () => c.write(`${JSON.stringify({ to, after })}\n`));
  c.on('data', (d) => got.push(d));
  c.on('error', () => done(undefined));
  c.on('close', () => { try { done(JSON.parse(Buffer.concat(got).toString('utf8'))); } catch { done(undefined); } });
});

const decoded = (bytes, charset) => { try { return new TextDecoder(charset || 'utf-8').decode(bytes); } catch { return bytes.toString('latin1'); } };
const quoted = (text) => Buffer.from(text.replace(/[ \t]+$/gm, '').replace(/=\r?\n/g, '').replace(/=([0-9A-Fa-f]{2})/g, (_, h) => String.fromCharCode(Number.parseInt(h, 16))), 'latin1');
const inHeader = (v) => v.replace(/(=\?[^?]+\?[bq]\?[^?]*\?=)\s+(?==\?)/gi, '$1').replace(/=\?([^?*]+)[^?]*\?([bq])\?([^?]*)\?=/gi, (_, set, how, text) => decoded(/b/i.test(how) ? Buffer.from(text, 'base64') : quoted(text.replace(/_/g, ' ')), set));

// The readable parts of a mail, each decoded, attachments left out.
function partsOf(raw, depth = 0) {
  const cut = /\r?\n\r?\n/.exec(raw);
  const head = (cut ? raw.slice(0, cut.index) : raw).replace(/\r?\n[ \t]+/g, ' ');
  const body = cut ? raw.slice(cut.index + cut[0].length) : '';
  const of = (name) => new RegExp(`^${name}:[ \\t]*(.*)$`, 'im').exec(head)?.[1].trim() ?? '';
  const type = of('content-type') || 'text/plain';
  const param = (name) => { const m = new RegExp(`;\\s*${name}\\s*=\\s*(?:"([^"]*)"|([^\\s;]+))`, 'i').exec(type); return m?.[1] ?? m?.[2]; };
  const subject = depth ? '' : inHeader(of('subject'));
  if (/^attachment\b/i.test(of('content-disposition'))) return { subject, parts: [] };
  if (/^multipart\//i.test(type)) {
    const mark = param('boundary');
    if (!mark || depth >= 5) return { subject, parts: [] };
    const inside = `\n${body}`.split(`\n--${mark}`).slice(1, 21).filter((p) => !p.startsWith('--'));
    return { subject, parts: inside.flatMap((p) => partsOf(p.replace(/^[ \t]*\r?\n/, ''), depth + 1).parts) };
  }
  const kind = /^text\/(plain|html)\b/i.exec(type)?.[1].toLowerCase();
  if (!kind) return { subject, parts: [] };
  const how = of('content-transfer-encoding').toLowerCase();
  return { subject, parts: [{ kind, text: decoded(how === 'base64' ? Buffer.from(body, 'base64') : how === 'quoted-printable' ? quoted(body) : Buffer.from(body, 'latin1'), param('charset')) }] };
}

const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const point = (n) => (n > 0 && n < 0x110000 ? String.fromCodePoint(n) : '');
export const entities = (s) => s.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|(amp|lt|gt|quot|apos|nbsp));/gi, (_, d, h, n) => (n ? NAMED[n.toLowerCase()] : point(d ? Number(d) : Number.parseInt(h, 16))));
const shown = (html) => entities(html.replace(/<!--[\s\S]*?-->/g, '').replace(/<(style|script|head|title)\b[\s\S]*?<\/\1\s*>/gi, '').replace(/\s+/g, ' ').replace(/<br\b[^>]*>|<\/?(?:p|div|tr|table|h\d|li|ul|ol|section|blockquote|pre|center|hr)\b[^>]*>/gi, '\n').replace(/<\/t[dh]\s*>/gi, ' ').replace(/<[^>]*>/g, ''));
export function readMail(raw) {
  const { subject, parts } = partsOf(raw.toString('latin1'));
  const of = (kind) => parts.filter((p) => p.kind === kind && p.text.trim()).map((p) => p.text).join('\n');
  const [text, html] = [of('plain'), of('html')];
  const written = (t) => [...t.matchAll(/\bhttps?:\/\/[^\s<>"'`]+/gi)].map((m) => m[0].replace(/[).,;:!?\]]+$/, ''));
  const links = written(text);
  return { subject, text: text || shown(html), links: links.length ? links : [...[...html.matchAll(/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)].map((m) => entities(m[1] ?? m[2]).trim()).filter((h) => /^https?:\/\//i.test(h))] };
}

const CODE_WORD = /(?<!\p{L})(?:codes?|c[oó]digo|otp|pin|passcode|kode|codice|koodi|kod)(?!\p{L})|код|验证码|驗證碼|コード|코드/iu;
// Codes of another kind: a line that speaks of one says nothing of ours.
const OTHER_CODE = /(?:zip|post(?:al|cal)?|promo(?:tion(?:al)?)?|discount|coupon|referral|invit\w*|voucher|gift|country|area|error|status|source|qr|bar|colou?r|product|dress|tracking)[ -]?(?:codes?|kode|kod)(?!\p{L})|c[oó]digo (?:postal|promocional|de (?:descuento|desconto|barras))/iu;
const NUMBER = /(?<![\p{L}\d_.,:/\\@#%&=+$€£₹¥-])(?:\d{4,8}|\d{3} \d{3})(?![\p{L}\d_@%/\\=-]|[.,:]\d)/gu;
// Letters and digits both, in one case: a word that is no code has none of the one or the other.
const MIXED = /(?<![\p{L}\d_.,:/\\@#%&=+$-])(?=[A-Za-z]*\d)(?=\d*[A-Za-z])(?:[A-Z\d]{5,10}|[a-z\d]{5,10})(?![\p{L}\d_@%/\\=-]|[.,:][\p{L}\d])/gu;
const BEFORE = /(?:\d[ )]|[$€£₹¥]|\b(?:USD|EUR|GBP|INR|BRL|Rs\.?|R\$|no\.?|nr\.?|number|order|invoice|ticket|case|account|ref(?:erence)?|room|suite|zip|tel\.?|phone|call|since|id)):?\s*$/i;
const AFTER = /^\s?(?:[€%\d]|(?:USD|EUR|GBP|INR|px|ms|sec|seconds?|min|minutes?|hours?|days?|items?|points?|credits?|people|users|km|kg|mb|gb)\b)/i;
const SPAN = /^\d+(?:min|h(?:ou)?rs?|days?|sec)/i;
const isDate = (v) => /^(?:19|20)\d\d$/.test(v) || /^(?:19|20)\d\d(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])$/.test(v);

// A code is told by its place: on a line that speaks of a code, or alone on one in a mail that speaks of a code, and the
// only one there. Two that could be it are none.
export function codeIn({ subject, text }) {
  const lines = [subject, ...text.split(/\r?\n/)].map((l) => l.replace(/\bhttps?:\/\/\S+/gi, ' ').replace(/[\s\u200b-\u200d\ufeff]+/g, ' ').trim()).filter(Boolean).map((l) => (/^\d(?: \d){3,7}$/.test(l) ? l.replaceAll(' ', '') : l));
  const says = (l) => l !== undefined && CODE_WORD.test(l) && !OTHER_CODE.test(l);
  if (!lines.some(says)) return { why: 'it speaks of no code' };
  const found = new Set();
  lines.forEach((l, i) => {
    const alone = l.replace(/^[*_"'“[(]+|[*_"'”\]).]+$/g, '');
    for (const [re, mixed] of [[NUMBER, false], [MIXED, true]]) for (const m of l.matchAll(re)) {
      const v = m[0].replace(' ', '');
      if ((mixed ? SPAN.test(v) : isDate(v)) || BEFORE.test(l.slice(0, m.index)) || AFTER.test(l.slice(m.index + m[0].length))) continue;
      if (says(l) || (alone === m[0] && (!mixed || says(lines[i - 1])))) found.add(v);
    }
  });
  return found.size === 1 ? { value: [...found][0] } : { unsure: true, why: found.size ? 'more than one thing in it could be the code' : 'no code in it could be told from its other numbers' };
}

const TOKEN = /^[\w.~+/=-]{16,}$/;
const LEADS = /verif|confirm|activ|valid|magic|reset|recover|passw|invit|token|code|otp/i;
const ASIDE = /unsubscribe|preferences|privacy|terms|\.(?:png|jpe?g|gif|svg|css|ico|webp)$/i;
const tokensOf = (u) => [...u.searchParams.values(), ...u.pathname.split('/').map((p) => { try { return decodeURIComponent(p); } catch { return ''; } })].filter((v) => TOKEN.test(v) && /\d/.test(v) && /[a-z]/i.test(v));
// The one link that confirms: by the word in it, or by something in it nobody could guess.
export function linkIn({ links }) {
  const found = new Map();
  for (const l of links) {
    if (!URL.canParse(l)) continue;
    const u = new URL(l);
    if (!ASIDE.test(u.pathname) && (LEADS.test(u.pathname + u.search) || tokensOf(u).length)) found.set(u.pathname + u.search, u);
  }
  if (found.size !== 1) return { unsure: found.size > 0, why: found.size ? 'more than one link in it could be the one' : 'no link in it leads to a confirmation' };
  return { value: [...found.keys()][0], url: [...found.values()][0] };
}
export function tokenOf(mail) {
  const link = linkIn(mail);
  if (!link.url) return link;
  const named = [...link.url.searchParams].filter(([k, v]) => /token|code|hash|otp|jwt/i.test(k) && v).map(([, v]) => v);
  const all = new Set(named.length ? named : tokensOf(link.url));
  return all.size === 1 ? { value: [...all][0] } : { unsure: true, why: all.size ? 'more than one thing in its link could be the token' : 'its link holds no token' };
}
const TELLS = { code: codeIn, link: linkIn, token: tokenOf };

// What a plan writes for them: {me.code} of the people, {A.code} of a step.
const WORDS = /\{(me|A|B)\.(code|link|token)\}/g;
export const LINK = /^\{(?:me|A|B)\.link\}$/;
export const mailWords = (step) => [...JSON.stringify([step.send, step.json, step.form]).matchAll(WORDS)].map((m) => ({ word: `${m[1]}.${m[2]}`, who: m[1], what: m[2] }));
// Kinds whose verdict rests on who somebody is take none: with A's mail in hand, anybody is A.
const MAY = new Set(['shows', 'keeps']);
export const mailKept = (kind) => (MAY.has(kind) ? ['A', 'B'].flatMap((w) => Object.keys(TELLS).map((k) => `${w}.${k}`)) : []);
export function checkMail(step, no, where) {
  const link = LINK.test(step.send.split(' ')[1]);
  if (link && !step.send.startsWith('GET ')) no(`${where}: a link is opened with a GET`);
  if (mailWords(step).filter((w) => w.what === 'link').length > (link ? 1 : 0)) no(`${where}: a link stands alone, as the whole path`);
  for (const w of mailWords(step)) if (w.who !== 'me' && step.by !== 'nobody' && step.by !== w.who) no(`${where}: what is in ${w.who}'s mail is sent by ${w.who} or by nobody`);
}
export const checkConfirm = (s, no) => { if (!mailWords(s).some((w) => w.who === 'me')) no('people.confirm holds {me.code}, {me.link} or {me.token}, from the mail its sign-up sends'); };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export function mailbox(path = SOCKET, waitMs = LIMITS.waitMs) {
  return {
    last: async () => (await ask(path, '', 0))?.last ?? 0,
    // Puts what the step names into words, from the newest mail since then that holds all of it; or says why not.
    async fill(step, who, address, after, words) {
      const wanted = [...new Set(mailWords(step).filter((w) => w.who === who && !words.has(w.word)).map((w) => w.what))];
      if (!wanted.length) return undefined;
      let why = 'the app sent no mail to that address';
      for (const end = Date.now() + waitMs; ; await sleep(200)) {
        const got = await ask(path, address, after);
        if (!got) why = 'what catches the app\'s mail did not answer';
        for (const [i, m] of (got?.mails ?? []).reverse().entries()) {
          const mail = readMail(Buffer.from(m.raw, 'base64'));
          const all = wanted.map((k) => [k, TELLS[k](mail)]);
          const not = all.find(([, v]) => v.value === undefined);
          if (!not) {
            for (const [k, v] of all) words.set(`${who}.${k}`, v.value);
            return undefined;
          }
          if (!i || not[1].unsure) why = `the app's mail came, but ${not[1].why}`;
          // One that may hold a newer code leaves an older one in doubt.
          if (not[1].unsure) break;
        }
        if (Date.now() >= end) return why;
      }
    },
  };
}
// What rests on a mail is not proved: what was read out of it may not be what the app meant. Nor is it refuted, unless
// the app took it.
export const withMail = (got, took) => (got.state === 'held' ? { ...got, state: 'seen' } : got.state === 'refuted' && !took ? { state: 'none', kind: 'control-failed', why: 'the app took nothing that its mail held' } : got);

// Root's part, before the app starts. Undefined, or what could not be set up.
export function startMail(sh) {
  const mine = [
    ['install', ['-d', '-m', '0755', '/etc/trimates-mail']],
    ['openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256', '-nodes', '-days', '2', '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1,IP:::1', '-keyout', KEY, '-out', CERT]],
    ['chown', [`root:${USER}`, KEY]],
    ['chmod', ['0640', KEY]],
    ['chmod', ['0644', CERT]],
    // The app's user cannot open the folder, so it reads no mail but what it sends.
    ['install', ['-d', '-o', USER, '-g', 'probe', '-m', '2750', FOLDER]],
    ['systemd-run', ['--quiet', '--unit', 'trimates-mail', '-p', `User=${USER}`, '-p', 'AmbientCapabilities=CAP_NET_BIND_SERVICE', '-p', 'NoNewPrivileges=yes', '-p', 'MemoryMax=256M', '/usr/local/bin/node', '/opt/vmrun/mail.mjs', CERT, KEY, SOCKET]],
  ];
  if (mine.some(([cmd, args]) => sh(cmd, args).status !== 0)) return 'what catches its mail could not be set up in the VM';
  for (let i = 0; i < 50 && !existsSync(SOCKET); i++) spawnSync('sleep', ['0.2']);
  return existsSync(SOCKET) ? undefined : 'what catches its mail could not be started in the VM';
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , cert, key, path] = process.argv;
  const box = postbox();
  const context = createSecureContext({ cert: readFileSync(cert), key: readFileSync(key) });
  const up = (port, host) => new Promise((done) => catcher(box, { context }).on('error', () => done(false)).on('listening', () => done(true)).listen(port, host));
  // Without the one the setting names there is nothing to say it is there.
  if (!(await up(PORTS[0], '127.0.0.1'))) process.exit(1);
  await Promise.all([...PORTS.slice(1).map((p) => up(p, '127.0.0.1')), ...PORTS.map((p) => up(p, '::1'))]);
  boxServer(box).listen(path, () => chmodSync(path, 0o660));
}
