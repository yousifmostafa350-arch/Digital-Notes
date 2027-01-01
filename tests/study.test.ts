import { describe, expect, it } from 'vitest';
import { buildQuiz, extractCards, shuffle } from '../src/study';
import type { Flashcard } from '../src/types';
import { makeNb, makePage, stickyEl, textEl } from './helpers';

const card = (i: number, over: Partial<Flashcard> = {}): Flashcard => ({
  id: 'c' + i, front: `Question ${i}`, back: `Answer ${i}`, createdAt: i, ...over,
});

describe('shuffle', () => {
  it('returns a new array with the same items', () => {
    const src = [1, 2, 3, 4, 5];
    const out = shuffle(src, () => 0.42);
    expect(src).toEqual([1, 2, 3, 4, 5]);
    expect([...out].sort()).toEqual([...src].sort());
  });
});

describe('extractCards', () => {
  it('extracts "Term: definition", dash and equals patterns from typed notes', () => {
    const nb = makeNb({
      pages: [makePage({
        elements: [
          textEl({ text: 'Photosynthesis: process plants use to make food\nGravity - force of attraction\nSpeed = distance / time' }),
        ],
      })],
    });
    const cards = extractCards(nb);
    expect(cards).toEqual([
      { front: 'Photosynthesis', back: 'process plants use to make food' },
      { front: 'Gravity', back: 'force of attraction' },
      { front: 'Speed', back: 'distance / time' },
    ]);
  });

  it('extracts English and Arabic question/answer pairs', () => {
    const nb = makeNb({
      pages: [makePage({
        elements: [
          textEl({ text: 'Q: What is the capital of France?\nA: Paris\nس: ما عاصمة مصر؟\nج: القاهرة' }),
        ],
      })],
    });
    const cards = extractCards(nb);
    expect(cards).toContainEqual({ front: 'What is the capital of France?', back: 'Paris' });
    expect(cards).toContainEqual({ front: 'ما عاصمة مصر؟', back: 'القاهرة' });
  });

  it('turns a question line followed by an answer line into a card', () => {
    const nb = makeNb({
      pages: [makePage({ elements: [stickyEl({ text: 'Why is the sky blue?\nRayleigh scattering' })] })],
    });
    expect(extractCards(nb)).toEqual([{ front: 'Why is the sky blue?', back: 'Rayleigh scattering' }]);
  });

  it('ignores URLs, timestamps and duplicate fronts', () => {
    const nb = makeNb({
      pages: [makePage({
        elements: [
          textEl({ text: '10:30\nhttps://example.com/a:b\nNote: http://example.com\nAtom: smallest unit\nAtom: duplicate line' }),
        ],
      })],
    });
    const cards = extractCards(nb);
    expect(cards).toEqual([{ front: 'Atom', back: 'smallest unit' }]);
  });

  it('also reads note attachments and respects the limit', () => {
    const nb = makeNb({
      attachments: [{ id: 'a', kind: 'note', title: 'Notes', text: 'Alpha: first\nBeta: second\nGamma: third', createdAt: 1 }],
    });
    expect(extractCards(nb, 2)).toHaveLength(2);
    expect(extractCards(nb)[0]).toEqual({ front: 'Alpha', back: 'first' });
  });
});

describe('buildQuiz', () => {
  const cards = [card(1), card(2), card(3), card(4), card(5)];

  it('needs at least two cards with distinct answers', () => {
    expect(buildQuiz([])).toEqual([]);
    expect(buildQuiz([card(1)])).toEqual([]);
    expect(buildQuiz([card(1, { back: 'same' }), card(2, { back: 'same' })])).toEqual([]);
  });

  it('builds multiple-choice questions with the correct answer among the options', () => {
    const quiz = buildQuiz(cards, 4, () => 0.3);
    expect(quiz).toHaveLength(4);
    for (const q of quiz) {
      expect(q.options.length).toBeGreaterThanOrEqual(2);
      expect(q.options.length).toBeLessThanOrEqual(4);
      expect(q.options[q.answerIndex]).toBe(q.answer);
      expect(new Set(q.options).size).toBe(q.options.length);
      expect(q.prompt).toMatch(/^Question \d$/);
      expect(q.answer).toMatch(/^Answer \d$/);
    }
    expect(new Set(quiz.map(q => q.cardId)).size).toBe(4);
  });

  it('caps the number of questions at the deck size', () => {
    expect(buildQuiz(cards, 20, () => 0.5)).toHaveLength(5);
  });
});
