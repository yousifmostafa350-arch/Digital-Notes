import { useMemo, useState } from 'react';
import {
  AlertTriangle, Check, ChevronRight, CloudOff, Layers, Loader2, LogIn, Sparkles, Wand2, X,
} from 'lucide-react';
import { useT } from '../../hooks';
import { useStore } from '../../store';
import { aiUsable, runAi, validateAiResult, type AiLanguage, type AiResult, type AiTask } from '../../ai';
import { cloudAvailable } from '../../cloud';
import { extractNotebookText } from '../../search';
import { uid } from '../../utils';
import type { Notebook } from '../../types';

interface AiPanelProps {
  nb: Notebook;
  pageIndex: number;
  canEdit: boolean;
  mutate: (fn: (nb: Notebook) => void) => Promise<void> | void;
  onOpenStudy: () => void;
}

const TASKS: { id: AiTask; label: 'aiTaskSummarize' | 'aiTaskKeyPoints' | 'aiTaskExplain' | 'aiTaskFlashcards' | 'aiTaskQuiz' }[] = [
  { id: 'summarize', label: 'aiTaskSummarize' },
  { id: 'keypoints', label: 'aiTaskKeyPoints' },
  { id: 'explain', label: 'aiTaskExplain' },
  { id: 'flashcards', label: 'aiTaskFlashcards' },
  { id: 'quiz', label: 'aiTaskQuiz' },
];

export function AiPanel({ nb, pageIndex, canEdit, mutate, onOpenStudy }: AiPanelProps) {
  const t = useT();
  const toast = useStore(s => s.toast);
  const setModal = useStore(s => s.setModal);
  const user = useStore(s => s.user);
  const settings = useStore(s => s.settings);

  const [scope, setScope] = useState<'page' | 'notebook'>('page');
  const [task, setTask] = useState<AiTask>('summarize');
  const [lang, setLang] = useState<AiLanguage>(settings.language === 'ar' ? 'ar' : 'en');
  const [concept, setConcept] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<AiResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [quizPicks, setQuizPicks] = useState<Record<number, number>>({});

  const usable = aiUsable();
  const cloudOn = cloudAvailable();
  const scopeText = useMemo(
    () => extractNotebookText(nb, scope === 'page' ? pageIndex : undefined, 12000),
    [nb, pageIndex, scope],
  );

  const generate = async () => {
    setError(null);
    if (!user) { setError(t('aiNeedSignIn')); return; }
    const text = scopeText.trim();
    if (text.length < 20) { setError(t('aiNeedText')); return; }
    setBusy(true);
    setResult(null);
    setQuizPicks({});
    try {
      const raw = await runAi({
        task, text, language: lang, count: task === 'flashcards' || task === 'quiz' ? 6 : undefined,
        concept: task === 'explain' ? concept.trim() || undefined : undefined,
      });
      setResult(validateAiResult(raw));
    } catch (err: any) {
      const msg = String(err?.message || t('unknownError'));
      setError(msg === 'ai-sign-in' ? t('aiNeedSignIn') : msg === 'ai-not-configured' ? t('aiNotConfiguredTitle') : t('aiError', { reason: msg }));
    } finally {
      setBusy(false);
    }
  };

  const addCards = async () => {
    if (!result?.cards?.length || !canEdit) return;
    const now = Date.now();
    await mutate(n => {
      n.cards = [...(n.cards || []), ...result.cards!.map((c, i) => ({ id: uid(), front: c.front, back: c.back, createdAt: now + i }))];
    });
    toast('success', t('aiCardsAdded', { count: result.cards.length }));
    onOpenStudy();
  };

  // ---------------------------------------------------------------- gating
  if (!usable) {
    return (
      <div className="panel-pad">
        <div className="setup-hero compact">
          <span className="setup-icon"><Sparkles size={24} /></span>
          <h3>{t('aiNotConfiguredTitle')}</h3>
          <p>{t('aiNotConfiguredBody')}</p>
        </div>
        <button type="button" className="btn btn-primary btn-block" onClick={() => setModal({ kind: 'cloud' })}><CloudOff size={16} />{t('cloudSetup')}</button>
        <p className="hint center">{t('aiFootnote')}</p>
      </div>
    );
  }

  if (!cloudOn) {
    return (
      <div className="panel-pad">
        <div className="panel-empty small"><CloudOff size={26} /><p>{t('cloudNotConfiguredBody')}</p></div>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="panel-pad">
        <div className="setup-hero compact">
          <span className="setup-icon"><Sparkles size={24} /></span>
          <p>{t('aiSignInFirst')}</p>
        </div>
        <button type="button" className="btn btn-primary btn-block" onClick={() => setModal({ kind: 'cloud' })}><LogIn size={16} />{t('authSignIn')}</button>
      </div>
    );
  }

  // ---------------------------------------------------------------- main
  const needsConcept = task === 'explain';
  const quizHeading = result?.task === 'quiz' ? (result.questions || []) : [];

  return (
    <div className="panel-pad">
      <div className="ai-form">
        <div className="field">
          <label>{t('aiScope')}</label>
          <div className="seg seg-2" role="group" aria-label={t('aiScope')}>
            <button type="button" className={`seg-btn ${scope === 'page' ? 'is-active' : ''}`} onClick={() => setScope('page')} aria-pressed={scope === 'page'}>{t('aiScopePage')}</button>
            <button type="button" className={`seg-btn ${scope === 'notebook' ? 'is-active' : ''}`} onClick={() => setScope('notebook')} aria-pressed={scope === 'notebook'}>{t('aiScopeNotebook')}</button>
          </div>
          <p className="hint">{scopeText.trim() ? `${scopeText.trim().slice(0, 110)}${scopeText.trim().length > 110 ? '…' : ''}` : t('aiNeedText')}</p>
        </div>

        <div className="field">
          <label>{t('aiTask')}</label>
          <div className="ai-tasks" role="group" aria-label={t('aiTask')}>
            {TASKS.map(item => (
              <button key={item.id} type="button" className={`chip ${task === item.id ? 'is-active' : ''}`} onClick={() => setTask(item.id)} aria-pressed={task === item.id} data-testid={`ai-task-${item.id}`}>
                {t(item.label)}
              </button>
            ))}
          </div>
        </div>

        <div className="field-row">
          <div className="field">
            <label>{t('aiLanguage')}</label>
            <div className="seg seg-2" role="group" aria-label={t('aiLanguage')}>
              <button type="button" className={`seg-btn ${lang === 'en' ? 'is-active' : ''}`} onClick={() => setLang('en')} aria-pressed={lang === 'en'}>English</button>
              <button type="button" className={`seg-btn ${lang === 'ar' ? 'is-active' : ''}`} onClick={() => setLang('ar')} aria-pressed={lang === 'ar'}>العربية</button>
            </div>
          </div>
        </div>

        {needsConcept && (
          <div className="field">
            <label htmlFor="ai-concept">{t('aiExplainPrompt')}</label>
            <input id="ai-concept" className="input input-sm" value={concept} maxLength={160} onChange={e => setConcept(e.target.value)} placeholder={t('aiExplainPrompt')} />
          </div>
        )}

        <button type="button" className="btn btn-primary btn-block" onClick={() => void generate()} disabled={busy} data-testid="ai-generate">
          {busy ? <Loader2 size={16} className="spin" /> : <Wand2 size={16} />}
          {busy ? t('aiGenerating') : t('aiGenerate')}
        </button>
      </div>

      {error && <div className="alert alert-error" role="alert" data-testid="ai-error"><AlertTriangle size={16} /><span>{error}</span></div>}

      {result && (
        <div className="ai-result" data-testid="ai-result">
          {result.summary && (
            <section className="ai-block">
              <h4>{t('aiResultSummary')}</h4>
              <p>{result.summary}</p>
            </section>
          )}
          {!!result.keyPoints?.length && (
            <section className="ai-block">
              <h4>{t('aiResultKeyPoints')}</h4>
              <ul className="ai-points">{result.keyPoints.map((k, i) => <li key={i}>{k}</li>)}</ul>
            </section>
          )}
          {result.explanation && (
            <section className="ai-block">
              <h4>{t('aiResultExplain')}</h4>
              <p className="ai-pre">{result.explanation}</p>
            </section>
          )}
          {!!result.examples?.length && (
            <section className="ai-block">
              <h4>{t('aiExamples')}</h4>
              <ul className="ai-points">{result.examples.map((k, i) => <li key={i}>{k}</li>)}</ul>
            </section>
          )}
          {!!result.tips?.length && (
            <section className="ai-block">
              <h4>{t('aiTips')}</h4>
              <ul className="ai-points">{result.tips.map((k, i) => <li key={i}>{k}</li>)}</ul>
            </section>
          )}

          {result.task === 'flashcards' && !!result.cards?.length && (
            <section className="ai-block">
              <h4>{t('tabCards')} <span className="count">{result.cards.length}</span></h4>
              <ul className="card-list">
                {result.cards.map((c, i) => (
                  <li key={i} className="card-row">
                    <div className="card-row-text"><strong>{c.front}</strong><span>{c.back}</span></div>
                  </li>
                ))}
              </ul>
              {canEdit && (
                <button type="button" className="btn btn-primary btn-block btn-sm" onClick={() => void addCards()} data-testid="ai-add-cards">
                  <Layers size={15} />{t('aiAddCards', { count: result.cards.length })}
                </button>
              )}
            </section>
          )}

          {result.task === 'quiz' && quizHeading.length > 0 && (
            <section className="ai-block">
              <h4>{t('aiQuizHeading')} <span className="count">{quizHeading.length}</span></h4>
              <ol className="ai-quiz-list">
                {quizHeading.map((q, qi) => {
                  const picked = quizPicks[qi];
                  const answered = picked !== undefined;
                  const answerIdx = q.options.findIndex(o => o.toLowerCase() === q.answer.toLowerCase());
                  return (
                    <li key={qi} className="ai-quiz-item">
                      <p className="ai-quiz-q">{q.question}</p>
                      <div className="quiz-options">
                        {q.options.map((opt, oi) => {
                          const correct = answered && (answerIdx >= 0 ? oi === answerIdx : opt.toLowerCase() === q.answer.toLowerCase());
                          const wrongPick = answered && picked === oi && !correct;
                          return (
                            <button
                              key={oi}
                              type="button"
                              className={`quiz-option ${answered ? (correct ? 'is-correct' : wrongPick ? 'is-wrong' : 'is-dim') : ''}`}
                              disabled={answered}
                              onClick={() => setQuizPicks(p => ({ ...p, [qi]: oi }))}
                            >
                              <span className="quiz-letter">{String.fromCharCode(65 + oi)}</span>
                              <span>{opt}</span>
                            </button>
                          );
                        })}
                      </div>
                      {answered && (
                        <div className={`quiz-feedback ${answerIdx >= 0 ? (picked === answerIdx ? 'ok' : 'bad') : 'ok'}`}>
                          {answerIdx >= 0 ? (picked === answerIdx ? <Check size={15} /> : <X size={15} />) : <Check size={15} />}
                          <span>{answerIdx >= 0 && picked !== answerIdx ? t('quizWrong', { answer: q.answer }) : t('quizCorrect')}{q.explanation ? ` — ${q.explanation}` : ''}</span>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ol>
            </section>
          )}

          {result && !result.summary && !result.keyPoints?.length && !result.explanation && !result.cards?.length && !result.questions?.length && (
            <p className="hint">{t('unknownError')}</p>
          )}
          {result.model && <p className="hint center ai-model">· {result.model}</p>}
        </div>
      )}

      <p className="hint">{t('aiFootnote')}</p>
    </div>
  );
}
