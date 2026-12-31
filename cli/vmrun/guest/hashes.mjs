// Whether a stored hash is the one of a password Trimates itself chose. Two things look alike in an answer: the hash of the
// account's password, and that of a password made for something else, which its owner is meant to have.
// bcrypt is written out here because the VM gets no package and Node has none.
import * as crypto from 'node:crypto';

const ALPHABET = './ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
const MOST_COST = 13;
let start;

// Blowfish begins with the digits of pi behind the point: 18 words, and four boxes of 256.
function pi() {
  if (start) return start;
  const [words, spare] = [18 + 4 * 256, 64n];
  const one = 1n << (BigInt(words * 32) + spare);
  const atan = (n) => { let [sum, term] = [0n, one / n]; for (let k = 1n; term; k += 2n) { sum += k % 4n === 1n ? term / k : -(term / k); term /= n * n; } return sum; };
  const hex = ((4n * (4n * atan(5n) - atan(239n)) - 3n * one) >> spare).toString(16).padStart(words * 8, '0');
  start = Int32Array.from({ length: words }, (_, i) => Number.parseInt(hex.slice(i * 8, i * 8 + 8), 16));
  return start;
}

const bytesOf = (text, n) => {
  const out = Buffer.alloc(n);
  let [bits, have, at] = [0, 0, 0];
  for (const c of text) { bits = ((bits << 6) | ALPHABET.indexOf(c)) & 0xffff; have += 6; if (have >= 8 && at < n) out[at++] = bits >> (have -= 8); }
  return out;
};
const textOf = (bytes) => {
  let [bits, have, out] = [0, 0, ''];
  for (const b of bytes) { bits = ((bits << 8) | b) & 0xffff; have += 8; while (have >= 6) out += ALPHABET[(bits >> (have -= 6)) & 63]; }
  return have ? out + ALPHABET[(bits << (6 - have)) & 63] : out;
};

// head: $2b$10$ and the 22 characters of the salt.
export function bcrypt(password, head) {
  const m = /^\$2[aby]\$(\d\d)\$([./A-Za-z0-9]{22})$/.exec(head);
  if (!m || Number(m[1]) < 4 || Number(m[1]) > MOST_COST) return undefined;
  const box = Int32Array.from(pi());
  const pair = new Int32Array(2);
  const turn = () => {
    let [l, r] = pair;
    for (let i = 0; i < 16; i += 2) {
      l ^= box[i];
      r ^= (((box[18 + (l >>> 24)] + box[274 + ((l >>> 16) & 255)]) ^ box[530 + ((l >>> 8) & 255)]) + box[786 + (l & 255)]) | 0;
      r ^= box[i + 1];
      l ^= (((box[18 + (r >>> 24)] + box[274 + ((r >>> 16) & 255)]) ^ box[530 + ((r >>> 8) & 255)]) + box[786 + (r & 255)]) | 0;
    }
    pair[0] = r ^ box[17];
    pair[1] = l ^ box[16];
  };
  const wordsOf = (bytes, n) => Int32Array.from({ length: n }, (_, i) => [0, 1, 2, 3].reduce((v, k) => (v << 8) | bytes[(i * 4 + k) % bytes.length], 0));
  const key = wordsOf(Buffer.concat([Buffer.from(password), Buffer.alloc(1)]).subarray(0, 72), 18);
  const bytes = bytesOf(m[2], 16);
  const [salt, long] = [wordsOf(bytes, 4), wordsOf(bytes, 18)];
  const mix = (by, stir) => {
    for (let i = 0; i < 18; i++) box[i] ^= by[i];
    pair.fill(0);
    for (let i = 0; i < box.length; i += 2) {
      if (stir) { pair[0] ^= stir[i & 3]; pair[1] ^= stir[(i + 1) & 3]; }
      turn();
      box[i] = pair[0];
      box[i + 1] = pair[1];
    }
  };
  mix(key, salt);
  for (let n = 2 ** Number(m[1]); n; n--) { mix(key); mix(long); }
  const out = Buffer.from('OrpheanBeholderScryDoubt');
  for (let i = 0; i < 24; i += 8) {
    pair[0] = out.readInt32BE(i);
    pair[1] = out.readInt32BE(i + 4);
    for (let n = 0; n < 64; n++) turn();
    out.writeInt32BE(pair[0], i);
    out.writeInt32BE(pair[1], i + 4);
  }
  return head + textOf(out.subarray(0, 23));
}

const b64 = (t) => Buffer.from(t.replaceAll('.', '+'), 'base64');
const either = (t) => (/^(?:[0-9a-f]{2})+$/i.test(t) ? Buffer.from(t, 'hex') : b64(t));
// False too for a form not known here, for one mixed with a secret of the app's, and where this Node lacks what it takes.
export function isHashOf(hash, password) {
  try {
    if (/^\$2[aby]\$/.test(hash)) return hash.length === 60 && bcrypt(password, hash.slice(0, 29)) === hash;
    const argon = /^\$(argon2(?:id|i|d))\$v=19\$m=(\d{1,6}),t=(\d{1,2}),p=(\d{1,2})\$([^$]+)\$([^$]+)$/.exec(hash);
    if (argon) { const want = b64(argon[6]); return crypto.argon2Sync(argon[1], { message: password, nonce: b64(argon[5]), memory: Number(argon[2]), passes: Number(argon[3]), parallelism: Number(argon[4]), tagLength: want.length }).equals(want); }
    const scrypt = /^\$scrypt\$ln=(\d{1,2}),r=(\d{1,2}),p=(\d{1,2})\$([^$]+)\$([^$]+)$/.exec(hash);
    if (scrypt) { const want = b64(scrypt[5]); return Number(scrypt[1]) <= 18 && crypto.scryptSync(password, b64(scrypt[4]), want.length, { N: 2 ** Number(scrypt[1]), r: Number(scrypt[2]), p: Number(scrypt[3]), maxmem: 2 ** 29 }).equals(want); }
    const pbkdf2 = /^\$?pbkdf2[_:$-](sha\d+)[:$](?:i=)?(\d{1,7})\$([^$]+)\$([^$]+)$/.exec(hash);
    if (pbkdf2) { const want = either(pbkdf2[4]); return want.length > 15 && [pbkdf2[3], b64(pbkdf2[3])].some((salt) => crypto.pbkdf2Sync(password, salt, Number(pbkdf2[2]), want.length, pbkdf2[1]).equals(want)); }
  } catch {}
  return false;
}
