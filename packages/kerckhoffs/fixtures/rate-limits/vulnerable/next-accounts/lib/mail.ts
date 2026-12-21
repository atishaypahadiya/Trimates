// Kerckhoffs fixture. Local only, never deployed, never installed.
// Shaped like an email API client, sending nothing.
export const mail = { emails: { async send(message: { to: string; subject: string; text: string }) { return { id: message.to }; } } };
