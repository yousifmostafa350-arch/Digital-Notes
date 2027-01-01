/** Microphone recording helper built on MediaRecorder. */

const MIME_CANDIDATES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];

export function recordingSupported(): boolean {
  return typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined';
}

export interface RecordingResult { blob: Blob; duration: number; mime: string }

export class AudioRecorder {
  private recorder: MediaRecorder | null = null;
  private stream: MediaStream | null = null;
  private chunks: Blob[] = [];
  private startedAt = 0;
  private stopResolve: ((r: RecordingResult) => void) | null = null;
  private stopReject: ((e: Error) => void) | null = null;
  private discard = false;
  onStateChange?: (recording: boolean) => void;

  get recording(): boolean { return this.recorder?.state === 'recording'; }
  get elapsed(): number { return this.recording ? (Date.now() - this.startedAt) / 1000 : 0; }

  static pickMime(): string {
    for (const m of MIME_CANDIDATES) {
      try { if (MediaRecorder.isTypeSupported(m)) return m; } catch { /* ignore */ }
    }
    return '';
  }

  async start(): Promise<void> {
    if (this.recording) return;
    if (!recordingSupported()) throw new Error('unsupported');
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch (err: any) {
      const name = err?.name || '';
      throw new Error(name === 'NotAllowedError' || name === 'SecurityError' ? 'denied' : 'unavailable');
    }
    const mime = AudioRecorder.pickMime();
    try {
      this.recorder = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
    } catch {
      stream.getTracks().forEach(t => t.stop());
      throw new Error('unavailable');
    }
    this.stream = stream;
    this.chunks = [];
    this.discard = false;
    this.recorder.ondataavailable = e => { if (e.data && e.data.size > 0) this.chunks.push(e.data); };
    this.recorder.onerror = () => {
      this.cleanup();
      this.stopReject?.(new Error('recording-failed'));
      this.stopResolve = null; this.stopReject = null;
      this.onStateChange?.(false);
    };
    this.recorder.onstop = () => {
      const duration = Math.max(0, (Date.now() - this.startedAt) / 1000);
      const type = this.recorder?.mimeType || mime || 'audio/webm';
      const blob = new Blob(this.chunks, { type });
      const wasDiscard = this.discard;
      const resolve = this.stopResolve, reject = this.stopReject;
      this.chunks = [];
      this.cleanup();
      this.onStateChange?.(false);
      if (wasDiscard) reject?.(new Error('discarded'));
      else resolve?.({ blob, duration, mime: type });
    };
    this.startedAt = Date.now();
    this.recorder.start(250);
    this.onStateChange?.(true);
  }

  stop(): Promise<RecordingResult> {
    if (!this.recorder || this.recorder.state === 'inactive') return Promise.reject(new Error('not-recording'));
    return new Promise<RecordingResult>((resolve, reject) => {
      this.stopResolve = resolve; this.stopReject = reject;
      try { this.recorder!.stop(); } catch (e) { this.cleanup(); reject(e as Error); }
    });
  }

  cancel() {
    if (!this.recorder) return;
    this.discard = true;
    if (this.recorder.state !== 'inactive') { try { this.recorder.stop(); } catch { this.cleanup(); } }
    else this.cleanup();
  }

  private cleanup() {
    this.stream?.getTracks().forEach(t => { try { t.stop(); } catch { /* ignore */ } });
    this.stream = null;
    this.recorder = null;
  }
}

/** Measure the duration of an audio blob (falls back to a known duration). */
export function measureAudioDuration(blob: Blob, fallback = 0): Promise<number> {
  return new Promise(resolve => {
    let done = false;
    const finish = (v: number) => { if (!done) { done = true; resolve(Number.isFinite(v) && v > 0 ? v : fallback); } };
    try {
      const url = URL.createObjectURL(blob);
      const a = new Audio();
      a.preload = 'metadata';
      const timer = setTimeout(() => { URL.revokeObjectURL(url); finish(fallback); }, 2500);
      a.onloadedmetadata = () => { clearTimeout(timer); const d = a.duration; URL.revokeObjectURL(url); finish(d); };
      a.onerror = () => { clearTimeout(timer); URL.revokeObjectURL(url); finish(fallback); };
      a.src = url;
    } catch { finish(fallback); }
  });
}
