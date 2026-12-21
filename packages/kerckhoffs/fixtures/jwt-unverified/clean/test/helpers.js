// Kerckhoffs fixture. Local only, never deployed, never installed.
import jwt from 'jsonwebtoken';
export const tokenFor = (sub) => jwt.sign({ sub }, process.env.JWT_SECRET, { algorithm: 'HS256', expiresIn: '5m' });
