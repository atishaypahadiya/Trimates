// An app may guard its forms with a token, and turns a request without one
// away before it looks at who asks. Such a refusal says nothing of the route.

const LACKS = /csrf|xsrf|(?:request|site)[ _-]?forgery|(?:invalid|missing|bad|expired)[ _-](?:form|verification|authenticity)[ _-]token/i;
const REFUSES = new Set([400, 401, 403, 419, 422]);

// Whether an answer says that the request was turned away for want of it.
export const lacksFormToken = (res) => REFUSES.has(res.status) && LACKS.test(res.text.slice(0, 4096));
