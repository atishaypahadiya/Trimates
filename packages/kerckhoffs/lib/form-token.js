// A page's forms may carry a token against forged requests, and an app that
// asks for it turns a request without one away before it looks at who asks.
// A browser takes the token from a page, and so does the probe of a copy.

const NAME = /^(?:_?csrf(?:[-_]?token|middlewaretoken)?|_?xsrf(?:[-_]?token)?|authenticity_token|__RequestVerificationToken|_token)$/i;
const LACKS = /csrf|xsrf|(?:request|site)[ _-]?forgery|(?:invalid|missing|bad|expired)[ _-](?:form|verification|authenticity)[ _-]token/i;
const REFUSES = new Set([400, 401, 403, 419, 422]);

// Whether an answer says that the request was turned away for want of it.
export const lacksFormToken = (res) => REFUSES.has(res.status) && LACKS.test(res.text.slice(0, 4096));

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
