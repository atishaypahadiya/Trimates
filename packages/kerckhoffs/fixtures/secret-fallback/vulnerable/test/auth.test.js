// Kerckhoffs fixture. Local only, never deployed, never installed.
const secret = process.env.JWT_SECRET || 'test-secret';
export default secret;
