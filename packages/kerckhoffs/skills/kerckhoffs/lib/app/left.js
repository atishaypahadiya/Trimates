// "It changes nothing" is said of what was looked for and not found, so it
// holds only where every call the route makes was understood. What is left over
// is named here, once for every check that gives such a reason.

import { DB, dataOp, find } from './judge.js';
import { HARMLESS, WORKS_OUT, specOf } from './known.js';
import { SIGN_IN, UNDEF, seeks, settled } from './values.js';

// Packages whose calls work on what they are given and reach nothing outside.
// A model answers what it is asked, and what that costs is costly-unlimited's to say.
const MODELS = /^(?:openai|@anthropic-ai\/.*|ai|@ai-sdk\/.*|@google\/.*|@google-ai\/.*|@mistralai\/.*|groq-sdk|cohere-ai|replicate|ollama|@huggingface\/.*|together-ai)$/;
const INERT = /^(?:(?:node:)?(?:crypto|buffer|stream(?:\/.*)?|string_decoder|querystring|zlib|dns(?:\/promises)?|v8|assert)|hono(?:\/.*)?|@hono\/.*|fastify(?:-.*)?|@fastify\/.*|jose|jsonwebtoken|jwt-(?:decode|simple)|@tsndr\/.*jwt|fast-jwt|bcrypt(?:js)?|argon2|@node-rs\/.*|@phc\/.*|scrypt.*|oslo(?:\/.*)?|@oslojs\/.*|arctic|otplib|@simplewebauthn\/.*|speakeasy|(?:@noble|@scure)\/.*|tweetnacl|drizzle-.*|@prisma\/.*|\.prisma\/.*|@casl\/.*|accesscontrol|joi|yup|ajv(?:-.*)?|@sinclair\/typebox(?:\/.*)?|typebox|arktype|superstruct|class-(?:validator|transformer)|@?effect(?:\/.*)?|neverthrow|ts-pattern|sanitize-.*|dompurify|isomorphic-dompurify|xss|marked|markdown-it|cheerio|handlebars|mustache|ejs|eta|react(?:-dom)?(?:\/.*)?|@react-email\/.*|csv-.*|papaparse|xlsx|exceljs|pdf-.*|sharp|qrcode|music-metadata|file-type|object-hash|fast-.*|flatted|deepmerge|dot-prop|immer|slugify|@sindresorhus\/.*|jszip|busboy|formidable|iconv-lite|libphonenumber.*|ip(?:addr\.js|-.*)?|ua-parser-js|semver|(?:snakecase|camelcase|decamelize)(?:-keys)?|change-case|humps|yaml|js-yaml|toml|xml2js|fast-xml-parser|graphql|bn\.js|ethers|viem|web3-utils|p-limit|p-map|p-queue|async-mutex|lru-cache|node-cache|jsdom|turndown|diff|fuse\.js|natural|@fastify\/.*)$/;
// By the habit of every client library, a call of these names asks and does not do.
const ASKS = /^(?:get|list|find|search|count|fetch|match|is|has|can|check|read|retrieve|query|select|load|look|lookup|parse|validate|verify|decode|encode|decrypt|compare|hash|to|from|format|stringify|serialize|deserialize|convert|build|estimate|calculate|describe|head|stat|stats|lstat|exists|access|realpath|createReadStream|scan|introspect|constructEvent|construct|safeParse|assert|with|where|order|limit|on|once|off|catch|then|finally|as|of|and|or|not|eq|pipe|sign|encrypt)(?:[A-Z_]|Sync$|$)/;

// Packages that speak only to a server the project named when it set them up,
// or to whoever is connected: what they are sent chooses no host, and is no sum.
const ONE_SERVER = /^(?:openai|@anthropic-ai\/.*|ai|@ai-sdk\/.*|@google\/.*|@google-ai\/.*|@mistralai\/.*|groq-sdk|cohere-ai|replicate|ollama|@huggingface\/.*|together-ai|socket\.io.*|ws|stripe|@?firebase.*|nodemailer|resend|postmark|twilio|@sendgrid\/.*|@aws-sdk\/.*|kafkajs|amqplib|bull(?:mq)?|mqtt|@upstash\/.*|rate-limiter-flexible|(?:node:)?fs(?:\/promises)?|fs-extra)$/;
export const oneServer = (e) => { const spec = e.type === 'call' && !e.v.missing && specOf(e.v); return !!spec && !chosen(e.v) && (ONE_SERVER.test(spec) || DB.test(spec) || SIGN_IN.test(spec)); };

const TEXT = /^(?:replace(?:All)?|split|slice|trim|toString|toLowerCase|toUpperCase|padStart|padEnd|concat|join)$/;
// import page from './page.html': a text, and its calls are those of one.
const PAGE = /^\S+\.(?:html?|css|txt|md|svg|sql), imported by /;
const OF_REQUEST = (w) => ['param', 'body', 'query'].includes(w.src?.in);
// Set up with what the request says, a client speaks to whatever server it names.
const PLACE = /^(?:host(?:name)?|ip|address|server|url|uri|href|endpoint|base_?url|connection_?string|socket_?path|brokers?|proxy)$/i;
const placed = seeks((w) => (w.k === 'obj' && [...w.props].some(([k, q]) => PLACE.test(k) && !!find(q, OF_REQUEST))), () => false);
// connect(url), createRemoteJWKSet(new URL(body.url)): an address and nothing beside it.
const CONNECTS = /^(?:connect|create(?:Connection|Client|Pool|RemoteJWKSet|Transport)|http|webSocket|open|dial)$/;
const chosen = (v) => { for (let at = v, n = 0; at?.k === 'x' && n < 12; at = at.recv, n++) if ((at.args ?? []).some((a) => placed(a)) || (at.made || CONNECTS.test(at.name ?? '')) && specOf(at) && !HARMLESS.test(specOf(at)) && !!at.args?.[0] && at.args[0].k !== 'obj' && !!find(at.args[0], OF_REQUEST) && !TAKES_TEXT.test(specOf(at))) return true; return false; };
const TAKES_TEXT = /^(?:(?:node:)?(?:buffer|crypto|stream|url|util)|date-fns.*|dayjs|moment|luxon|decimal\.js|bignumber\.js|big\.js|mongodb|bson|ulid|nanoid|jose|hono.*|@hono\/.*)$/;
const says = (v) => (v.args ?? []).some((a) => !!find(a, OF_REQUEST));
const CLEARS = /^(?:delete|remove|rm|unlink|rmdir|truncate|reset|clear|drop|purge|wipe|flush(?:all|db)|destroy|revoke|cancel|terminate|shutdown|restart)(?:[A-Z_]|Sync$|$)/i;
const sendsOn = (v) => { const o = settled(v.args?.[1] ?? UNDEF); const how = o.k === 'obj' ? settled(o.props.get('method') ?? UNDEF) : null; return how?.k === 'c' && /^(?:DELETE|PUT|PATCH)$/i.test(how.v ?? '') && says(v) ? how.v.toUpperCase() : null; };
const nameOf = (v) => (v.name && !v.name.startsWith('[') ? v.name : 'a function');

// hits.set(ip, { n: n + 1, at: Date.now() }): what was sent only says which one,
// and what is kept is no word of anybody's: a count, or a time.
const tally = (v, depth = 0) => {
  const w = v && settled(v);
  if (!w || depth > 4) return false;
  if (w.k === 'c') return typeof w.v !== 'string';
  if (w.k === 'obj') return w.props.size > 0 && !w.spread?.length && [...w.props.values()].every((q) => tally(q, depth + 1));
  if (w.k === 'arr') return w.items.every((q) => tally(q, depth + 1));
  return /^[-+*/%]$/.test(w.op ?? '') && (w.deps ?? []).some((q) => { const n = settled(q); return n.k === 'c' && typeof n.v === 'number'; }) || !!w.call && /^(?:now|getTime|floor|ceil|round)$/.test(w.name ?? '');
};
export const isTally = (e) => e.type === 'kept' && (e.v.args ?? []).every((a) => tally(a));
export const isTakenAway = (e) => e.type === 'kept' && e.v.name === 'delete';

// What one call may do that was not looked at, or null. asks: a call that only
// asks counts too, where the question is what the route asks for.
export function unread(e, asks) {
  const { v } = e;
  if (dataOp(v)) return null;
  if (v.missing && PAGE.test(v.why ?? '')) return null;
  // findUnique() of a client that is made when the project is built. What it writes is still said.
  if (v.missing && ASKS.test(v.name ?? '') && find(v, (w) => w.made && w.name === 'PrismaClient', () => false)) return null;
  // css.replace(), of a file that is imported and is no code.
  if (v.missing && v.recv && !v.recv.call && TEXT.test(v.name ?? '')) return null;
  if (v.missing) return `what ${nameOf(v)}() does (${e.file}:${e.line}) could not be followed: its code is not in the project`;
  const spec = specOf(v);
  if (chosen(v)) return `${nameOf(v)}() (${e.file}:${e.line}) speaks to a server the request names`;
  // fetch(USERS_API + id, { method: 'DELETE' }): what the other service does with it is out of sight.
  if (!spec && v.name === 'fetch' && !v.recv && !asks) return sendsOn(v) ? `what is changed by the ${sendsOn(v)} sent at ${e.file}:${e.line} is up to the service it goes to` : null;
  // rm('/data/uploads'), client.flushAll(): nothing of the request in it, and a change all the same.
  if (spec && !asks && !says(v) && CLEARS.test(v.name ?? '') && !HARMLESS.test(spec) && !WORKS_OUT.test(spec) && !INERT.test(spec)) return `what ${nameOf(v)}() of ${spec} takes away (${e.file}:${e.line}) is not known here`;
  if (!spec || HARMLESS.test(spec) || WORKS_OUT.test(spec) || INERT.test(spec) || MODELS.test(spec) || !says(v)) return null;
  // Not a call that was made: the client itself, from what it was set up with.
  // A gRPC client says Decrypt and GetUser.
  if (v.made || !asks && ASKS.test((v.name ?? '').replace(/^[A-Z](?=[a-z])/, (c) => c.toLowerCase()))) return null;
  return `what ${nameOf(v)}() of ${spec} does with what it is sent (${e.file}:${e.line}) is not known here`;
}

// leftOver(trace, past): the first thing the route does that no check looked
// at, or null. all: what is done on the way to it as well, which is laid at no
// route's door where the question is what the route changes. past(e, i) says which of its calls the asking check need not mind.
export function leftOver(trace, past = () => false, asks = false, all = asks) {
  if (trace.opaque) return trace.opaque;
  const open = (e, i) => (all || e.own || e.mine) && !past(e, i);
  for (const [i, e] of trace.events.entries()) {
    if (!open(e, i)) continue;
    if (e.type === 'kept' && says(e.v)) return `it changes what the server holds in memory for everyone (${e.file}:${e.line}), and what that decides could not be told`;
    const why = e.type === 'call' && unread(e, asks);
    if (why) return why;
  }
  if (trace.cut && trace.events.some((e, i) => e.type === 'respond' && open(e, i) && !(e.v.status?.k === 'c' && e.v.status.v >= 400))) return trace.cut;
  return null;
}
