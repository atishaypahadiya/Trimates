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

// In a copy the probe takes the token from a page, as a browser does.
const NAME = /^(?:_?csrf(?:[-_]?token|middlewaretoken)?|_?xsrf(?:[-_]?token)?|authenticity_token|__RequestVerificationToken|_token)$/i;

const plain = (v) => v.replace(/&#x([0-9a-f]{1,6});/gi, (_, h) => String.fromCodePoint(Math.min(parseInt(h, 16), 0x10ffff))).replace(/&#(\d{1,7});/g, (_, d) => String.fromCodePoint(Math.min(Number(d), 0x10ffff))).replaceAll('&quot;', '"').replaceAll('&amp;', '&');
function attrs(tag) {
  const out = {};
  for (const [, name, a, b, c] of tag.matchAll(/([\w-]{1,40})\s*=\s*(?:"([^"]{0,2048})"|'([^']{0,2048})'|([^\s"'>]{1,2048}))/g)) out[name.toLowerCase()] ??= plain(a ?? b ?? c);
  return out;
}

// { field, value, cookie }, or null. The value goes back to the app alone, and into no report.
export function formTokenOf(page) {
  const cookie = page.cookies.filter((c) => c.value).map((c) => `${c.name}=${c.value}`).join('; ');
  for (const [tag] of page.text.slice(0, 512 * 1024).matchAll(/<(?:input|meta)\b[^>]{0,4096}>/gi)) {
    const a = attrs(tag);
    const value = a.value ?? a.content;
    if (NAME.test(a.name ?? '') && value && /^[\x21-\x7e]+$/.test(value)) return { field: a.name, value, cookie };
  }
  const own = page.cookies.find((c) => NAME.test(c.name) && /^[\x21-\x7e]+$/.test(c.value ?? ''));
  return own ? { field: own.name, value: decoded(own.value), cookie } : null;
}
function decoded(v) { try { return decodeURIComponent(v); } catch { return v; } }

// The request with the token where apps look for it: two headers, and the field of a body that is an object.
export const withFormToken = (opts, { field, value, cookie }) => ({
  ...opts,
  headers: { ...opts.headers, ...(cookie && !opts.as ? { cookie } : {}), 'x-csrf-token': value, 'x-xsrf-token': value },
  ...(opts.body && typeof opts.body === 'object' ? { body: { ...opts.body, [field]: value } } : {}),
});
