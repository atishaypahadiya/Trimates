'use server';

import { auth } from '@/lib/auth';
import { generateText, summaryModel } from '@/lib/ai';
import { summaryLimit } from '@/lib/ratelimit';

export async function summarize(formData: FormData) {
  const session = await auth();
  if (!session) throw new Error('sign in');
  const prompt = `Summarize:\n${String(formData.get('note'))}`;
  const { text } = (await summaryLimit.limit(session.user.id)).success ? await generateText({ model: summaryModel, prompt }) : { text: '' };
  return text;
}
