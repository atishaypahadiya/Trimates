// Kerckhoffs fixture. Local only, never deployed, never installed.
// Sessions by cookie. Each fixture user's id is a fixed uuid.
const SESSIONS = { 'alice-session': { id: '00000000-0000-4000-8000-00000000a11c', role: 'customer' }, 'mallory-session': { id: '00000000-0000-4000-8000-0000000ba11e', role: 'customer' }, 'admin-session': { id: '00000000-0000-4000-8000-0000000ad414', role: 'admin' } };
export const sessionOf = (req) => SESSIONS[(req.headers.cookie ?? '').match(/(?:^|; )session=([^;]+)/)?.[1]] ?? null;
export const requireUser = async (req, res, next) => { req.user = sessionOf(req); if (!req.user) return res.json(401, { error: 'sign in' }); await next(); };
export const requireAdmin = async (req, res, next) => { req.user = sessionOf(req); if (req.user?.role !== 'admin') return res.json(403, { error: 'forbidden' }); await next(); };
export const requireRole = (role) => async (req, res, next) => { req.user = sessionOf(req); if (req.user?.role !== role) return res.json(403, { error: 'forbidden' }); await next(); };
