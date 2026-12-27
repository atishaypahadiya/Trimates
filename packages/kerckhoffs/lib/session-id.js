// Whether a session's id is the visitor's own sign-in, or the id of a record
// that is called a session: a chat, a stream, a workout.

export const SESSION = /^(?:session|session_?id|sid)$/i;
// What a file that has the visitor's own session in hand reads it from.
const SIGNED_IN = /\bcookies?\b|\breq(?:uest)?\.session|\bget(?:Server)?Session\b|\bjwt\b|\bauth\s*\(|\b(?:sign|log)_?in(?:With\w*)?\s*\(|\bpassword\b|(?:express|iron)-session/i;
export const signsIn = (text) => SIGNED_IN.test(text);
export const MAY_BE_A_RECORD = 'nothing in this file reads a cookie or a sign-in, so it may be the id of a record that is called a session and opens nothing';
