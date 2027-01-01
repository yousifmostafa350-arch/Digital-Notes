import { useEffect, useMemo, useState } from 'react';
import {
  Check, ChevronRight, CopyCheck, GraduationCap, Layers, Pencil, Play, Plus, RotateCcw, Shuffle, Sparkles, Trash2, X,
} from 'lucide-react';
import { useT } from '../../hooks';
import { useStore } from '../../store';
import { buildQuiz, extractCards, shuffle, type QuizQuestion } from '../../study';
import { uid } from '../../utils';
import type { Flashcard, Notebook } from '../../types';

interface StudyPanelProps {
  nb: Notebook;
  canEdit: boolean;
  mutate: (fn: (nb: Notebook) => void) => Promise<void> | void;
  /** Switch the panel to the given tab (used by the AI panel after adding cards). */
  initialTab?: StudyTab;
  onTabChange?: (tab: StudyTab) => void;
}

export type StudyTab = 'cards' | 'study' | 'quiz';

export function StudyPanel({ nb, canEdit, mutate, initialTab = 'cards', onTabChange }: StudyPanelProps) {
  const t = useT();
  const toast = useStore(s => s.toast);
  const [tab, setTabState] = useState<StudyTab>(initialTab);
  const setTab = (next: StudyTab) => { setTabState(next); onTabChange?.(next); };

  const cards: Flashcard[] = useMemo(() => nb.cards || [], [nb.cards]);
  const [front, setFront] = useState('');
  const [back, setBack] = useState('');
  const [editId, setEditId] = useState<string | null>(null);
  const [editFront, setEditFront] = useState('');
  const [editBack, setEditBack] = useState('');
  const [confirmId, setConfirmId] = useState<string | null>(null);

  // ---------------------------------------------------------------- studying
  const [session, setSession] = useState<{ queue: string[]; index: number; flipped: boolean; known: string[] } | null>(null);
  const [onlyUnknown, setOnlyUnknown] = useState<string[] | null>(null);

  const startSession = (deck: Flashcard[], mode: 'all' | 'unknown' = 'all') => {
    const list = mode === 'unknown' && onlyUnknown ? deck.filter(c => onlyUnknown.includes(c.id)) : deck;
    if (!list.length) return;
    setOnlyUnknown(mode === 'unknown' ? list.map(c => c.id) : null);
    setSession({ queue: list.map(c => c.id), index: 0, flipped: false, known: [] });
  };

  // ---------------------------------------------------------------- quiz
  const [quiz, setQuiz] = useState<QuizQuestion[] | null>(null);
  const [qIndex, setQIndex] = useState(0);
  const [picked, setPicked] = useState<number | null>(null);
  const [score, setScore] = useState(0);
  const [quizDone, setQuizDone] = useState(false);

  const startQuiz = () => {
    const qs = buildQuiz(cards, 10);
    if (!qs.length) { toast('info', t('cardsNeedTwo')); return; }
    setQuiz(qs); setQIndex(0); setPicked(null); setScore(0); setQuizDone(false);
  };

  // Reset quiz/study when the underlying deck changes substantially.
  useEffect(() => {
    setSession(null);
  }, [nb.id]);
  // If cards are deleted while a session runs, restart it cleanly.
  const cardIds = cards.map(c => c.id).join(',');
  useEffect(() => {
    setSession(s => {
      if (!s) return s;
      const valid = new Set(cardIds.split(',').filter(Boolean));
      return s.queue.every(id => valid.has(id)) ? s : null;
    });
  }, [cardIds]);

  const addCard = async () => {
    const f = front.trim(), b = back.trim();
    if (!f || !b) return;
    const card: Flashcard = { id: uid(), front: f.slice(0, 300), back: b.slice(0, 600), createdAt: Date.now() };
    await mutate(n => { n.cards = [...(n.cards || []), card]; });
    setFront(''); setBack('');
  };

  const saveEdit = async () => {
    if (!editId) return;
    const f = editFront.trim(), b = editBack.trim();
    if (!f || !b) return;
    await mutate(n => {
      const c = (n.cards || []).find(x => x.id === editId);
      if (c) { c.front = f.slice(0, 300); c.back = b.slice(0, 600); }
    });
    setEditId(null);
  };

  const removeCard = async (id: string) => {
    await mutate(n => { n.cards = (n.cards || []).filter(c => c.id !== id); });
    setConfirmId(null);
  };

  const markKnown = async (id: string, known: boolean) => {
    await mutate(n => { const c = (n.cards || []).find(x => x.id === id); if (c) c.known = known; });
  };

  const extract = async () => {
    const found = extractCards(nb, 60);
    if (!found.length) { toast('info', t('cardsExtractNone')); return; }
    const existing = new Set(cards.map(c => c.front.trim().toLowerCase()));
    const fresh = found.filter(c => !existing.has(c.front.trim().toLowerCase()));
    if (!fresh.length) { toast('info', t('cardsExtractNone')); return; }
    const now = Date.now();
    await mutate(n => {
      n.cards = [...(n.cards || []), ...fresh.map((c, i) => ({ id: uid(), front: c.front, back: c.back, createdAt: now + i }))];
    });
    toast('success', t('cardsExtracted', { count: fresh.length }));
  };

  // ---------------------------------------------------------------- cards tab
  const cardsTab = (
    <>
      {cards.length === 0 && (
        <div className="panel-empty small"><Layers size={26} /><p>{t('cardsEmpty')}</p></div>
      )}
      {cards.length > 0 && (
        <ul className="card-list">
          {cards.map(card => (
            <li key={card.id} className="card-row" data-testid="card-row">
              {editId === card.id ? (
                <div className="card-edit">
                  <input className="input input-sm" value={editFront} onChange={e => setEditFront(e.target.value)} placeholder={t('cardFront')} aria-label={t('cardFront')} />
                  <textarea className="input input-sm textarea" rows={2} value={editBack} onChange={e => setEditBack(e.target.value)} placeholder={t('cardBack')} aria-label={t('cardBack')} />
                  <div className="inline-actions">
                    <button type="button" className="btn btn-primary btn-xs" onClick={() => void saveEdit()} disabled={!editFront.trim() || !editBack.trim()}>{t('save')}</button>
                    <button type="button" className="btn btn-ghost btn-xs" onClick={() => setEditId(null)}>{t('cancel')}</button>
                  </div>
                </div>
              ) : (
                <>
                  <div className="card-row-text">
                    <strong>{card.front}</strong>
                    <span>{card.back}</span>
                  </div>
                  <div className="card-row-actions">
                    {card.known && <span className="card-known" title={t('studyKnown')}><Check size={13} /></span>}
                    <button type="button" className="icon-btn sm" onClick={() => { setEditId(card.id); setEditFront(card.front); setEditBack(card.back); setConfirmId(null); }} aria-label={t('cardEdit')} title={t('cardEdit')}><Pencil size={14} /></button>
                    {confirmId === card.id ? (
                      <span className="confirm-inline">
                        <button type="button" className="btn btn-danger btn-xs" onClick={() => void removeCard(card.id)}>{t('confirm')}</button>
                        <button type="button" className="btn btn-ghost btn-xs" onClick={() => setConfirmId(null)}>{t('cancel')}</button>
                      </span>
                    ) : (
                      <button type="button" className="icon-btn sm danger" onClick={() => setConfirmId(card.id)} aria-label={t('cardDelete')} title={t('cardDelete')}><Trash2 size={14} /></button>
                    )}
                  </div>
                </>
              )}
            </li>
          ))}
        </ul>
      )}

      {canEdit && (
        <div className="card-add-form">
          <h4 className="panel-subhead">{t('cardAdd')}</h4>
          <div className="field">
            <label htmlFor="card-front">{t('cardFront')}</label>
            <input id="card-front" className="input input-sm" value={front} maxLength={300} onChange={e => setFront(e.target.value)} placeholder={t('cardFront')} data-testid="card-front" />
          </div>
          <div className="field">
            <label htmlFor="card-back">{t('cardBack')}</label>
            <textarea id="card-back" className="input input-sm textarea" rows={2} value={back} maxLength={600} onChange={e => setBack(e.target.value)} placeholder={t('cardBack')} data-testid="card-back" />
          </div>
          <div className="inline-actions">
            <button type="button" className="btn btn-primary btn-sm" onClick={() => void addCard()} disabled={!front.trim() || !back.trim()} data-testid="card-save"><Plus size={15} />{t('cardSave')}</button>
            <button type="button" className="btn btn-soft btn-sm" onClick={() => void extract()} data-testid="card-extract"><Sparkles size={15} />{t('cardExtract')}</button>
          </div>
        </div>
      )}
    </>
  );

  // ---------------------------------------------------------------- study tab
  let studyBody;
  if (cards.length === 0) {
    studyBody = <div className="panel-empty small"><GraduationCap size={28} /><p>{t('cardsNeedOne')}</p><button type="button" className="btn btn-soft btn-sm" onClick={() => setTab('cards')}><Plus size={15} />{t('cardAdd')}</button></div>;
  } else if (!session) {
    const knownCount = cards.filter(c => c.known).length;
    studyBody = (
      <div className="study-intro">
        <div className="study-stat"><GraduationCap size={22} /><strong>{cards.length}</strong><span>{t('tabCards')}</span></div>
        <p className="hint">{t('studyFlipHint')}</p>
        <button type="button" className="btn btn-primary btn-block" onClick={() => startSession(cards, 'all')} data-testid="study-start"><Play size={16} />{t('studyStart')}</button>
        <div className="inline-actions center">
          <button type="button" className="btn btn-soft btn-sm" onClick={() => startSession(shuffle(cards), 'all')}><Shuffle size={15} />{t('studyShuffle')}</button>
          {knownCount > 0 && (
            <button type="button" className="btn btn-soft btn-sm" onClick={() => startSession(cards, 'all')}><RotateCcw size={15} />{t('studyRestart')}</button>
          )}
        </div>
      </div>
    );
  } else {
    const finished = session.index >= session.queue.length;
    if (finished) {
      const remaining = onlyUnknown ? onlyUnknown : [];
      studyBody = (
        <div className="study-done" data-testid="study-done">
          <div className="study-done-art"><Check size={28} /></div>
          <h4>{t('studyDoneTitle')}</h4>
          <p>{t('studyDoneBody', { known: session.known.length, total: session.queue.length })}</p>
          <button type="button" className="btn btn-primary btn-block" onClick={() => startSession(cards, 'all')}><RotateCcw size={16} />{t('studyRestart')}</button>
          {remaining.length > 0 && (
            <button type="button" className="btn btn-soft btn-block" onClick={() => startSession(cards, 'unknown')}>
              <GraduationCap size={16} />{t('studyReviewUnknown', { count: remaining.length })}
            </button>
          )}
        </div>
      );
    } else {
      const cardId = session.queue[session.index];
      const card = cards.find(c => c.id === cardId);
      if (!card) {
        studyBody = <div className="panel-empty small"><p>{t('cardsNeedOne')}</p></div>;
      } else {
        studyBody = (
          <div className="study-run">
            <div className="study-progress-row">
              <span data-testid="study-progress">{t('studyProgress', { current: session.index + 1, total: session.queue.length })}</span>
              <div className="job-progress"><div className="job-progress-fill" style={{ width: `${Math.round((session.index / session.queue.length) * 100)}%` }} /></div>
            </div>
            <button
              type="button"
              className={`flashcard ${session.flipped ? 'is-flipped' : ''}`}
              onClick={() => setSession(s => (s ? { ...s, flipped: !s.flipped } : s))}
              aria-label={session.flipped ? t('cardBack') : t('studyFlipHint')}
              data-testid="flashcard"
            >
              <span className="flashcard-side">{session.flipped ? t('cardBack') : t('cardFront')}</span>
              <strong>{session.flipped ? card.back : card.front}</strong>
              <em>{session.flipped ? '' : t('studyFlipHint')}</em>
            </button>
            {session.flipped ? (
              <div className="study-actions">
                <button type="button" className="btn btn-soft btn-block" onClick={() => { void markKnown(card.id, false); setSession(s => (s ? { ...s, index: s.index + 1, flipped: false } : s)); }} data-testid="study-again">
                  <RotateCcw size={16} />{t('studyAgain')}
                </button>
                <button type="button" className="btn btn-primary btn-block" onClick={() => { void markKnown(card.id, true); setSession(s => (s ? { ...s, index: s.index + 1, flipped: false, known: [...s.known, card.id] } : s)); }} data-testid="study-known">
                  <Check size={16} />{t('studyKnown')}
                </button>
              </div>
            ) : (
              <button type="button" className="btn btn-primary btn-block" onClick={() => setSession(s => (s ? { ...s, flipped: true } : s))} data-testid="study-flip">
                {t('studyFlipHint')}
              </button>
            )}
          </div>
        );
      }
    }
  }

  // ---------------------------------------------------------------- quiz tab
  let quizBody;
  if (cards.length < 2) {
    quizBody = <div className="panel-empty small"><CopyCheck size={28} /><p>{t('cardsNeedTwo')}</p><button type="button" className="btn btn-soft btn-sm" onClick={() => setTab('cards')}><Plus size={15} />{t('cardAdd')}</button></div>;
  } else if (!quiz) {
    quizBody = (
      <div className="study-intro">
        <div className="study-stat"><CopyCheck size={22} /><strong>{Math.min(10, cards.length)}</strong><span>{t('tabQuiz')}</span></div>
        <p className="hint">{t('quizTypeAnswer')}</p>
        <button type="button" className="btn btn-primary btn-block" onClick={startQuiz} data-testid="quiz-start"><Play size={16} />{t('quizStart')}</button>
      </div>
    );
  } else if (quizDone) {
    const total = quiz.length;
    quizBody = (
      <div className="study-done" data-testid="quiz-done">
        <div className="study-done-art"><CopyCheck size={28} /></div>
        <h4>{t('quizDone')}</h4>
        <p className="quiz-final" data-testid="quiz-final">{t('quizScore', { score, total })}</p>
        <button type="button" className="btn btn-primary btn-block" onClick={startQuiz}><RotateCcw size={16} />{t('quizPlayAgain')}</button>
        <button type="button" className="btn btn-ghost btn-block" onClick={() => setQuiz(null)}>{t('back')}</button>
      </div>
    );
  } else {
    const q = quiz[qIndex];
    const answered = picked !== null;
    quizBody = (
      <div className="quiz-run" data-testid="quiz-run">
        <div className="study-progress-row">
          <span>{t('quizQuestion', { current: qIndex + 1, total: quiz.length })}</span>
          <span className="quiz-score-pill">{t('quizScore', { score, total: quiz.length })}</span>
        </div>
        <h4 className="quiz-prompt">{q.prompt}</h4>
        <div className="quiz-options">
          {q.options.map((opt, i) => {
            const isAnswer = i === q.answerIndex;
            const isPicked = picked === i;
            const cls = answered ? (isAnswer ? 'is-correct' : isPicked ? 'is-wrong' : 'is-dim') : '';
            return (
              <button
                key={i}
                type="button"
                className={`quiz-option ${cls}`}
                disabled={answered}
                onClick={() => {
                  setPicked(i);
                  if (isAnswer) setScore(s => s + 1);
                }}
                data-testid="quiz-option"
              >
                <span className="quiz-letter">{String.fromCharCode(65 + i)}</span>
                <span>{opt}</span>
              </button>
            );
          })}
        </div>
        {answered && (
          <div className={`quiz-feedback ${picked === q.answerIndex ? 'ok' : 'bad'}`} role="status" data-testid="quiz-feedback">
            {picked === q.answerIndex ? <Check size={16} /> : <X size={16} />}
            <span>{picked === q.answerIndex ? t('quizCorrect') : t('quizWrong', { answer: q.answer })}</span>
          </div>
        )}
        <button
          type="button"
          className="btn btn-primary btn-block"
          disabled={!answered}
          onClick={() => {
            if (qIndex + 1 >= quiz.length) setQuizDone(true);
            else { setQIndex(i => i + 1); setPicked(null); }
          }}
          data-testid="quiz-next"
        >
          {qIndex + 1 >= quiz.length ? t('quizFinish') : t('quizNext')}
          <ChevronRight size={16} className="rtl-flip" />
        </button>
      </div>
    );
  }

  return (
    <div className="panel-pad">
      <div className="seg seg-3 study-tabs" role="tablist" aria-label={t('studyPanelTitle')}>
        <button type="button" role="tab" aria-selected={tab === 'cards'} className={`seg-btn ${tab === 'cards' ? 'is-active' : ''}`} onClick={() => setTab('cards')} data-testid="tab-cards"><Layers size={15} /><span>{t('tabCards')}</span></button>
        <button type="button" role="tab" aria-selected={tab === 'study'} className={`seg-btn ${tab === 'study' ? 'is-active' : ''}`} onClick={() => setTab('study')} data-testid="tab-study"><GraduationCap size={15} /><span>{t('tabStudy')}</span></button>
        <button type="button" role="tab" aria-selected={tab === 'quiz'} className={`seg-btn ${tab === 'quiz' ? 'is-active' : ''}`} onClick={() => setTab('quiz')} data-testid="tab-quiz"><CopyCheck size={15} /><span>{t('tabQuiz')}</span></button>
      </div>
      {tab === 'cards' && cardsTab}
      {tab === 'study' && studyBody}
      {tab === 'quiz' && quizBody}
    </div>
  );
}
