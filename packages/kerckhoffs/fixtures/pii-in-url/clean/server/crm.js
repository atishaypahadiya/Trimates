// Kerckhoffs fixture. Local only, never deployed, never installed.
const CRM = 'https://crm.example/api';
export async function contact(user) {
  const r = await fetch(`${CRM}/contacts/search`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: user.email }) });
  return r.json();
}
export async function orders(status, page) {
  return fetch(`/api/orders?status=${status}&page=${page}`);
}
export function verifyLink(origin, user, token) {
  return `${origin}/verify-email?email=${encodeURIComponent(user.email)}&token=${token}`;
}
export const SUPPORT = 'mailto:help@shop.example?subject=Order';
