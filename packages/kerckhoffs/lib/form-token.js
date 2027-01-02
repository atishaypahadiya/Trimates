// An app may guard its forms with a token, and turns a request without one
// away before it looks at who asks. Such a refusal says nothing of the route.

const REFUSES = new Set([400, 401, 403, 419, 422]);
// A verification token alone may be the one that confirms an e-mail address.
const TOKEN = '(?:csrf|xsrf|(?:request|site)[ _-]?forgery|anti-?forgery|(?:form|request[ _-]?verification|authenticity)[ _-]?token)';
const WRONG = '(?:invalid|missing|mismatch|bad|expired|fail(?:ed|ure)|incorrect|required|not (?:set|valid|found|provided|present)|does ?n[o\']t match)';
// Within one sentence: what is wrong beside another thing says nothing of the token.
const SAYS = new RegExp(`${TOKEN}[^.!?;\\n]{0,40}${WRONG}|${WRONG}[^.!?;\\n]{0,20}${TOKEN}|EBADCSRFTOKEN`, 'i');

// What an answer says, piece by piece. A token it hands out is no statement, whatever stands in it.
function* statements(value, name = '') {
  if (typeof value === 'string') { if (!/csrf|xsrf|token/i.test(name)) yield value; } else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) yield* statements(v, Array.isArray(value) ? name : k);
}
function said(text) {
  try { return [...statements(JSON.parse(text))]; } catch { /* a page or plain text */ }
  return text.replace(/<(script|style)\b[\s\S]*?(?:<\/\1\s*>|$)/gi, '<>').split(/<[^>]*>/);
}

// Whether an answer says that the request was turned away for want of it.
export const lacksFormToken = (res) => REFUSES.has(res.status) && said(res.text.slice(0, 65536)).some((s) => SAYS.test(s));
