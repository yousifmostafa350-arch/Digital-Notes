import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Check, Mic, Pause, Pencil, Play, Square, Trash2, X } from 'lucide-react';
import { useT } from '../../hooks';
import { useStore } from '../../store';
import { AudioRecorder, measureAudioDuration, recordingSupported } from '../../editor/audio';
import { assets, saveBlobAsset } from '../../editor/assets';
import { deleteAsset } from '../../db';
import { formatDuration, uid } from '../../utils';
import type { AudioNote, Notebook } from '../../types';

interface AudioPanelProps {
  nb: Notebook;
  pageIndex: number;
  mutate: (fn: (nb: Notebook) => void) => Promise<void> | void;
  canEdit?: boolean;
}

type RecError = 'denied' | 'unsupported' | 'unavailable' | 'failed' | null;

export function AudioPanel({ nb, pageIndex, mutate, canEdit = true }: AudioPanelProps) {
  const t = useT();
  const toast = useStore(s => s.toast);
  const page = nb.pages[pageIndex];
  const notes: AudioNote[] = page?.audio || [];

  const recorderRef = useRef<AudioRecorder | null>(null);
  const [recording, setRecording] = useState(false);
  const [starting, setStarting] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState<RecError>(null);

  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const currentIdRef = useRef<string | null>(null);
  const [playingId, setPlayingId] = useState<string | null>(null);
  const [progress, setProgress] = useState<{ id: string; current: number; total: number } | null>(null);
  const [renameId, setRenameId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [confirmId, setConfirmId] = useState<string | null>(null);

  useEffect(() => {
    const rec = new AudioRecorder();
    recorderRef.current = rec;
    return () => {
      rec.onStateChange = undefined;
      try { if (rec.recording) rec.cancel(); } catch { /* ignore */ }
      recorderRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!recording) return;
    const id = window.setInterval(() => {
      const rec = recorderRef.current;
      if (rec) setElapsed(rec.elapsed);
    }, 250);
    return () => window.clearInterval(id);
  }, [recording]);

  useEffect(() => () => {
    try { audioElRef.current?.pause(); } catch { /* ignore */ }
    audioElRef.current = null;
  }, []);

  const startRecording = async () => {
    setError(null);
    if (!canEdit) return;
    if (!recordingSupported()) { setError('unsupported'); return; }
    const rec = recorderRef.current;
    if (!rec) return;
    setStarting(true);
    try {
      await rec.start();
      setRecording(true);
      setElapsed(0);
    } catch (err: any) {
      const m = err?.message || '';
      setError(m === 'denied' ? 'denied' : m === 'unavailable' ? 'unavailable' : m === 'unsupported' ? 'unsupported' : 'failed');
    } finally { setStarting(false); }
  };

  const stopRecording = async () => {
    const rec = recorderRef.current;
    if (!rec) return;
    setStopping(true);
    try {
      const res = await rec.stop();
      setRecording(false);
      setElapsed(0);
      if (!res.blob.size) throw new Error('empty');
      const ext = /mp4/.test(res.mime) ? 'm4a' : /ogg/.test(res.mime) ? 'ogg' : 'webm';
      const assetId = await saveBlobAsset(res.blob, `recording-${Date.now()}.${ext}`, res.mime || 'audio/webm');
      const duration = await measureAudioDuration(res.blob, res.duration);
      const note: AudioNote = {
        id: uid(), name: `${t('audioNoteWord')} ${notes.length + 1}`, assetId, duration: Math.round(duration * 10) / 10, createdAt: Date.now(),
      };
      await mutate(n => { const pg = n.pages[pageIndex]; if (pg) pg.audio.push(note); });
      toast('success', t('audioSaved'));
    } catch (err: any) {
      setRecording(false);
      setElapsed(0);
      if (err?.message !== 'discarded') { setError('failed'); toast('error', t('unknownError')); }
    } finally { setStopping(false); }
  };

  const stopPlayback = () => {
    try { audioElRef.current?.pause(); } catch { /* ignore */ }
    setPlayingId(null);
  };

  const togglePlay = async (note: AudioNote) => {
    try {
      if (playingId === note.id) { stopPlayback(); return; }
      let el = audioElRef.current;
      if (!el) {
        el = new Audio();
        audioElRef.current = el;
        el.addEventListener('ended', () => { setPlayingId(null); });
        el.addEventListener('timeupdate', () => {
          const cur = audioElRef.current;
          if (!cur) return;
          setProgress({ id: currentIdRef.current || '', current: cur.currentTime || 0, total: Number.isFinite(cur.duration) ? cur.duration : 0 });
        });
      }
      const src = note.assetId ? await assets.getBlobUrl(note.assetId) : note.src;
      if (!src) { toast('error', t('audioMissing')); return; }
      currentIdRef.current = note.id;
      el.pause();
      el.src = src;
      el.currentTime = 0;
      await el.play();
      setPlayingId(note.id);
      setProgress({ id: note.id, current: 0, total: note.duration || 0 });
    } catch {
      setPlayingId(null);
      toast('error', t('audioPlayFailed'));
    }
  };

  const startRename = (note: AudioNote) => { setRenameId(note.id); setRenameValue(note.name); setConfirmId(null); };
  const saveRename = async (note: AudioNote) => {
    const name = renameValue.trim().slice(0, 80);
    if (name && name !== note.name) {
      await mutate(n => {
        const target = n.pages.flatMap(p => p.audio).find(a => a.id === note.id);
        if (target) target.name = name;
      });
    }
    setRenameId(null);
  };

  const removeNote = async (note: AudioNote) => {
    if (playingId === note.id) stopPlayback();
    await mutate(n => { for (const p of n.pages) p.audio = p.audio.filter(a => a.id !== note.id); });
    setConfirmId(null);
    if (note.assetId) { try { await deleteAsset(note.assetId); assets.forgetAsset(note.assetId); } catch { /* ignore */ } }
  };

  const errorText = error === 'denied' ? t('audioMicDenied') : error === 'unsupported' ? t('audioUnsupported') : error === 'unavailable' ? t('audioMicUnavailable') : error === 'failed' ? t('audioFailed') : '';

  return (
    <div className="panel-pad">
      <div className={`audio-rec ${recording ? 'is-recording' : ''}`}>
        <button
          type="button"
          className={`record-btn ${recording ? 'is-rec' : ''}`}
          onClick={() => { if (recording) void stopRecording(); else void startRecording(); }}
          disabled={starting || stopping || !canEdit}
          aria-label={recording ? t('audioRecordStop') : t('audioRecordStart')}
          data-testid="record-btn"
        >
          {recording ? <Square size={20} fill="currentColor" /> : <Mic size={22} />}
        </button>
        <div className="rec-info">
          <strong>{recording ? t('audioRecording', { time: formatDuration(elapsed) }) : t('audioRecordStart')}</strong>
          <span>{recording ? t('audioRecordStop') : t('audioRecordHint')}</span>
        </div>
        {recording && <span className="rec-pulse" aria-hidden="true" />}
      </div>
      {error && <div className="alert alert-error" role="alert" data-testid="audio-error"><AlertTriangle size={16} /><span>{errorText}</span></div>}

      <h4 className="panel-subhead">{t('audioThisPage')}<span className="count">{notes.length}</span></h4>
      {notes.length === 0 ? (
        <div className="panel-empty small"><Mic size={26} /><p>{t('audioNoRecordings')}</p></div>
      ) : (
        <ul className="audio-list">
          {notes.map(note => {
            const isPlaying = playingId === note.id;
            const total = progress?.id === note.id && progress.total ? progress.total : note.duration;
            const current = progress?.id === note.id ? progress.current : 0;
            const pct = total > 0 ? Math.min(100, (current / total) * 100) : 0;
            return (
              <li key={note.id} className="audio-item" data-testid="audio-item">
                {renameId === note.id ? (
                  <div className="audio-rename">
                    <input className="input input-sm" value={renameValue} maxLength={80} autoFocus onChange={e => setRenameValue(e.target.value)}
                      onKeyDown={e => { if (e.key === 'Enter') void saveRename(note); if (e.key === 'Escape') setRenameId(null); }} aria-label={t('audioRename')} />
                    <button type="button" className="icon-btn sm" onClick={() => void saveRename(note)} aria-label={t('save')}><Check size={15} /></button>
                    <button type="button" className="icon-btn sm" onClick={() => setRenameId(null)} aria-label={t('cancel')}><X size={15} /></button>
                  </div>
                ) : (
                  <>
                    <div className="audio-row">
                      <button type="button" className={`audio-play ${isPlaying ? 'is-playing' : ''}`} onClick={() => void togglePlay(note)} aria-label={isPlaying ? t('audioPause') : t('audioPlay')} data-testid="audio-play">
                        {isPlaying ? <Pause size={16} /> : <Play size={16} />}
                      </button>
                      <div className="audio-text">
                        <strong>{note.name}</strong>
                        <span className="audio-time">{formatDuration(current)} / {formatDuration(total)}</span>
                      </div>
                      <button type="button" className="icon-btn sm" onClick={() => startRename(note)} aria-label={t('audioRename')} title={t('audioRename')}><Pencil size={14} /></button>
                      <button type="button" className="icon-btn sm danger" onClick={() => setConfirmId(note.id)} aria-label={t('audioDelete')} title={t('audioDelete')}><Trash2 size={14} /></button>
                    </div>
                    {(isPlaying || (progress?.id === note.id && pct > 0)) && (
                      <div className="audio-progress"><div className="audio-progress-fill" style={{ width: `${pct}%` }} /></div>
                    )}
                    {confirmId === note.id && (
                      <div className="inline-confirm">
                        <span>{t('audioDeleteConfirm', { name: note.name })}</span>
                        <button type="button" className="btn btn-danger btn-xs" onClick={() => void removeNote(note)} disabled={stopping}>{t('delete')}</button>
                        <button type="button" className="btn btn-ghost btn-xs" onClick={() => setConfirmId(null)}>{t('cancel')}</button>
                      </div>
                    )}
                  </>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <p className="hint">{t('audioFootnote')}</p>
    </div>
  );
}
