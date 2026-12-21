'use server';

import { auth } from '@/lib/auth';
import { generateText, summaryModel } from '@/lib/ai';


export async function summarize(formData: FormData) {
  const session = await auth();
  if (!session) throw new Error('sign in');
  const prompt = `Summarize:\n${String(formData.get('note'))}`;
  const { text } = await generateText({ model: summaryModel, prompt });
  return text;
}
