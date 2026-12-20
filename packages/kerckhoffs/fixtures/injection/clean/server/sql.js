// Kerckhoffs fixture. Local only, never deployed, never installed.
// A tagged template that keeps values apart from the text, as postgres.js and slonik do.
export const sql = (strings, ...values) => ({ text: strings.reduce((a, s, i) => a + '$' + i + s), values });
