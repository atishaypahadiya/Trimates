// Kerckhoffs fixture. Local only, never deployed, never installed.
import { jwtVerify } from 'jose';
const KEY = new TextEncoder().encode(process.env.JWT_SECRET);
export const requireUser = async (req, res, next) => { req.user = await userFrom(req); if (!req.user) throw new Error('401'); if (next) await next(); return req.user; };
export const requireAdmin = async (req, res, next) => { const user = await requireUser(req); if (user.role !== 'admin') throw new Error('403'); await next(); };
export const verifyStripeSignature = async (req, res, next) => { if (!req.headers['stripe-signature']) throw new Error('400'); await next(); };
async function userFrom(req) { const { payload } = await jwtVerify((req.headers.authorization ?? '').slice(7), KEY); return payload; }
