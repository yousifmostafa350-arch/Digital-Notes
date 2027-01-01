import { describe, expect, it } from 'vitest';
import { validateAiResult, type AiResult } from '../src/ai';

describe('validateAiResult', () => {
  it('cleans summaries and drops empty key points', () => {
    const res = validateAiResult({
      task: 'summarize', summary: '  Short summary  ', keyPoints: [' one ', '', '  ', 'two', 42 as any], model: 'gpt-test',
    });
    expect(res).toEqual({ task: 'summarize', summary: 'Short summary', keyPoints: ['one', 'two'], model: 'gpt-test' });
  });

  it('cleans key points and explanations', () => {
    expect(validateAiResult({ task: 'keypoints', keyPoints: ['a', ' '], summary: ' s ' })).toEqual({ task: 'keypoints', keyPoints: ['a'], summary: 's', model: undefined });
    expect(validateAiResult({ task: 'explain', explanation: ' why ', examples: ['ex'], tips: [null as any, 'tip'] }))
      .toEqual({ task: 'explain', explanation: 'why', examples: ['ex'], tips: ['tip'], model: undefined });
  });

  it('keeps only complete flashcards', () => {
    const res = validateAiResult({
      task: 'flashcards',
      cards: [{ front: ' Q ', back: ' A ' }, { front: 'only front', back: '  ' }, { front: '', back: 'x' }],
      model: 'm',
    });
    expect(res).toEqual({ task: 'flashcards', model: 'm', cards: [{ front: 'Q', back: 'A' }] });
  });

  it('keeps only well-formed quiz questions and limits options', () => {
    const res = validateAiResult({
      task: 'quiz',
      questions: [
        { question: 'Q1', options: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'], answer: 'a', explanation: ' because ' },
        { question: 'Q2', options: ['only one'], answer: 'only one' },
        { question: '', options: ['a', 'b'], answer: 'a' },
        { question: 'Q3', options: ['a', 'b'], answer: '' },
      ],
      model: 'm',
    });
    expect(res.task).toBe('quiz');
    const qs = (res as unknown as { questions: Extract<AiResult, { task: 'quiz' }>['questions'] }).questions!;
    expect(qs).toHaveLength(1);
    expect(qs[0]).toEqual({ question: 'Q1', options: ['a', 'b', 'c', 'd', 'e', 'f'], answer: 'a', explanation: 'because' });
  });

  it('returns empty collections for malformed payloads', () => {
    expect(validateAiResult({ task: 'flashcards', cards: 'nope' as any })).toEqual({ task: 'flashcards', model: undefined, cards: [] });
    expect(validateAiResult({ task: 'quiz', questions: null as any })).toEqual({ task: 'quiz', model: undefined, questions: [] });
  });
});
