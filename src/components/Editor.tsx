import {
  useCallback, useEffect, useMemo, useReducer, useRef, useState, type ReactNode,
} from 'react';
import {
  AlertTriangle, ArrowLeft, ArrowUpRight, BookOpen, Check, ChevronDown, Circle, Cloud, Diamond, Download,
  Eraser, Eye, FileText, FileUp, GraduationCap, Hand, Highlighter, Image as ImageIcon, Keyboard, Lasso, Layers, LayoutTemplate,
  Loader2, Maximize, Maximize2, Mic, Minus, MoreVertical, Paperclip, PenLine, Plus, Presentation, Redo2, Ruler, Search, Settings,
  Share2, Sparkles, Square, StickyNote, Triangle, Type, Undo2, X, Zap, ZoomIn, ZoomOut,
} from 'lucide-react';
import { useStore, parseHash, flushActiveSave } from '../store';
import { useT, useDismiss } from '../hooks';
import { EditorEngine, type EngineStyle, type TextStyleOptions } from '../editor/engine';
import { EditorDock } from './EditorDock';
import { ContinuousStage, type StageCallbacks, type StageHandle } from './ContinuousStage';
import { PresentationOverlay } from './PresentationOverlay';
import { Modal } from './Modal';
import { PaperSwatch } from './PaperPicker';
import { PagesPanel } from './panels/PagesPanel';
import { SearchPanel } from './panels/SearchPanel';
import { AudioPanel } from './panels/AudioPanel';
import { AttachPanel } from './panels/AttachPanel';
import { StudyPanel, type StudyTab } from './panels/StudyPanel';
import { AiPanel } from './panels/AiPanel';
import {
  addPageAfter, applyPageLayout, deletePageAt, duplicatePageAt, movePageBy,
} from '../editor/pageOps';
import { exportNotebookPdf, exportSinglePagePdf } from '../editor/pdf';
import { saveBlobAsset } from '../editor/assets';
import { clamp, deepClone, isEditableTarget, shrinkImageFile } from '../utils';
import { PAGE_SIZE_IDS, PAPERS, pageDimensions } from '../constants';
import { PAPER_LABEL, SIZE_LABEL, type TKey } from '../i18n';
import type { Notebook, Orientation, PageSizeId, PaperType, StickyEl, TextEl, ToolId } from '../types';

// ---------------------------------------------------------------------------
// Constants & helpers
// ---------------------------------------------------------------------------

const STYLE_KEY = 'dn-style-v1';

const DEFAULT_STYLE: EngineStyle = {
  color: '#1f2430', size: 3, opacityPct: 100, smoothing: 4, pressure: true, penStyle: 'ballpoint',
  hiColor: '#ffe066', hiSize: 14, hiOpacityPct: 38,
  eraserSize: 16, eraserMode: 'stroke',
  shapeColor: '#1f2430', shapeSize: 3, shapeOpacityPct: 100, shapeFill: false, shapeFillColor: '#dbe4f5',
  text: { font: 'sans', fontSize: 22, bold: false, italic: false, underline: false, align: 'left', color: '#1f2430' },
  stickyColor: '#fff3a3',
  measureColor: '#1f2430', measureUnit: 'cm',
};

function loadStyle(): EngineStyle {
  try {
    const raw = localStorage.getItem(STYLE_KEY);
    if (!raw) return DEFAULT_STYLE;
    const saved = JSON.parse(raw);
    return { ...DEFAULT_STYLE, ...saved, text: { ...DEFAULT_STYLE.text, ...(saved?.text || {}) } };
  } catch { return DEFAULT_STYLE; }
}

const TOOL_GROUP_1: ToolId[] = ['pen', 'highlighter', 'eraser', 'lasso', 'text', 'sticky'];
const TOOL_GROUP_2: ToolId[] = ['line', 'arrow', 'rect', 'ellipse', 'triangle', 'diamond', 'measure'];
const TOOL_GROUP_3: ToolId[] = ['laser', 'hand'];
const VIEWER_TOOLS: ToolId[] = ['hand', 'laser'];

const TOOL_LABEL: Partial<Record<ToolId, TKey>> = {
  pen: 'toolPen', highlighter: 'toolHighlighter', eraser: 'toolEraser', lasso: 'toolLasso', text: 'toolText', sticky: 'toolSticky',
  line: 'toolLine', arrow: 'toolArrow', rect: 'toolRect', ellipse: 'toolEllipse', triangle: 'toolTriangle', diamond: 'toolDiamond',
  measure: 'toolMeasure', laser: 'toolLaser', hand: 'toolHand',
};

const TOOL_ICON: Partial<Record<ToolId, ReactNode>> = {
  pen: <PenLine size={18} />, highlighter: <Highlighter size={18} />, eraser: <Eraser size={18} />, lasso: <Lasso size={18} />,
  text: <Type size={18} />, sticky: <StickyNote size={18} />,
  line: <Minus size={18} />, arrow: <ArrowUpRight size={18} />, rect: <Square size={18} />, ellipse: <Circle size={18} />,
  triangle: <Triangle size={18} />, diamond: <Diamond size={18} />, measure: <Ruler size={18} />,
  laser: <Zap size={18} />, hand: <Hand size={18} />,
};

type PanelId = 'pages' | 'search' | 'audio' | 'attach' | 'study' | 'ai';

const PANELS: { id: PanelId; label: TKey; icon: ReactNode }[] = [
  { id: 'pages', label: 'toolPages', icon: <Layers size={18} /> },
  { id: 'search', label: 'toolSearch', icon: <Search size={18} /> },
  { id: 'audio', label: 'toolAudio', icon: <Mic size={18} /> },
  { id: 'attach', label: 'toolAttachments', icon: <Paperclip size={18} /> },
  { id: 'study', label: 'toolStudy', icon: <GraduationCap size={18} /> },
  { id: 'ai', label: 'toolAi', icon: <Sparkles size={18} /> },
];

const KEY_TO_TOOL: Record<string, ToolId> = {
  p: 'pen', h: 'highlighter', e: 'eraser', l: 'lasso', t: 'text', n: 'sticky', g: 'hand', x: 'laser', m: 'measure',
};

interface LayoutDialogProps {
  nb: Notebook;
  pageIndex: number;
  onApply: (opts: { paper: PaperType; size: PageSizeId; orientation: Orientation; target: number | 'all' }) => void;
  onClose: () => void;
}

function LayoutDialog({ nb, pageIndex, onApply, onClose }: LayoutDialogProps) {
  const t = useT();
  const page = nb.pages[pageIndex];
  const initialSize: PageSizeId = nb.defaultSize || 'a4';
  const [paper, setPaper] = useState<PaperType>(page?.paper || nb.defaultPaper || 'ruled');
  const [size, setSize] = useState<PageSizeId>(initialSize);
  const [orientation, setOrientation] = useState<Orientation>(page && page.w > page.h ? 'landscape' : 'portrait');
  const [target, setTarget] = useState<'page' | 'all'>('page');
  const hasFixedBg = !!(page?.pdf || page?.bgAsset || page?.bg);

  return (
    <Modal title={t('pageLayout')} icon={<LayoutTemplate size={18} />} onClose={onClose} size="md">
      <div className="field">
        <label>{t('paperTemplate')}</label>
        <div className="paper-grid">
          {PAPERS.map(p => (
            <button key={p} type="button" className={`paper-opt ${paper === p ? 'is-active' : ''}`} onClick={() => setPaper(p)} aria-pressed={paper === p}>
              <PaperSwatch paper={p} /><span>{t(PAPER_LABEL[p])}</span>
            </button>
          ))}
        </div>
      </div>
      <div className="field-row">
        <div className="field">
          <label>{t('pageSize')}</label>
          <div className="chip-row">
            {PAGE_SIZE_IDS.map(s => (
              <button key={s} type="button" className={`chip ${size === s ? 'is-active' : ''}`} onClick={() => setSize(s)} aria-pressed={size === s}>{t(SIZE_LABEL[s])}</button>
            ))}
          </div>
        </div>
        <div className="field">
          <label>{t('orientation')}</label>
          <div className="chip-row">
            {(['portrait', 'landscape'] as const).map(o => (
              <button key={o} type="button" className={`chip ${orientation === o ? 'is-active' : ''}`} onClick={() => setOrientation(o)} aria-pressed={orientation === o}>
                {t(o === 'portrait' ? 'orientationPortrait' : 'orientationLandscape')}
              </button>
            ))}
          </div>
        </div>
      </div>
      <div className="field">
        <label>{t('pageLayout')}</label>
        <div className="chip-row">
          <button type="button" className={`chip ${target === 'page' ? 'is-active' : ''}`} onClick={() => setTarget('page')} aria-pressed={target === 'page'}>{t('pageLabel', { n: pageIndex + 1 })}</button>
          <button type="button" className={`chip ${target === 'all' ? 'is-active' : ''}`} onClick={() => setTarget('all')} aria-pressed={target === 'all'}>{t('applyLayoutAll')}</button>
        </div>
        {hasFixedBg && <p className="hint">{t('layoutBgNote')}</p>}
      </div>
      <div className="form-actions">
        <button type="button" className="btn btn-ghost" onClick={onClose}>{t('cancel')}</button>
        <button type="button" className="btn btn-primary" onClick={() => { onApply({ paper, size, orientation, target: target === 'all' ? 'all' : pageIndex }); onClose(); }} data-testid="layout-apply">{t('apply')}</button>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Editor
// ---------------------------------------------------------------------------

export function Editor() {
  const t = useT();
  const active = useStore(s => s.active);
  const activeRev = useStore(s => s.activeRev);
  const saveState = useStore(s => s.saveState);
  const modal = useStore(s => s.modal);
  const cloudBusy = useStore(s => s.cloudBusy);
  const closeNotebook = useStore(s => s.closeNotebook);
  const mutateActive = useStore(s => s.mutateActive);
  const setModal = useStore(s => s.setModal);
  const toast = useStore(s => s.toast);
  const renameNotebook = useStore(s => s.renameNotebook);
  const saveActiveNow = useStore(s => s.saveActiveNow);

  const stageHandleRef = useRef<StageHandle | null>(null);
  const enginesRef = useRef(new Map<string, EditorEngine>());
  const activeEngineRef = useRef<EditorEngine | null>(null);
  const [, force] = useReducer((c: number) => c + 1, 0);

  const [tool, setTool] = useState<ToolId>('pen');
  const [style, setStyle] = useState<EngineStyle>(loadStyle);
  const styleRef = useRef(style); styleRef.current = style;
  const toolRef = useRef(tool); toolRef.current = tool;
  const toolChosenRef = useRef(false);

  const [pageIndex, setPageIndex] = useState(0);
  const pageIndexRef = useRef(0);
  const [zoomPct, setZoomPct] = useState(100);
  const [scrollRequest, setScrollRequest] = useState<{ page: number; nonce: number } | null>(null);
  const scrollNonceRef = useRef(0);
  const [panel, setPanel] = useState<PanelId | null>(null);
  const [studyInitial, setStudyInitial] = useState<StudyTab>('cards');
  const [editingEl, setEditingEl] = useState<{ pageId: string; pageIndex: number; el: TextEl | StickyEl } | null>(null);
  const editingRef = useRef(editingEl); editingRef.current = editingEl;
  const [moreOpen, setMoreOpen] = useState(false);
  const [layoutOpen, setLayoutOpen] = useState(false);
  const [ruler, setRuler] = useState(false);
  const [present, setPresent] = useState(false);
  const [job, setJob] = useState<{ label: string; current: number; total: number } | null>(null);
  const [title, setTitle] = useState(active?.name || '');
  const [titleFocused, setTitleFocused] = useState(false);
  const imageInputRef = useRef<HTMLInputElement>(null);

  const nb = active;
  const isViewer = nb?.cloud?.role === 'viewer';
  const canEdit = !!nb && !isViewer;

  const lastActiveRef = useRef<Notebook | null>(null);
  const lastActiveIdRef = useRef<string | null>(null);

  const moreRef = useDismiss<HTMLDivElement>(moreOpen, useCallback(() => setMoreOpen(false), []));

  // ------------------------------------------------------------------ continuous book engines
  // Every mounted page has its own engine; the toolbar, shortcuts and exports act on the
  // engine of the page currently being read (the one under the viewport).
  const refreshActiveEngine = () => {
    const cur = useStore.getState().active;
    const pid = cur?.pages[pageIndexRef.current]?.id;
    activeEngineRef.current = pid ? (enginesRef.current.get(pid) ?? null) : null;
  };
  const requestJump = (index: number) => {
    scrollNonceRef.current += 1;
    const nonce = scrollNonceRef.current;
    setScrollRequest({ page: index, nonce });
  };

  // Open / notebook swap: reset transient UI and scroll to the requested (or preserved) page.
  useEffect(() => {
    if (!nb) return;
    const sameNb = lastActiveIdRef.current === nb.id;
    lastActiveRef.current = nb;
    lastActiveIdRef.current = nb.id;
    setEditingEl(null);
    if (!sameNb) {
      setPanel(null);
      toolChosenRef.current = false;
      const hash = parseHash();
      const want = hash.id === nb.id ? hash.page : 0;
      const target = clamp(want, 0, Math.max(0, nb.pages.length - 1));
      // PDFs open ready to scroll/swipe: native touch scrolling needs the hand tool; any pen
      // can then be picked to write or highlight directly on the visible pages.
      if (nb.pages.some(p => !!p.pdf)) setTool('hand');
      pageIndexRef.current = target;
      setPageIndex(target);
      refreshActiveEngine();
      requestJump(target);
      useStore.getState().setActivePageHash(target);
    } else {
      const target = clamp(pageIndexRef.current, 0, Math.max(0, nb.pages.length - 1));
      if (target !== pageIndexRef.current) { pageIndexRef.current = target; setPageIndex(target); }
      force();
    }
    if (typeof document !== 'undefined' && (document as any).fonts?.ready) {
      (document as any).fonts.ready.then(() => {
        for (const eng of enginesRef.current.values()) void eng.recompose();
      }).catch(() => {});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nb]);

  // Viewer (read-only) handling.
  useEffect(() => {
    if (isViewer && !VIEWER_TOOLS.includes(toolRef.current)) setTool('hand');
  }, [isViewer, nb?.id]);

  useEffect(() => {
    try { localStorage.setItem(STYLE_KEY, JSON.stringify(style)); } catch { /* ignore */ }
  }, [style]);

  // Keep the inline title in sync with store renames when not focused.
  useEffect(() => {
    if (!titleFocused) setTitle(nb?.name || '');
  }, [nb?.name, nb?.id, titleFocused]);

  // If the notebook disappears (deleted/trashed from elsewhere), nothing to render.
  useEffect(() => {
    if (!nb) void closeNotebook(true);
  }, [nb, closeNotebook]);

  // ------------------------------------------------------------------ page navigation
  const goToPage = useCallback((i: number) => {
    const cur = useStore.getState().active;
    if (!cur) return;
    const target = clamp(i, 0, Math.max(0, cur.pages.length - 1));
    const ed = editingRef.current;
    if (ed) { enginesRef.current.get(ed.pageId)?.commitEdit(); setEditingEl(null); }
    pageIndexRef.current = target;
    setPageIndex(target);
    refreshActiveEngine();
    requestJump(target);
    useStore.getState().setActivePageHash(target);
    force();
  }, []);

  // ------------------------------------------------------------------ page operations (from Pages panel)
  const addPageAt = (i: number) => {
    if (!canEdit) return;
    let target = i + 1;
    void mutateActive(n => { target = addPageAfter(n, i); });
    goToPage(target);
    toast('success', t('pageAddedToast'));
  };
  const duplicatePage = (i: number) => {
    if (!canEdit) return;
    let target = i + 1;
    void mutateActive(n => { target = duplicatePageAt(n, i); });
    goToPage(target);
    toast('success', t('pageDuplicated'));
  };
  const deletePage = async (i: number) => {
    if (!canEdit) return;
    const cur = useStore.getState().active;
    if (!cur) return;
    if (cur.pages.length <= 1) { toast('info', t('lastPageCannotDelete')); return; }
    const current = pageIndexRef.current;
    let target = i;
    await mutateActive(n => { target = deletePageAt(n, i); });
    const desired = i < current ? Math.max(0, current - 1) : Math.min(current, target);
    goToPage(desired);
    toast('success', t('pageDeleted'));
  };
  const movePage = (i: number, dir: -1 | 1) => {
    if (!canEdit) return;
    const cur = useStore.getState().active;
    if (!cur) return;
    const j = i + dir;
    if (j < 0 || j >= cur.pages.length) return;
    const current = pageIndexRef.current;
    let target = current;
    if (current === i) target = j; else if (current === j) target = i;
    let moved = i;
    void mutateActive(n => { moved = movePageBy(n, i, dir); });
    if (moved === i) return;
    // Keep reading the same page content after the reorder.
    if (target !== current) goToPage(target);
    toast('success', t('pagesReordered'));
  };

  const applyLayout = (opts: { paper: PaperType; size: PageSizeId; orientation: Orientation; target: number | 'all' }) => {
    if (!canEdit) return;
    void mutateActive(n => { applyPageLayout(n, opts); });
    goToPage(pageIndexRef.current);
    toast('success', t('saved'));
  };

  // ------------------------------------------------------------------ exports
  const runExport = async (scope: 'all' | 'page') => {
    const cur = useStore.getState().active;
    if (!cur) return;
    setMoreOpen(false);
    setJob({ label: t('toolExport'), current: 0, total: scope === 'all' ? cur.pages.length : 1 });
    try {
      await flushActiveSave();
      if (scope === 'all') await exportNotebookPdf(cur, p => setJob({ label: t('toolExport'), current: p.current, total: p.total }));
      else await exportSinglePagePdf(cur, pageIndexRef.current);
      toast('success', t('exported'));
    } catch (err: any) {
      toast('error', t('exportFailed', { reason: err?.message || t('unknownError') }));
    } finally { setJob(null); }
  };

  // ------------------------------------------------------------------ image insert
  const insertImage = async (file: File) => {
    const eng = activeEngineRef.current;
    if (!eng || !canEdit) return;
    setJob({ label: t('importingImage'), current: 0, total: 0 });
    try {
      if (!file.type.startsWith('image/')) throw new Error('image');
      if (file.size > 60 * 1024 * 1024) throw new Error('large');
      const { blob, width, height } = await shrinkImageFile(file, 1800, 'image/png');
      const assetId = await saveBlobAsset(blob, file.name || 'image.png', 'image/png');
      eng.addImageElement(assetId, width, height);
      setTool('lasso');
      toast('success', t('imageInserted'));
    } catch {
      toast('error', t('imageInsertFailed'));
    } finally {
      setJob(null);
      if (imageInputRef.current) imageInputRef.current.value = '';
    }
  };

  // ------------------------------------------------------------------ shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (modal || present || layoutOpen || job) return;
      if (isEditableTarget(e.target)) return;
      const eng = activeEngineRef.current;
      if (!eng) return;
      const key = e.key;
      const lower = key.toLowerCase();
      const mod = e.ctrlKey || e.metaKey;

      if (mod) {
        if (lower === 'z') { e.preventDefault(); if (e.shiftKey) eng.redo(); else eng.undo(); }
        else if (lower === 'y') { e.preventDefault(); eng.redo(); }
        else if (lower === 'c') { if (eng.selectionCount() > 0) { e.preventDefault(); eng.copySelection(); } }
        else if (lower === 'v') { if (canEdit) { e.preventDefault(); eng.paste(); } }
        else if (lower === 'd') { if (canEdit && eng.selectionCount() > 0) { e.preventDefault(); eng.duplicateSelection(); } }
        else if (lower === 's') { e.preventDefault(); void saveNow(); }
        else if (key === '+' || key === '=') { e.preventDefault(); stageHandleRef.current?.zoomBy(1.15); }
        else if (key === '-') { e.preventDefault(); stageHandleRef.current?.zoomBy(1 / 1.15); }
        else if (key === '0') { e.preventDefault(); stageHandleRef.current?.fitWidth(); }
        return;
      }
      if (e.altKey) return;

      if (key === 'Delete' || key === 'Backspace') {
        if (canEdit && eng.selectionCount() > 0) { e.preventDefault(); eng.deleteSelection(); }
        return;
      }
      if (key === 'Escape') { eng.clearSelection(); setMoreOpen(false); return; }
      if (key === 'PageDown') { e.preventDefault(); goToPage(pageIndexRef.current + 1); return; }
      if (key === 'PageUp') { e.preventDefault(); goToPage(pageIndexRef.current - 1); return; }
      if (key === '+' || key === '=') { stageHandleRef.current?.zoomBy(1.15); return; }
      if (key === '-') { stageHandleRef.current?.zoomBy(1 / 1.15); return; }
      if (key === '0') { stageHandleRef.current?.fitWidth(); return; }
      if (key === '?') { e.preventDefault(); setModal({ kind: 'shortcuts' }); return; }
      if (lower === 'r') { setRuler(v => !v); return; }
      if (lower === 'f') { setPresent(true); setMoreOpen(false); return; }
      if (KEY_TO_TOOL[lower]) {
        const next = KEY_TO_TOOL[lower];
        if (canEdit || VIEWER_TOOLS.includes(next)) setTool(next);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [modal, present, layoutOpen, job, canEdit, goToPage, setModal]);

  // ------------------------------------------------------------------ hand-held callbacks
  const chooseTool = (next: ToolId) => {
    if (isViewer && !VIEWER_TOOLS.includes(next)) return;
    toolChosenRef.current = true;
    setTool(next);
    setMoreOpen(false);
  };
  const togglePanel = (id: PanelId) => setPanel(p => (p === id ? null : id));
  const openStudy = (tab: StudyTab = 'cards') => { setStudyInitial(tab); setPanel('study'); };

  const commitTitle = () => {
    const clean = title.trim().slice(0, 120);
    if (!nb) return;
    if (!clean) { setTitle(nb.name); return; }
    if (clean !== nb.name) void renameNotebook(nb.id, clean);
    else setTitle(nb.name);
  };

  const saveNow = async () => {
    const ok = await flushActiveSave();
    if (ok) toast('success', t('saved'));
    else toast('error', t('saveFailed'));
  };

  const editPatch = (patch: Partial<TextEl> & Partial<StickyEl>) => {
    const ed = editingRef.current;
    if (!ed) return;
    enginesRef.current.get(ed.pageId)?.updateEditing(patch as any);
    setEditingEl(prev => (prev && prev.pageId === ed.pageId ? { ...prev, el: { ...prev.el, ...patch } as TextEl | StickyEl } : prev));
  };
  const dockActions = useMemo(() => ({
    deleteSel: () => activeEngineRef.current?.deleteSelection(),
    duplicateSel: () => activeEngineRef.current?.duplicateSelection(),
    copySel: () => { activeEngineRef.current?.copySelection(); },
    paste: () => activeEngineRef.current?.paste(),
    front: () => activeEngineRef.current?.bringToFront(),
    back: () => activeEngineRef.current?.sendToBack(),
    deselect: () => activeEngineRef.current?.clearSelection(),
    commitEdit: () => {
      const ed = editingRef.current;
      if (ed) enginesRef.current.get(ed.pageId)?.commitEdit();
      else activeEngineRef.current?.commitEdit();
      setEditingEl(null);
    },
  }), []);

  // ------------------------------------------------------------------ continuous stage wiring
  const stageCallbacks: StageCallbacks = {
    onRegisterEngine: (pageId, eng) => {
      if (eng) enginesRef.current.set(pageId, eng); else enginesRef.current.delete(pageId);
      const before = activeEngineRef.current;
      refreshActiveEngine();
      if (before !== activeEngineRef.current) force();
    },
    onActivePageChange: idx => {
      const cur = useStore.getState().active;
      if (!cur) return;
      const target = clamp(idx, 0, Math.max(0, cur.pages.length - 1));
      if (target === pageIndexRef.current) return;
      pageIndexRef.current = target;
      setPageIndex(target);
      refreshActiveEngine();
      useStore.getState().setActivePageHash(target);
      force();
    },
    onInteract: idx => {
      // Touching a visible page makes it the current page without scrolling.
      const cur = useStore.getState().active;
      if (!cur) return;
      const target = clamp(idx, 0, Math.max(0, cur.pages.length - 1));
      if (target === pageIndexRef.current) return;
      pageIndexRef.current = target;
      setPageIndex(target);
      refreshActiveEngine();
      useStore.getState().setActivePageHash(target);
      force();
    },
    onEditElement: (pageId, idx, el) => { setEditingEl({ pageId, pageIndex: idx, el: deepClone(el) }); },
    onEditFinished: pageId => {
      setEditingEl(prev => (prev && prev.pageId === pageId ? null : prev));
    },
    onEditPatch: (pageId, patch) => {
      enginesRef.current.get(pageId)?.updateEditing(patch as any);
      setEditingEl(prev => (prev && prev.pageId === pageId ? { ...prev, el: { ...prev.el, ...patch } as TextEl | StickyEl } : prev));
    },
    onCommitEdit: pageId => {
      enginesRef.current.get(pageId)?.commitEdit();
      setEditingEl(prev => (prev && prev.pageId === pageId ? null : prev));
    },
    onCancelEdit: pageId => {
      enginesRef.current.get(pageId)?.cancelEdit();
      setEditingEl(prev => (prev && prev.pageId === pageId ? null : prev));
    },
    onMutate: () => useStore.getState().markActiveDirty(),
    onOpenLink: url => { try { window.open(url, '_blank', 'noopener,noreferrer'); } catch { /* ignore */ } },
    onNotice: code => {
      const st = useStore.getState();
      if (code === 'copied') st.toast('info', t('copied'));
      else if (code === 'nothingToPaste') st.toast('info', t('nothingToPaste'));
    },
    onEngineState: idx => { if (idx === pageIndexRef.current) force(); },
    onZoomChange: pct => setZoomPct(pct),
  };

  // ------------------------------------------------------------------ derived render data
  const state = activeEngineRef.current?.debugState();
  const canUndo = state?.canUndo ?? false;
  const canRedo = state?.canRedo ?? false;
  const selCount = state?.selection ?? 0;
  const canPaste = activeEngineRef.current?.hasClipboard() ?? false;
  const page = nb?.pages[Math.min(pageIndex, Math.max(0, (nb?.pages.length || 1) - 1))];

  useEffect(() => {
    if (panel !== 'pages') return;
    const p = nb?.pages[Math.min(pageIndex, (nb?.pages.length || 1) - 1)];
    if (p && pageIndex > nb!.pages.length - 1) goToPage(nb!.pages.length - 1);
  }, [panel, nb, pageIndex, goToPage]);

  if (!nb) return <div className="ed-shell" />;

  const totalPages = nb.pages.length;
  const panelMeta = PANELS.find(p => p.id === panel);

  const moreMenu = (
    <div className="menu more-menu" role="menu" data-testid="more-menu">
        <button type="button" role="menuitem" onClick={() => { setMoreOpen(false); setLayoutOpen(true); }} disabled={!canEdit} data-testid="menu-layout"><LayoutTemplate size={15} />{t('pageLayout')}</button>
        <button type="button" role="menuitem" onClick={() => { setMoreOpen(false); setRuler(v => !v); }}><Ruler size={15} />{t('toolRuler')}</button>
        <button type="button" role="menuitem" onClick={() => { setMoreOpen(false); setPresent(true); }}><Presentation size={15} />{t('toolPresent')}</button>
        <div className="menu-sep" />
        <button type="button" role="menuitem" onClick={() => void runExport('all')} data-testid="menu-export"><Download size={15} />{t('menuExportPdf')}</button>
        <button type="button" role="menuitem" onClick={() => void runExport('page')}><FileText size={15} />{t('exportThisPage')}</button>
        <div className="menu-sep" />
        <button type="button" role="menuitem" onClick={() => { setMoreOpen(false); setModal({ kind: 'share', notebookId: nb.id }); }}><Share2 size={15} />{t('toolShare')}</button>
        <button type="button" role="menuitem" onClick={() => { setMoreOpen(false); setModal({ kind: 'shortcuts' }); }}><Keyboard size={15} />{t('shortcuts')}</button>
        <button type="button" role="menuitem" onClick={() => { setMoreOpen(false); setModal({ kind: 'settings' }); }}><Settings size={15} />{t('settingsTitle')}</button>
        <div className="menu-sep" />
        <button type="button" role="menuitem" onClick={() => void closeNotebook()}><BookOpen size={15} />{t('backToLibrary')}</button>
      </div>
  );

  const panelBody = panel && page ? (
    <>
      {panel === 'pages' && (
        <PagesPanel
          nb={nb} pageIndex={pageIndex} activeRev={activeRev} canEdit={canEdit}
          onGo={goToPage} onAdd={addPageAt} onDuplicate={duplicatePage} onDelete={deletePage} onMove={movePage}
        />
      )}
      {panel === 'search' && <SearchPanel nb={nb} onJump={goToPage} />}
      {panel === 'audio' && <AudioPanel nb={nb} pageIndex={pageIndex} mutate={mutateActive} canEdit={canEdit} />}
      {panel === 'attach' && (
        <AttachPanel
          nb={nb} canEdit={canEdit} mutate={mutateActive}
          onInsertLink={(linkTitle, url) => { activeEngineRef.current?.insertLink(linkTitle, url); }}
          onInsertText={text => { activeEngineRef.current?.insertTextCard(text); }}
        />
      )}
      {panel === 'study' && <StudyPanel nb={nb} canEdit={canEdit} mutate={mutateActive} initialTab={studyInitial} onTabChange={setStudyInitial} />}
      {panel === 'ai' && (
        <AiPanel nb={nb} pageIndex={pageIndex} canEdit={canEdit} mutate={mutateActive}
          onOpenStudy={() => { setStudyInitial('cards'); setPanel('study'); }} />
      )}
    </>
  ) : null;

  return (
    <div className="ed-shell" data-testid="editor">
      <header className="ed-top">
        <div className="ed-top-left">
          <button type="button" className="icon-btn ed-back" onClick={() => void closeNotebook()} aria-label={t('backToLibrary')} title={t('backToLibrary')} data-testid="editor-back">
            <ArrowLeft size={20} className="rtl-flip" />
          </button>
          <div className="ed-title-wrap">
            <input
              className="ed-title-input"
              value={title}
              maxLength={120}
              aria-label={t('renameInline')}
              title={t('renameInline')}
              onFocus={e => { setTitleFocused(true); e.currentTarget.select(); }}
              onChange={e => setTitle(e.target.value)}
              onBlur={() => { setTitleFocused(false); commitTitle(); }}
              onKeyDown={e => {
                if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); }
                else if (e.key === 'Escape') { setTitle(nb.name); setTitleFocused(false); e.currentTarget.blur(); }
                e.stopPropagation();
              }}
              data-testid="editor-title"
            />
            <div className="ed-subline">
              {saveState === 'saved' && <span className="save-pill is-saved" data-testid="save-state" data-state="saved"><Check size={12} />{t('savedShort')}</span>}
              {saveState === 'saving' && <span className="save-pill is-saving" data-testid="save-state" data-state="saving"><Loader2 size={12} className="spin" />{t('savingShort')}</span>}
              {saveState === 'error' && <button type="button" className="save-pill is-error" data-testid="save-state" data-state="error" onClick={() => void saveNow()}><AlertTriangle size={12} />{t('saveRetry')}</button>}
              {isViewer && <span className="badge badge-warn" data-testid="viewer-badge"><Eye size={12} />{t('readOnlyBadge')}</span>}
              {nb.cloud?.rev && !isViewer && !nb.cloud.conflict && <span className="badge badge-soft sync-badge"><Cloud size={12} />{t('syncStatusSynced')}</span>}
            </div>
          </div>
        </div>

        <div className="ed-pagenav">
          <button
            type="button" className="page-indicator" onClick={() => togglePanel('pages')}
            title={`${t('toolPages')} · ${t('quickJump')}`} aria-label={`${t('pageOf', { current: pageIndex + 1, total: totalPages })} — ${t('quickJump')}`}
            data-testid="page-indicator" data-current={pageIndex + 1} data-total={totalPages}
          >
            <span>{t('pageOf', { current: pageIndex + 1, total: totalPages })}</span>
            <ChevronDown size={14} aria-hidden="true" />
          </button>
          <button type="button" className="icon-btn sm desktop-only" onClick={() => addPageAt(pageIndex)} disabled={!canEdit} aria-label={t('addPage')} title={t('addPage')} data-testid="page-add">
            <Plus size={18} />
          </button>
        </div>

        <div className="ed-top-actions desktop-only">
          <button type="button" className="icon-btn" onClick={() => activeEngineRef.current?.undo()} disabled={!canUndo || !canEdit} aria-label={t('toolUndo')} title={`${t('toolUndo')} (Ctrl+Z)`} data-testid="undo-btn"><Undo2 size={18} /></button>
          <button type="button" className="icon-btn" onClick={() => activeEngineRef.current?.redo()} disabled={!canRedo || !canEdit} aria-label={t('toolRedo')} title={`${t('toolRedo')} (Ctrl+Shift+Z)`} data-testid="redo-btn"><Redo2 size={18} /></button>
          <span className="top-sep" />
          <div className="zoom-group">
            <button type="button" className="icon-btn sm" onClick={() => stageHandleRef.current?.zoomBy(1 / 1.15)} aria-label={t('toolZoomOut')} title={t('toolZoomOut')} data-testid="zoom-out"><ZoomOut size={16} /></button>
            <button type="button" className="zoom-value" onClick={() => stageHandleRef.current?.fitWidth()} title={t('toolFit')} data-testid="zoom-reset">{t('zoomPercent', { value: zoomPct })}</button>
            <button type="button" className="icon-btn sm" onClick={() => stageHandleRef.current?.zoomBy(1.15)} aria-label={t('toolZoomIn')} title={t('toolZoomIn')} data-testid="zoom-in"><ZoomIn size={16} /></button>
            <button type="button" className="icon-btn sm" onClick={() => stageHandleRef.current?.fitWidth()} aria-label={t('toolFit')} title={t('toolFit')} data-testid="fit-width"><Maximize2 size={16} /></button>
            <button type="button" className="icon-btn sm" onClick={() => stageHandleRef.current?.fitPage()} aria-label={t('fitPage')} title={t('fitPage')} data-testid="fit-page"><Maximize size={16} /></button>
          </div>
          <span className="top-sep" />
          <button type="button" className={`icon-btn ${ruler ? 'is-on' : ''}`} onClick={() => setRuler(v => !v)} aria-label={t('toolRuler')} aria-pressed={ruler} title={`${t('toolRuler')} (R)`} data-testid="ruler-toggle"><Ruler size={18} /></button>
          <button type="button" className="btn btn-soft btn-sm" onClick={() => setPresent(true)} title={`${t('toolPresent')} (F)`} data-testid="present-btn"><Presentation size={16} /><span>{t('toolPresent')}</span></button>
          <div className="more-wrap" ref={moreRef}>
            <button type="button" className={`btn btn-soft btn-sm ${moreOpen ? 'is-active' : ''}`} onClick={() => setMoreOpen(v => !v)} aria-haspopup="menu" aria-expanded={moreOpen} data-testid="more-btn">
              <MoreVertical size={16} /><span>{t('toolMore')}</span>
            </button>
            {moreOpen && moreMenu}
          </div>
        </div>

        <div className="ed-top-actions mobile-only">
          <button type="button" className="icon-btn" onClick={() => activeEngineRef.current?.undo()} disabled={!canUndo || !canEdit} aria-label={t('toolUndo')} data-testid="undo-btn-m"><Undo2 size={18} /></button>
          <button type="button" className="icon-btn" onClick={() => activeEngineRef.current?.redo()} disabled={!canRedo || !canEdit} aria-label={t('toolRedo')} data-testid="redo-btn-m"><Redo2 size={18} /></button>
          <button type="button" className="icon-btn" onClick={() => setPresent(true)} aria-label={t('toolPresent')}><Presentation size={18} /></button>
          <button type="button" className="icon-btn" onClick={() => setMoreOpen(v => !v)} aria-label={t('toolMore')} aria-haspopup="menu" aria-expanded={moreOpen} data-testid="more-btn-m"><MoreVertical size={18} /></button>
        </div>
      </header>

      {moreOpen && (
        <>
          <div className="menu-overlay mobile-only" onPointerDown={() => setMoreOpen(false)} />
          <div className="mobile-sheet-wrap mobile-only" data-testid="more-menu-m">
            <div className="menu more-menu" role="menu">{moreMenu.props.children}</div>
          </div>
        </>
      )}

      {nb.cloud?.conflict && (
        <div className="conflict-banner" role="status" data-testid="conflict-banner">
          <AlertTriangle size={16} />
          <span>{t('conflictBanner')}</span>
          <button type="button" className="btn btn-primary btn-xs" onClick={() => setModal({ kind: 'conflict', notebookId: nb.id })}>{t('conflictResolve')}</button>
        </div>
      )}

      <div className="ed-body">
        <nav className="ed-rail" aria-label={t('toolSettings')}>
          {TOOL_GROUP_1.map(id => (
            <button
              key={id} type="button" className={`rail-btn ${tool === id ? 'is-active' : ''}`} onClick={() => chooseTool(id)}
              disabled={isViewer && !VIEWER_TOOLS.includes(id)} aria-label={t(TOOL_LABEL[id]!)} aria-pressed={tool === id} title={t(TOOL_LABEL[id]!)}
              data-testid={`tool-${id}`}
            >
              {TOOL_ICON[id]}
            </button>
          ))}
          <button type="button" className="rail-btn" onClick={() => imageInputRef.current?.click()} disabled={!canEdit} aria-label={t('toolImage')} title={t('toolImage')} data-testid="tool-image">
            <ImageIcon size={18} />
          </button>
          <span className="rail-sep" />
          {TOOL_GROUP_2.map(id => (
            <button
              key={id} type="button" className={`rail-btn ${tool === id ? 'is-active' : ''}`} onClick={() => chooseTool(id)}
              disabled={isViewer} aria-label={t(TOOL_LABEL[id]!)} aria-pressed={tool === id} title={t(TOOL_LABEL[id]!)} data-testid={`tool-${id}`}
            >
              {TOOL_ICON[id]}
            </button>
          ))}
          <span className="rail-sep" />
          {TOOL_GROUP_3.map(id => (
            <button
              key={id} type="button" className={`rail-btn ${tool === id ? 'is-active' : ''}`} onClick={() => chooseTool(id)}
              aria-label={t(TOOL_LABEL[id]!)} aria-pressed={tool === id} title={t(TOOL_LABEL[id]!)} data-testid={`tool-${id}`}
            >
              {TOOL_ICON[id]}
            </button>
          ))}
          <span className="rail-sep rail-sep-panels desktop-only" />
          {PANELS.map(p => (
            <button
              key={p.id} type="button" className={`rail-btn panel-btn ${panel === p.id ? 'is-active' : ''}`} onClick={() => togglePanel(p.id)}
              aria-label={t(p.label)} aria-pressed={panel === p.id} title={t(p.label)} data-testid={`panel-btn-${p.id}`}
            >
              {p.icon}
            </button>
          ))}
        </nav>

        <ContinuousStage
          ref={stageHandleRef}
          nb={nb}
          revision={activeRev}
          pageIndex={pageIndex}
          tool={tool}
          style={style}
          readOnly={isViewer}
          editing={editingEl}
          ruler={ruler}
          initialPage={pageIndexRef.current}
          scrollRequest={scrollRequest}
          callbacks={stageCallbacks}
        />
        {job && (
          <div className="job-bar ed-job" role="status" aria-live="polite" data-testid="job-bar">
            <Loader2 size={17} className="spin" />
            <span className="job-label">{job.label}</span>
            {job.total > 0 && (
              <>
                <div className="job-progress"><div className="job-progress-fill" style={{ width: `${Math.min(100, Math.round((job.current / job.total) * 100))}%` }} /></div>
                <span className="job-count">{job.current}/{job.total}</span>
              </>
            )}
          </div>
        )}

        {panel && (
          <>
            <div className="panel-backdrop" onClick={() => setPanel(null)} />
            <aside className="ed-panel" data-testid="panel" data-panel={panel} aria-label={panelMeta ? t(panelMeta.label) : ''}>
              <header className="panel-head">
                <h3>{panelMeta?.icon}{panelMeta ? t(panelMeta.label) : ''}</h3>
                <button type="button" className="icon-btn sm" onClick={() => setPanel(null)} aria-label={t('close')} title={t('close')} data-testid="panel-close"><X size={17} /></button>
              </header>
              <div className="panel-body">{panelBody}</div>
            </aside>
          </>
        )}
      </div>

      {canEdit && (
        <EditorDock
          tool={tool}
          style={style}
          onStyle={patch => setStyle(s => ({ ...s, ...patch }))}
          onTextStyle={(patch: Partial<TextStyleOptions>) => setStyle(s => ({ ...s, text: { ...s.text, ...patch } }))}
          editingEl={editingEl?.el ?? null}
          onEditPatch={editPatch}
          selectionCount={selCount}
          canPaste={canPaste}
          actions={dockActions}
        />
      )}

      <input ref={imageInputRef} type="file" accept="image/*" hidden data-testid="editor-image-input"
        onChange={e => { const f = e.target.files?.[0]; if (f) void insertImage(f); }} />

      {present && <PresentationOverlay nb={nb} startIndex={pageIndex} onClose={() => setPresent(false)} />}
      {layoutOpen && <LayoutDialog nb={nb} pageIndex={pageIndex} onApply={applyLayout} onClose={() => setLayoutOpen(false)} />}
    </div>
  );
}
