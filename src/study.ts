import type { Flashcard, Notebook } from './types';
import { uid } from './utils';

export function shuffle<T>(items: T[], rng: () => number = Math.random): T[] {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function cleanLine(s: string): string {
  return s.replace(/^[\s•\-*–—]+/, '').replace(/\s+/g, ' ').trim();
}

function collectLines(nb: Notebook): string[] {
  const lines: string[] = [];
  for (const page of nb.pages) {
    for (const el of page.elements) {
      if (el.kind === 'text' || el.kind === 'sticky') {
        for (const line of el.text.split(/\r?\n/)) lines.push(line.trim());
      }
    }
  }
  for (const a of nb.attachments) {
    if (a.kind === 'note' && a.text) for (const line of a.text.split(/\r?\n/)) lines.push(line.trim());
  }
  return lines;
}

/**
 * Local, deterministic flashcard extraction from typed notes.
 * Recognises:
 *  - "Term: definition", "Term - definition", "Term = definition" (also Arabic colon)
 *  - "Q: question" followed by "A: answer" (or "س:" / "ج:")
 *  - question lines ending in "?" / "؟" followed by an answer line
 */
export function extractCards(nb: Notebook, limit = 40): { front: string; back: string }[] {
  const lines = collectLines(nb);
  const out: { front: string; back: string }[] = [];
  const seen = new Set<string>();
  const push = (front: string, back: string) => {
    const f = cleanLine(front), b = cleanLine(back);
    if (f.length < 2 || b.length < 1 || f.length > 140 || b.length > 320) return;
    if (f.toLowerCase() === b.toLowerCase()) return;
    const key = f.toLowerCase();
    if (seen.has(key) || out.length >= limit) return;
    seen.add(key);
    out.push({ front: f, back: b });
  };
  const isQuestion = (s: string) => /[?؟]\s*$/.test(s) || /^(q|question|س|سؤال)\s*[:：]/i.test(s);
  const stripPrefix = (s: string) => cleanLine(s.replace(/^(q|a|question|answer|س|ج|سؤال|جواب)\s*[:：]\s*/i, ''));

  for (let i = 0; i < lines.length; i++) {
    const line = cleanLine(lines[i]);
    if (line.length < 3) continue;
    // Q/A pairs
    if (/^(q|question|س|سؤال)\s*[:：]/i.test(line) && /^(a|answer|ج|جواب)\s*[:：]/i.test(cleanLine(lines[i + 1] || ''))) {
      push(stripPrefix(line), stripPrefix(cleanLine(lines[i + 1])));
      i++;
      continue;
    }
    // Question mark line followed by an answer line
    if (/[?؟]\s*$/.test(line) && !/^https?:/i.test(line)) {
      const next = cleanLine(lines[i + 1] || '');
      if (next && !isQuestion(next) && !next.startsWith('#') && next.length >= 2) {
        push(line, next);
        i++;
        continue;
      }
    }
    // "Term: definition" / "Term - definition" / "Term = definition"
    const m = line.match(/^([^:：=]{2,80}?)\s*(?::|：|=|\s[—–]\s|\s-\s)\s*(.{2,300})$/);
    if (m) {
      const front = m[1].trim();
      const back = m[2].trim();
      if (/^https?$/i.test(front) || /^(https?:\/\/|www\.)/i.test(line)) continue; // URLs and "Note: http..."
      if (/^(https?:\/\/|www\.)\S+$/i.test(back)) continue; // a bare link is not a useful answer
      if (/^\d{1,2}$/.test(front)) continue; // time stamps like "10:30"
      if (front.includes('://')) continue;
      push(front, back);
    }
  }
  return out;
}

export interface QuizQuestion {
  id: string;
  cardId: string;
  prompt: string;
  options: string[];
  answerIndex: number;
  answer: string;
}

/**
 * Build a multiple-choice quiz from flashcards. Distractors are the backs of other cards.
 * Returns an empty array when there are fewer than two usable cards or no distinct answers.
 */
export function buildQuiz(cards: Flashcard[], count = 10, rng: () => number = Math.random): QuizQuestion[] {
  const usable = cards.filter(c => c.front.trim() && c.back.trim());
  if (usable.length < 2) return [];
  const backs = [...new Set(usable.map(c => c.back.trim()))];
  if (backs.length < 2) return [];
  const picked = shuffle(usable, rng).slice(0, Math.max(1, count));
  const questions: QuizQuestion[] = [];
  for (const card of picked) {
    const answer = card.back.trim();
    const others = shuffle(backs.filter(b => b !== answer), rng);
    const distractors = others.slice(0, 3);
    const options = shuffle([answer, ...distractors], rng);
    questions.push({
      id: uid(), cardId: card.id, prompt: card.front.trim(), options,
      answerIndex: options.indexOf(answer), answer,
    });
  }
  return questions;
}
