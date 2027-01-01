// Kerckhoffs fixture. Local only, never deployed, never installed.
import axios from 'axios';

export async function send(to, subject, body) {
  await axios.post('https://api.mail.example/v3/send', { to, subject, body }, { headers: { authorization: `Bearer ${process.env.MAIL_SECRET_KEY}` } });
}

export const quota = () => axios.get('https://api.mail.example/v3/quota', { headers: { authorization: `Bearer ${process.env.MAIL_SECRET_KEY}` } });

export async function sendReset(to, resetToken) {
  const link = `${process.env.APP_ORIGIN}/reset-password?token=${resetToken}`;
  await send(to, 'Reset your password', link);
}
