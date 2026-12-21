// Kerckhoffs fixture. Local only, never deployed, never installed.
import { lookup } from 'node:dns/promises';
// Private, loopback, link-local and metadata ranges, IPv4 and IPv6.
export const isPrivate = (a) => /^(?:10\.|127\.|169\.254\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|0\.|::1$|f[cd]|fe80)/i.test(a);
export { lookup };
