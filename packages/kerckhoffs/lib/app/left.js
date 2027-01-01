// "It changes nothing" is said of what was looked for and not found, so it
// holds only where every call the route makes was understood. What is left over
// is named here, once for every check that gives such a reason.

import { DB, dataOp, find, opens } from './judge.js';
import { HARMLESS, WORKS_OUT, specOf } from './known.js';
import { SIGN_IN, UNDEF, chain, isStr, reaches, seeks, settled, shape } from './values.js';

// Packages whose calls work on what they are given and reach nothing outside.
// A model answers what it is asked, and what that costs is costly-unlimited's to say.
const MODELS = /^(?:openai|@anthropic-ai\/.*|ai|@ai-sdk\/.*|@google\/.*|@google-ai\/.*|@mistralai\/.*|groq-sdk|cohere-ai|replicate|ollama|@huggingface\/.*|together-ai)$/;
const INERT = /^(?:change-case|(?:snakecase|camelcase|decamelize)(?:-keys)?|humps|prom-client|crypto-js|better-auth\/(?:plugins|adapters|crypto)(?:\/.*)?|(?:node:)?(?:crypto|buffer|stream(?:\/.*)?|string_decoder|querystring|zlib|dns(?:\/promises)?|v8|assert)|hono(?:\/(?!client).*)?|@hono\/.*|fastify(?:-.*)?|@fastify\/.*|jose|jsonwebtoken|jwt-(?:decode|simple)|@tsndr\/.*jwt|fast-jwt|bcrypt(?:js)?|argon2|@node-rs\/.*|@phc\/.*|scrypt.*|oslo(?:\/.*)?|@oslojs\/.*|arctic|otplib|@simplewebauthn\/.*|speakeasy|(?:@noble|@scure)\/.*|tweetnacl|drizzle-.*|@prisma\/.*|\.prisma\/.*|@casl\/.*|accesscontrol|joi|yup|ajv(?:-.*)?|@sinclair\/typebox(?:\/.*)?|typebox|arktype|superstruct|class-(?:validator|transformer)|@?effect(?:\/.*)?|neverthrow|ts-pattern|sanitize-.*|dompurify|isomorphic-dompurify|xss|marked|markdown-it|cheerio|handlebars|mustache|ejs|eta|react(?:-dom)?(?:\/.*)?|@react-email\/.*|csv-.*|papaparse|xlsx|exceljs|pdf-.*|sharp|qrcode|music-metadata|file-type|object-hash|fast-.*|flatted|deepmerge|dot-prop|immer|slugify|@sindresorhus\/.*|jszip|busboy|formidable|iconv-lite|libphonenumber.*|ip(?:addr\.js|-.*)?|ua-parser-js|semver|yaml|js-yaml|toml|xml2js|fast-xml-parser|graphql|bn\.js|web3-utils|p-limit|p-map|p-queue|async-mutex|lru-cache|node-cache|jsdom|turndown|diff|fuse\.js|natural|@fastify\/.*)$/;
// By the habit of every client library, a call of these names asks and does not do.
const ASKS = /^(?:get|list|find|search|count|fetch|match|is|has|can|check|read|retrieve|query|select|load|look|lookup|parse|validate|verify|decode|encode|decrypt|compare|hash|to|from|format|stringify|serialize|deserialize|convert|build|estimate|calculate|describe|head|stat|stats|lstat|exists|access|realpath|createReadStream|scan|introspect|constructEvent|construct|safeParse|assert|with|where|order|limit|on|once|off|catch|then|finally|as|of|and|or|not|eq|pipe|sign|encrypt)(?:[A-Z_]|Sync$|$)/;

// Packages that speak only to a server the project named when it set them up,
// or to whoever is connected: what they are sent chooses no host, and is no sum.
const ONE_SERVER = /^(?:openai|@anthropic-ai\/.*|ai|@ai-sdk\/.*|@google\/.*|@google-ai\/.*|@mistralai\/.*|groq-sdk|cohere-ai|replicate|ollama|@huggingface\/.*|together-ai|socket\.io.*|ws|stripe|@?firebase.*|nodemailer|resend|postmark|twilio|@sendgrid\/.*|@aws-sdk\/.*|kafkajs|amqplib|bull(?:mq)?|mqtt|@upstash\/.*|rate-limiter-flexible|(?:node:)?fs(?:\/promises)?|fs-extra)$/;
// sharp(body).toFile(path), xlsx.writeFile(): of a package that else works on what it is given.
const ACTS = /^(?:toFile|(?:write|save)(?:[A-Z]|$)|send(?:[A-Z]|$)|append(?:File|$))/;
// c.env.BILLING.refund(id), c.env.JOBS.send(message): another Worker, or
// whoever takes the message, does it, and its code is not here.
export const ofBinding = (v) => { const links = chain(v); return links[0].name === 'env' && links.length > 2 && links.filter((l) => l.args).length === 1 && !/^(?:ASSETS|STATIC\w*)$/.test(links[1].name ?? '') && !/^(?:idFrom\w+|newUniqueId|getByName|limit|prepare|batch|exec|withSession|get|getWithMetadata|list|head)$/.test(v.name ?? '') && !TEXT.test(v.name ?? '') && !(v.name === 'run' && isStr(v.args?.[0]) && /^@/.test(v.args[0].v)); };
const RUNTIME = /^(?:Bun\.(?:write|spawn|spawnSync|file\.(?:delete|unlink|write))|Deno\.(?:remove|write\w*|mkdir|rename|truncate|copyFile|symlink|run|Command\b.*|kill)(?:Sync)?|process\.(?:kill|exit|abort))$/;
export const ofRuntime = (v) => RUNTIME.test(chain(v).map((l) => l.name ?? '').join('.'));
export const oneServer = (e) => { const spec = e.type === 'call' && !e.v.missing && specOf(e.v); return e.type === 'call' && !e.v.missing && (ofBinding(e.v) || ofRuntime(e.v)) || !!spec && !chosen(e.v) && (ONE_SERVER.test(spec) || DB.test(spec) || SIGN_IN.test(spec)); };

const TEXT = /^(?:replace(?:All)?|split|slice|trim|toString|toLowerCase|toUpperCase|padStart|padEnd|concat|join|substring|substr|startsWith|endsWith|includes|indexOf|charAt|charCodeAt|at|match|test|normalize|localeCompare)$/;
// client.connect(), client.ping(), em.fork(): about the connection, and no record.
const CONNECTION = /^(?:fork|connect|ping|quit|disconnect|end|close|duplicate|release)$/;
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
// The whole request, or a header of it, is as good as a field.
const SENT = (w) => OF_REQUEST(w) || ['header', 'cookie'].includes(w.src?.in) || w.k === 'ctx' || w.k === 'hreq' || !!w.request;
const holdsSent = reaches(SENT, (v) => opens(v));
const given = (v) => (v.args ?? []).some((a) => !!a && holdsSent(a));
// handler.handle(c.req.raw): what it reads of it is any field there is.
const handedOver = (v) => !SIGN_IN.test(specOf(v) ?? '') && (v.args ?? []).some((a) => settled(a).k === 'obj' && !!settled(a).request);
const RUNS_SQL = /^(?:query|queryObject|queryArray|execute|exec|run|raw|unsafe|none|one|any|oneOrNone|manyOrNone|\$(?:query|execute)Raw(?:Unsafe)?)$/;
// BEGIN, SET search_path, CREATE TABLE IF NOT EXISTS: about the connection or the tables, and no record.
const HOUSE = /^\s*(?:begin|start|commit|rollback|savepoint|release|set|show|pragma|listen|notify|explain|analyze|vacuum|create|alter|reset|discard|lock|refresh)\b/i;
const holdsRequest = reaches(OF_REQUEST, (v) => opens(v));
const says = (v) => (v.args ?? []).some((a) => !!a && holdsRequest(a));
const CLEARS = /^(?:delete|remove|rm|unlink|rmdir|truncate|reset|clear|drop|purge|wipe|flush(?:all|db)|destroy|revoke|cancel|terminate|shutdown|restart)(?:[A-Z_]|Sync$|$)/i;
const sendsOn = (v) => { const o = settled(v.args?.[1] ?? UNDEF); const how = o.k === 'obj' ? settled(o.props.get('method') ?? UNDEF) : null; return how?.k === 'c' && /^(?:DELETE|PUT|PATCH|POST)$/i.test(how.v ?? '') && says(v) ? how.v.toUpperCase() : null; };
const sqlOf = (a) => { const v = settled(a); return shape(v.k === 'obj' ? v.props.get('text') ?? v.props.get('sql') ?? v : v) ?? null; };
const LOGS = /^(?:log|debug|info|warn|error|trace|fatal)$/;
// Packages that make the project's own objects and hand them out: what such an object does is the project's code.
export const HANDS_OUT = /^(?:awilix|inversify|typedi|tsyringe|brandi|injection-js)$/;
// The call that gave what a text or a list is cut from: clients.slice(from) is about where clients came from.
const PART = /^(?:slice|filter|map|find|findIndex|some|every|reduce|flatMap|flat|sort|reverse|includes|indexOf|concat|join|at|split|trim|toLowerCase|toUpperCase|substring|replace|replaceAll|padStart|padEnd|startsWith|endsWith|toString)$/;
const cutFrom = (v) => { let at = v; while (at?.args && PART.test(at.name ?? '') && at.recv) { at = at.recv; while (at && !at.args && at.recv) at = at.recv; } return at !== v && at?.args && at.name && !at.name.startsWith('[') ? at : null; };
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
  if (v.missing && ASKS.test(v.name ?? '') && find(v, (w) => w.made && w.name === 'PrismaClient')) return null;
  // css.replace(), of a file that is imported and is no code.
  if (v.missing && v.recv && !v.recv.call && TEXT.test(v.name ?? '')) return null;
  // response.text(), of whatever answered: what was already sent is read.
  if (!asks && v.recv && !v.args?.length && /^(?:text|json|clone|arrayBuffer|blob|formData)$/.test(v.name ?? '')) return null;
  if (v.missing) return `what ${nameOf(v)}() does (${e.file}:${e.line}) could not be followed: its code is not in the project`;
  const spec = specOf(v);
  // request.log.info({ url: request.url }) keeps an address, and asks nothing of it.
  if (LOGS.test(v.name ?? '') && chain(v).some((l) => /^(?:log|logger)$/i.test(l.name ?? ''))) return null;
  if (chosen(v)) return /^(?:node:)?fs(?:$|\/)/.test(spec ?? '') ? `${nameOf(v)}() (${e.file}:${e.line}) is given the name of a file, and the request has a part in it` : `${nameOf(v)}() (${e.file}:${e.line}) is given a part of the request, and what it does with it was not followed`;
  // fetch(USERS_API + id, { method: 'DELETE' }): what the other service does with it is out of sight.
  if (!spec && v.name === 'fetch' && !v.recv && !asks) return sendsOn(v) ? `what is changed by the ${sendsOn(v)} sent at ${e.file}:${e.line} is up to the service it goes to` : null;
  // rm('/data/uploads'), client.flushAll(): nothing of the request in it, and a change all the same.
  if (ofBinding(v)) return asks ? (says(v) ? `what ${nameOf(v)}() of ${chain(v)[1].name} does with what it is sent (${e.file}:${e.line}) is up to who takes it` : null) : ASKS.test(v.name ?? '') && v.name !== 'fetch' ? null : `what ${nameOf(v)}() of ${chain(v)[1].name} does (${e.file}:${e.line}) is up to who takes it`;
  if (ofRuntime(v) && !asks) return `what ${chain(v).map((l) => l.name).join('.')}() changes on the machine it runs on (${e.file}:${e.line}) is not known here`;
  // db.transaction().execute(fn): nothing happens before execute(), whose body is followed.
  if (/^kysely(?:$|\/)/.test(spec ?? '') && (v.name === 'transaction' && !v.args?.length || v.name === 'execute' && v.recv?.name === 'transaction' && settled(v.args?.[0] ?? UNDEF).k === 'fn')) return null;
  // pool.query('CALL close_account($1)'), or a text that is put together out of sight.
  if (DB.test(spec ?? '') && RUNS_SQL.test(v.name ?? '') && !!v.args?.length && !asks) { const text = sqlOf(v.args[0]); return text !== null && HOUSE.test(text) ? null : `what the query at ${e.file}:${e.line} does could not be read`; }
  if (DB.test(spec ?? '') && CONNECTION.test(v.name ?? '') && !says(v)) return null;
  // net.isIP(text) and a BlockList only look at what they are given.
  if (/^(?:node:)?net$/.test(spec ?? '') && /^(?:isIP(?:v[46])?|BlockList|SocketAddress|check|add(?:Address|Range|Subnet))$/.test(v.name ?? '')) return null;
  if (/^(?:node:)?net$/.test(spec ?? '') && v.name === 'address') return null;
  // Its body was run where it was called.
  if (v.atOnce) return null;
  // A folder with nothing in it is no record.
  if (/^(?:(?:node:)?fs(?:\/promises)?|fs-extra)$/.test(spec ?? '') && /^mk(?:dirp?|dtemp)(?:Sync)?$/.test(v.name ?? '')) return null;
  // How long what is kept under a key stays there.
  if (/^(?:ioredis|redis)$/.test(spec ?? '') && /^p?expire$/i.test(v.name ?? '') && !!v.args?.[1] && !holdsSent(v.args[1])) return null;
  // s3.send(new GetObjectCommand(...)), and the name says that it reads.
  if (!asks && /^@aws-sdk\/client-/.test(spec ?? '') && v.name === 'send' && /^(?:Get|Head|List|Describe)\w*Command$/.test(settled(v.args?.[0] ?? UNDEF).name ?? '')) return null;
  // auth.handler(request): what it changes is its own, and it asks who is calling where that matters.
  if (/^better-auth(?:$|\/)/.test(spec ?? '') && v.name === 'handler' && !asks) return null;
  if (spec && !asks && !says(v) && CLEARS.test(v.name ?? '') && !HARMLESS.test(spec) && !WORKS_OUT.test(spec) && !INERT.test(spec)) return `what ${nameOf(v)}() of ${spec} takes away (${e.file}:${e.line}) is not known here`;
  if (!spec || HARMLESS.test(spec) || WORKS_OUT.test(spec) || INERT.test(spec) && !ACTS.test(v.name ?? '') || MODELS.test(spec)) return null;
  if (asks ? !says(v) && !handedOver(v) : !given(v) && (v.args ?? []).length > 0) return null;
  // Not a call that was made: the client itself, from what it was set up with.
  // A gRPC client says Decrypt and GetUser.
  if (v.made || !asks && ASKS.test((v.name ?? '').replace(/^[A-Z](?=[a-z])/, (c) => c.toLowerCase())) && !(INERT.test(spec) && ACTS.test(v.name))) return null;
  const whole = cutFrom(v);
  const made = HANDS_OUT.test(spec) && chain(whole ?? v).length > 2;
  if (whole) return `what ${nameOf(whole)}()${made ? '' : ` of ${spec}`} gives back was not followed${made ? ` (${spec} hands out the object it is called on)` : ''}, and ${nameOf(v)}() (${e.file}:${e.line}) takes a part of it`;
  if (made) return `what ${nameOf(v)}() does with what it is sent (${e.file}:${e.line}) was not followed: ${spec} hands out the object it is called on`;
  return `what ${nameOf(v)}() of ${spec} does with what it is sent (${e.file}:${e.line}) is not known here`;
}

// leftOver(trace, past): the first thing the route does that no check looked
// at, or null. all: what is done on the way to it as well, which is laid at no
// route's door where the question is what the route changes. past(e, i) says which of its calls the asking check need not mind.
export function leftOver(trace, past = () => false, asks = false, all = asks) {
  if (trace.opaque) return trace.opaque;
  const open = (e, i) => (all || e.own || e.mine) && !past(e, i);
  for (const [i, e] of trace.events.entries()) {
    const kept = e.type === 'kept' && says(e.v);
    const why = e.type === 'call' && unread(e, asks);
    // Asked last: what a check need not mind can take long to work out.
    if (!kept && !why || !open(e, i)) continue;
    if (kept) return `it changes what the server holds in memory for everyone (${e.file}:${e.line}), and what that decides could not be told`;
    return why;
  }
  if (trace.cut && trace.events.some((e, i) => e.type === 'respond' && !(e.v.status?.k === 'c' && e.v.status.v >= 400) && open(e, i))) return trace.cut;
  return null;
}

// listPatients() of a package that is not here: it changes nothing by its
// name, and what it hands back is what the route answers with.
export const asked = (e) => { const { v } = e; const spec = specOf(v); return e.type === 'call' && (v.missing || !!spec && !HARMLESS.test(spec) && !WORKS_OUT.test(spec) && !INERT.test(spec) && !MODELS.test(spec) && !v.made) && !dataOp(v) ? nameOf(v) : null; };
