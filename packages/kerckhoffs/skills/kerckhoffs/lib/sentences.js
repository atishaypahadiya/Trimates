// The sentences that a later look asks about or writes anew once it knows more, each with every form it takes.
// A look asks what one stands for, so changing the words here changes nothing else.

import { aside, because, meaningIn, means } from './said.js';
import { PLAIN } from './plain.js';

// What of an error is sent, and under which name.
export const sendsLeak = (verb, leak) => means('leak', `${verb} ${leak} to the client`, verb !== 'sends' ? {} : { leak, field: /^\S+\.(\w+)$/.exec(leak)?.[1], called: /^(?:String\()?([\w$]+)(?:\.\w+)?\)?$/.exec(leak)?.[1] });

// Of an error that is sent: what is open of it, and what would make it a problem.
export const fieldUnseen = (leak) => {
  const said = because('field', `what ${leak} says was not seen`);
  const [, name, field] = /^(\S+)\.(\w+)$/.exec(leak) ?? [];
  return name ? means('which-field', said, { whole: leak, name, field }) : said;
};
export const statusUnseen = (by) => means('which-status', `${by} is used on these routes, and whether an error of it that has a status can get here was not followed`, { by });
const ANSWER = ' Log that on the server, and answer with a message of your own.';
// What would make it a problem, by what was left open: only the errors that can get there count.
export const HARMS = {
  field: means('harm', `If it repeats what a database or a library said, it is a problem: that can name tables, files or queries.${ANSWER}`, { cause: 'field' }),
  another: means('harm', `If one of those does, it is a problem: such a text can name tables, files or queries.${ANSWER}`, { cause: 'another' }),
  part: means('harm', `If it is what a database or a library said, it is a problem: that can name tables, files or queries.${ANSWER}`, { cause: 'part' }),
  schema: means('harm', 'If it says more than which field of the request was wrong, it is a problem: name the field, in a message of your own.', { cause: 'schema' }),
  server: means('harm', 'If that server writes what its database or a library says there, it is a problem: show a message of your own for such an answer.', { cause: 'server' }),
  any: means('harm', `If an error of a database or a library gets here it is a problem: its text can name tables, files or queries.${ANSWER}`, { cause: 'any' }),
};

// A place that turns somebody away, which is a place to look at.
export const answersWith = (file, line, status) => means('refuses', `${file}:${line} answers ${status}`, { file, line, status });
export const TURNS_AWAY = [401, 403];

// What may ask who is calling, and was not followed to its end.
export const mayAsk = (text) => means('may-ask', text);
export const likeALimit = (text) => means('like-a-limit', text);

// A write that nobody is asked for, and what was seen of the way to it.
export const wayTo = (kind, text, left = null) => means('way-to', text, { kind, left });
export const openWrite = (who, at, seen, rest) => means('open-write', `${who} reaches its write (${at}) with no authentication: ${seen}. ${rest}`, { who, at, seen });
export const NOT_SETTLED = ', and whether it keeps every stranger from the change was not settled';
export const SEE_NOBODY = ' See that nobody gets to the change without it.';
export const NOT_JUDGED = 'the check that stands before it was not judged';

// A record reached by an id, whose owner is never asked for.
const scope = (column) => `cope the query to the caller (where id is $1 and ${column} is $2, with the caller's id from the session) and answer 404 when nothing matches.`;
export const neverCompared = (at, column) => means('owner', ` and never compares what it reaches at ${at} with the signed-in caller: if it belongs to one user, any other who changes the id reaches it. S${scope(column)}`, { at, column, sure: true });
export const notCompared = ({ at, column }, bar = null) => means('owner', `, and no check that what it reaches at ${at} is the caller's own was recognised.${bar ? ` ${bar} to some requests: see whether that is for a record that is not theirs.` : ''} If it belongs to one user, any other who changes the id reaches it: then s${scope(column)} If it is there for a role, or for everyone who is signed in, nothing is to be changed.`, { at, column, sure: false });
export const ADD_OWNER = 'dd the owner to the query, compared with the caller\'s id from the session (never from the request)';
export const SIGN_IN_FIRST = 'Authenticate first';

// No limit before a place. left: the same where one stands there, and what it holds back was not settled.
// half: why something that looks like a limit was not followed. turned: who is turned away before the place at all.
export function unlimited(where, rest, { half = null, turned = null, also = '' } = {}) {
  const text = (said) => `, and ${said}.${also} With none, ${rest}`;
  if (half && meaningIn('like-a-limit', half)) return text('whether a limit holds callers back first was not settled');
  if (turned?.status === 429) return text(`${turned.says}: whether that holds back how often one caller may have this done was not judged`);
  const none = `no rate limit was found ${where}`;
  if (turned) return text(`${none}. ${answersWith(turned.file, turned.line, turned.status)} before it, and whom that turns away was not judged`);
  return also ? text(none) : means('no-limit', text(none), { left: `, and whether what limits it is enough was not settled. Without a limit, ${rest}` });
}
export const NO_LIMIT = [aside(PLAIN['auth-rate-limit']), aside(PLAIN['costly-unlimited'])];

export const writesOnGet = (file, line) => means('get-writes', `writes something (${file}:${line}) and knows the user by a cookie.`, { file, line });
export const usesNumber = (names, file, line) => means('number', `uses ${names.join(', ')} from the request (${file}:${line})`, { name: names.length === 1 && /^[\w$]+$/.test(names[0]) ? names[0] : null, file, line });
export const neverCalled = (name) => means('never-called', `nothing that was read calls ${name}`, { name });

// What a package does with a call. cause: how the note of the routes that were not judged names it for many of them, by: the package.
export const packageTakes = (name, spec, file, line) => means('not-followed', `what ${name}() of ${spec} does with what it is sent (${file}:${line}) is not known here`, { name, spec, file, line, cause: 'what a package does with what it is sent is not known here', by: spec });
export const bindingTakes = (name, of, file, line) => means('reason', `what ${name}() of ${of} does with what it is sent (${file}:${line}) is up to who takes it`, { cause: 'what a package does with what it is sent is not known here', by: of });
const HANDS = 'what an object that a container hands out does was not followed';
export const handedTakes = (name, spec, file, line) => means('not-followed', `what ${name}() does with what it is sent (${file}:${line}) was not followed: ${spec} hands out the object it is called on`, { name, handed: true, cause: HANDS, by: spec });
export const handedGives = (name, spec, rest) => { const head = means('not-followed', `what ${name}() gives back was not followed (${spec} hands out the object it is called on)`, { name, handed: true, closed: true }); return means('reason', `${head}${rest}`, { cause: HANDS, by: spec }); };
export const packageGives = (name, spec, rest) => means('reason', `what ${name}() of ${spec} gives back was not followed${rest}`, { cause: 'what a package gives back was not followed', by: spec });
// A reason that names a place or a function, and the same for many routes at once.
const reason = (text, cause, by = null) => means('reason', text, { cause, by });
export const byDefault = (app) => { const rest = 'has no error handler that was seen, so the message of an error that a route does not catch is sent to whoever asked'; return reason(`the Fastify app at ${app.file}:${app.line} ${rest}`, `the app ${rest}`); };
export const handedApp = (name) => reason(`${name}() adds it to an app it is given, and nothing in the project was found to call ${name}()`, 'a function adds it to an app it is given, and nothing was found to call that function');
export const hostTakes = (host, file, line) => { const rest = 'and whether each request is paid for, is not known'; return reason(`what ${host} does with what ${file}:${line} sends it, ${rest}`, `what ${host} does with what it is sent, ${rest}`); };
export const codeElsewhere = (name, file, line) => { const rest = 'could not be followed: its code is not in the project'; return reason(`what ${name}() does (${file}:${line}) ${rest}`, `what a call does ${rest}`); };
export const tooManyWays = (many) => { const said = (n) => `it reads or changes records in ${n} ways, one code path after another, and those were not gone through`; return reason(said(many.toLocaleString('en')), said('over a thousand')); };
export const ADDED_UNSEEN = 'the code that adds it was not reached';
export const addedUnseen = (file, line) => means('added-unseen', `(${file}:${line}): ${ADDED_UNSEEN}`, { file, line });
