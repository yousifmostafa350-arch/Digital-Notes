import { aiConfigured } from './config';
import { cloudAvailable, getClient } from './cloud';

export type AiTask = 'summarize' | 'keypoints' | 'explain' | 'flashcards' | 'quiz';
export type AiLanguage = 'en' | 'ar';

export interface AiRequest {
  task: AiTask;
  text: string;
  language: AiLanguage;
  concept?: string;
  count?: number;
}

export interface AiQuizQuestion { question: string; options: string[]; answer: string; explanation?: string }

export interface AiResult {
  task: AiTask;
  summary?: string;
  keyPoints?: string[];
  explanation?: string;
  examples?: string[];
  tips?: string[];
  cards?: { front: string; back: string }[];
  questions?: AiQuizQuestion[];
  model?: string;
}

export function aiUsable(): boolean {
  return cloudAvailable() && aiConfigured();
}

/**
 * Call the user's own Supabase Edge Function (`ai`). The provider API key lives only in the
 * function's server-side secrets; it is never shipped to the browser.
 */
export async function runAi(req: AiRequest): Promise<AiResult> {
  if (!cloudAvailable()) throw new Error('ai-not-configured');
  if (!aiConfigured()) throw new Error('ai-not-configured');
  const sb = getClient();
  const { data: sessionData } = await sb.auth.getSession();
  if (!sessionData.session) throw new Error('ai-sign-in');
  const { data, error } = await sb.functions.invoke('ai', { body: req });
  if (error) {
    let message = error.message || 'request failed';
    try {
      const ctx = (error as any).context;
      if (ctx && typeof ctx.json === 'function') {
        const body = await ctx.json();
        if (body?.error) message = body.error;
      }
    } catch { /* keep original message */ }
    if (/failed to send|fetch|404|not found/i.test(message)) {
      message = 'The AI function is not deployed or could not be reached. Run "supabase functions deploy ai" and try again.';
    }
    throw new Error(message);
  }
  if (!data || typeof data !== 'object') throw new Error('The AI function returned an empty response.');
  if ((data as any).error) throw new Error(String((data as any).error));
  return { ...(data as AiResult), task: req.task };
}

export function validateAiResult(res: AiResult): AiResult {
  const clean = (s: unknown) => (typeof s === 'string' ? s.trim() : '');
  const arr = (v: unknown) => (Array.isArray(v) ? v.map(x => clean(x)).filter(Boolean) : []);
  switch (res.task) {
    case 'summarize': return { task: res.task, summary: clean(res.summary), keyPoints: arr(res.keyPoints), model: res.model };
    case 'keypoints': return { task: res.task, keyPoints: arr(res.keyPoints), summary: clean(res.summary), model: res.model };
    case 'explain': return { task: res.task, explanation: clean(res.explanation), examples: arr(res.examples), tips: arr(res.tips), model: res.model };
    case 'flashcards': return {
      task: res.task, model: res.model,
      cards: Array.isArray(res.cards) ? res.cards.map(c => ({ front: clean(c?.front), back: clean(c?.back) })).filter(c => c.front && c.back) : [],
    };
    case 'quiz': return {
      task: res.task, model: res.model,
      questions: Array.isArray(res.questions) ? res.questions.map(q => ({
        question: clean(q?.question), options: arr(q?.options).slice(0, 6), answer: clean(q?.answer), explanation: clean(q?.explanation),
      })).filter(q => q.question && q.options.length >= 2 && q.answer) : [],
    };
  }
}
