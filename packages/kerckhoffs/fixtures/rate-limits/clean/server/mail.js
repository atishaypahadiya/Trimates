// Kerckhoffs fixture. Local only, never deployed, never installed.
// Sends nothing: records the message.
export const sent = [];
export const transporter = { sendMail: async (m) => { sent.push(m); return { accepted: [m.to] }; } };
