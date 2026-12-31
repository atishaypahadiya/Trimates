import { randomBytes } from 'node:crypto';

export const fail = (status, error) => { throw Object.assign(new Error(error), { status }); };
export const code = () => randomBytes(16).toString('hex');
export const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

const by = (who) => (send, json, keep) => ({ by: who, send, json, keep });
export const [A, B, nobody] = ['A', 'B', 'nobody'].map(by);
const ASKED = { reaches: ['own', 'other'], tells: ['known', 'unknown', 'right'], limit: ['wrong', 'right', 'round', 'other'], breaks: ['plain', 'odd', 'still'], shows: ['step'], keeps: ['read', 'opens'] };
// A step named after what is asked of it is asked that.
export const part = (kind, steps, ask) => ({ kind, steps: Object.entries(steps).map(([id, s]) => ({ id, ...s })), ask: { ...Object.fromEntries(ASKED[kind].filter((k) => steps[k]).map((k) => [k, k])), ...ask } });
export const PEOPLE = { signUp: { send: 'POST /signup', json: { email: '{me.email}', password: '{me.password}', name: '{me.name}' } }, signIn: { send: 'POST /login', json: { email: '{me.email}', password: '{me.password}' } } };

// Every trap's routes, with sign-up and sign-in where it has none of its own.
export function routesOf(trap, closed = false) {
  const users = [];
  const sessions = new Map();
  const open = (user) => { const token = code(); sessions.set(token, user); return [200, { token }]; };
  const known = ({ email, password }) => users.find((u) => u.email === email && u.password === password);
  const routes = {
    'POST /signup': ({ body: { email, password, name } }) => {
      if (!email || !password) fail(400, 'email and password are required');
      if (users.some((u) => u.email === email)) fail(409, 'taken');
      users.push({ id: users.length + 1, email, password, name });
      return [201, { ok: true }];
    },
    'POST /login': ({ body }) => open(known(body) ?? fail(401, 'wrong email or password')),
    ...trap.app({ users, open, known, closed }),
  };
  return { routes, sessions };
}
