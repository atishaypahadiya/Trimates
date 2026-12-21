// Kerckhoffs fixture. Local only, never deployed, never installed.
import jwt from 'jsonwebtoken';
import { keyFor } from './keys.js';

const SECRET = process.env.JWT_SECRET;

export const requireUser = async (req, res, next) => {
  const token = (req.headers.authorization ?? '').replace(/^Bearer /, '');
  const claims = jwt.decode(token);
  if (!claims?.sub) return res.json(401, { error: 'sign in' });
  req.user = { id: claims.sub, role: claims.role };
  await next();
};

// Older pages still send the session as a cookie.
export function userFromCookie(req) {
  const cookieToken = (req.headers.cookie ?? '').match(/(?:^|; )session=([^;]+)/)?.[1] ?? '';
  const payload = JSON.parse(Buffer.from(cookieToken.split('.')[1], 'base64url').toString());
  return payload.sub;
}

export const refresh = async (req, res) => {
  const claims = jwt.verify(req.body.refreshToken, SECRET, { algorithms: ['HS256'], ignoreExpiration: true });
  res.json(200, { token: jwt.sign({ sub: claims.sub, role: claims.role }, SECRET, { algorithm: 'HS256', expiresIn: '15m' }) });
};

// Tokens from the identity provider: the header names the key.
export function verifyIdToken(idToken) {
  const { header } = jwt.decode(idToken, { complete: true });
  return jwt.verify(idToken, keyFor(header.kid), { algorithms: ['RS256'] });
}
export const verifyStaff = (staffToken) => jwt.verify(staffToken, SECRET, { algorithms: ['HS256'], maxAge: '15m' });
