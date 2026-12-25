// "It changes nothing" is said of what was looked for and not found, so it
// holds only where every call the route makes was understood. What is left over
// is named here, once for every check that gives such a reason.

import { dataOp, find } from './judge.js';
import { HARMLESS, WORKS_OUT, specOf } from './known.js';

// Packages whose calls work on what they are given and reach nothing outside.
const INERT = /^(?:(?:node:)?(?:crypto|buffer|net|stream(?:\/.*)?|string_decoder|querystring|zlib|dns(?:\/promises)?|v8|assert)|hono(?:\/.*)?|@hono\/.*|fastify(?:-.*)?|@fastify\/.*|jose|jsonwebtoken|jwt-(?:decode|simple)|@tsndr\/.*jwt|fast-jwt|bcrypt(?:js)?|argon2|@node-rs\/.*|@phc\/.*|scrypt.*|oslo(?:\/.*)?|@oslojs\/.*|arctic|otplib|speakeasy|(?:@noble|@scure)\/.*|tweetnacl|drizzle-.*|@prisma\/.*|\.prisma\/.*|@casl\/.*|accesscontrol|joi|yup|ajv(?:-.*)?|@sinclair\/typebox(?:\/.*)?|typebox|arktype|superstruct|class-(?:validator|transformer)|@?effect(?:\/.*)?|neverthrow|ts-pattern|sanitize-.*|dompurify|isomorphic-dompurify|xss|marked|markdown-it|cheerio|handlebars|mustache|ejs|eta|react(?:-dom)?(?:\/.*)?|@react-email\/.*|csv-.*|papaparse|xlsx|exceljs|pdf-.*|sharp|qrcode|music-metadata|file-type|object-hash|fast-.*|flatted|deepmerge|dot-prop|immer|slugify|@sindresorhus\/.*|jszip|busboy|formidable|iconv-lite|libphonenumber.*|ip(?:addr\.js|-.*)?|ua-parser-js|semver|(?:snakecase|camelcase|decamelize)(?:-keys)?|change-case|humps|yaml|js-yaml|toml|xml2js|fast-xml-parser|graphql|bn\.js|ethers|viem|web3-utils|p-limit|p-map|p-queue|async-mutex|lru-cache|node-cache|jsdom|turndown|diff|fuse\.js|natural|@fastify\/.*)$/;
// By the habit of every client library, a call of these names asks and does not do.
const ASKS = /^(?:get|list|find|search|count|fetch|match|is|has|can|check|read|retrieve|query|select|load|look|lookup|resolve|parse|validate|verify|decode|encode|decrypt|compare|hash|to|from|format|stringify|serialize|deserialize|transform|convert|build|estimate|calculate|describe|head|stat|stats|lstat|exists|access|realpath|createReadStream|scan|exchange|introspect|constructEvent|construct|safeParse|assert|with|where|order|limit|on|once|off|use|catch|then|finally|as|of|and|or|not|eq|pipe|embed|generate|complete|stream|chat|translate|tokenize|sign)(?:[A-Z_]|Sync$|$)/;

// import page from './page.html': a text, and its calls are those of one.
const TEXT = /^\S+\.(?:html?|css|txt|md|svg|sql), imported by /;
const OF_REQUEST = (w) => ['param', 'body', 'query'].includes(w.src?.in);
const says = (v) => (v.args ?? []).some((a) => !!find(a, OF_REQUEST));
const nameOf = (v) => (v.name && !v.name.startsWith('[') ? v.name : 'a function');

// What one call may do that was not looked at, or null.
export function unread(e) {
  const { v } = e;
  if (v.missing && TEXT.test(v.why ?? '')) return null;
  if (v.missing) return `what ${nameOf(v)}() does (${e.file}:${e.line}) could not be followed: its code is not in the project`;
  const spec = specOf(v);
  if (!spec || dataOp(v) || HARMLESS.test(spec) || WORKS_OUT.test(spec) || INERT.test(spec) || !says(v)) return null;
  // Not a call that was made: the client itself, from what it was set up with.
  if (v.made || ASKS.test(v.name ?? '')) return null;
  return `what ${nameOf(v)}() of ${spec} does with what it is sent (${e.file}:${e.line}) is not known here`;
}

// leftOver(trace, past): the first thing the route does that no check looked
// at, or null. past(e, i) says which of its calls the asking check need not mind.
export function leftOver(trace, past = () => false) {
  if (trace.opaque) return trace.opaque;
  const open = (e, i) => (e.own || e.mine) && !past(e, i);
  for (const [i, e] of trace.events.entries()) {
    if (!open(e, i)) continue;
    if (e.type === 'kept' && says(e.v)) return `it changes what the server holds in memory for everyone (${e.file}:${e.line}), and what that decides could not be told`;
    const why = e.type === 'call' && unread(e);
    if (why) return why;
  }
  if (trace.cut && trace.events.some((e, i) => e.type === 'respond' && open(e, i) && !(e.v.status?.k === 'c' && e.v.status.v >= 400))) return trace.cut;
  return null;
}
