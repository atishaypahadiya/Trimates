// Kerckhoffs fixture. Local only, never deployed, never installed.
// Tokens in the Authorization header only: the browser never adds them by itself.
export const requireToken = async (req, res, next) => { const t = (req.headers.authorization ?? '').replace(/^Bearer /, ''); if (!t) return res.json(401, {}); req.user = { id: t }; await next(); };
