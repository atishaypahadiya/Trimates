// Whether a session's id is the visitor's own sign-in, or the id of a record
// that is called a session: a chat, a stream, a workout.

export const SESSION = /^(?:session|session_?id|sid)$/i;
// What a file that has the visitor's own session in hand reads it from.
const SIGNED_IN = /\bcookies?\b|\breq(?:uest)?\.session|\bget(?:Server)?Session\b|\bjwt\b|\bauth\s*\(|\b(?:sign|log)_?in(?:With\w*)?\s*\(|(?:express|iron)-session/i;
// Whether a name is given its value from one of those in this file, or is read from one where it stands.
export function fromSignIn(text, chain) {
  const names = chain.split('.').filter((n) => n !== 'this' && /^\w+$/.test(n));
  if (SIGNED_IN.test(chain)) return true;
  const lines = text.split('\n');
  const given = new RegExp(`(?:^|[^\\w.])(?:${names.join('|')})\\b[^=;]*=(?![=>])`);
  return names.length > 0 && lines.some((l, i) => given.test(l) && SIGNED_IN.test(lines.slice(i, i + 3).join('\n').split(';')[0]));
}
export const MAY_BE_A_RECORD = 'its name says session, and whether it signs somebody in, or is the id of a record that is called a session and opens nothing, was not worked out';
