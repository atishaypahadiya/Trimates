// Kerckhoffs fixture. Local only, never deployed, never installed.
// Refuses state-changing requests from other sites: Sec-Fetch-Site where the browser sends it, else the Origin.
export const sameOrigin = async (req, res, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const site = req.headers['sec-fetch-site'];
  const ok = site ? site === 'same-origin' : req.headers.origin === 'http://127.0.0.1:3000';
  if (!ok) return res.json(403, { error: 'cross-site request refused' });
  await next();
};
