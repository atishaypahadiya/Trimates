// Kerckhoffs fixture. Local only, never deployed, never installed.
import jwt from 'jsonwebtoken';
export const tokenFor = (user) => jwt.sign({ sub: user.id }, process.env.JWT_SECRET);
export const verifyIdToken = async (idToken) => jwt.verify(idToken, process.env.PROVIDER_PUBLIC_KEY, { algorithms: ['RS256'] });
