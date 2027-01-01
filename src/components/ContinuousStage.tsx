import {
  forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState,
  type MutableRefObject, type ReactNode,
} from 'react';
import { Loader2, Minus, Plus } from 'lucide-react';
import { EditorEngine, type EngineStyle } from '../editor/engine';
import {
  activePageAt, anchorAt, clampBookZoom, computeBookLayout, visibleRange,
  DEFAULT_BOOK_GAP, DEFAULT_BOOK_PAD_TOP, type BookLayout, type FitMode, type LayoutPageBox,
} from '../editor/continuousLayout';
import { useT } from '../hooks';
import { clamp } from '../utils';
import { InlineEditor } from './InlineEditor';
import { RulerOverlay } from './RulerOverlay';
import type { Notebook, Page, StickyEl, TextEl, ToolId } from '../types';

export interface StageCallbacks {
  onRegisterEngine: (pageId: string, engine: EditorEngine | null) => void;
  onActivePageChange: (index: number) => void;
  onInteract: (index: number) => void;
  onEditElement: (pageId: string, pageIndex: number, el: TextEl | StickyEl) => void;
  onEditFinished: (pageId: string) => void;
  onEditPatch: (pageId: string, patch: Partial<TextEl> & Partial<StickyEl>) => void;
  onCommitEdit: (pageId: string) => void;
  onCancelEdit: (pageId: string) => void;
  onMutate: () => void;
  onOpenLink: (url: string) => void;
  onNotice: (code: string) => void;
  onEngineState: (pageIndex: number) => void;
  onZoomChange: (pct: number) => void;
}

export interface ContinuousStageProps {
  nb: Notebook;
  /** Bumped whenever notebook structure/pages change so sizes and jumps stay in sync. */
  revision: number;
  /** Currently active / read page (0-based). */
  pageIndex: number;
  tool: ToolId;
  style: EngineStyle;
  readOnly: boolean;
  editing: { pageId: string; pageIndex: number; el: TextEl | StickyEl } | null;
  ruler: boolean;
  initialPage: number;
  /** Programmatic scroll request (page panels, search, add/delete/move, initial open). */
  scrollRequest: { page: number; nonce: number } | null;
  callbacks: StageCallbacks;
}

export interface StageHandle {
  zoomBy: (factor: number) => void;
  setZoom: (z: number) => void;
  fitWidth: () => void;
  fitPage: () => void;
  getZoom: () => number;
  recomposeAll: () => void;
}

type ZoomAnchor = { pageIndex: number; u: number; v: number; dx: number; dy: number };

interface PinchGesture {
  startDist: number;
  startZoom: number;
  anchor: { pageIndex: number; u: number; v: number };
  lastX: number;
  lastY: number;
}

const EMPTY_LAYOUT: BookLayout = {
  ready: false, viewportW: 0, viewportH: 0, contentWidth: 0, totalHeight: 0, pages: [],
};

interface PageSlotProps {
  nb: Notebook;
  page: Page;
  index: number;
  box: LayoutPageBox;
  active: boolean;
  tool: ToolId;
  style: EngineStyle;
  readOnly: boolean;
  ruler: boolean;
  editing: { pageId: string; el: TextEl | StickyEl } | null;
  scrollRef: MutableRefObject<HTMLDivElement | null>;
  externalRef: MutableRefObject<boolean>;
  registerEngine: (pageId: string, engine: EditorEngine | null) => void;
  cbRef: MutableRefObject<StageCallbacks>;
}

/**
 * One page of the continuous book: its own canvas + engine so any visible page can be written
 * on, erased, highlighted or selected directly. Only pages near the viewport are mounted.
 */
function PageSlot({
  nb, page, index, box, active, tool, style, readOnly, ruler, editing, scrollRef, externalRef, registerEngine, cbRef,
}: PageSlotProps) {
  const t = useT();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<EditorEngine | null>(null);
  const [ready, setReady] = useState(false);

  const pageRef = useRef(page); pageRef.current = page;
  const indexRef = useRef(index); indexRef.current = index;
  const nbRef = useRef(nb); nbRef.current = nb;
  const toolRef = useRef(tool); toolRef.current = tool;
  const styleRef = useRef(style); styleRef.current = style;
  const readOnlyRef = useRef(readOnly); readOnlyRef.current = readOnly;
  const loadedRef = useRef<{ page: Page | null; nbId: string }>({ page: null, nbId: '' });
  const pageId = page.id;

  // Create the engine once per page id; the page itself can be swapped by a sync pull.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const eng = new EditorEngine(canvas, styleRef.current, {
      onStateChange: () => cbRef.current.onEngineState(indexRef.current),
      onMutate: () => cbRef.current.onMutate(),
      onEditElement: el => cbRef.current.onEditElement(pageId, indexRef.current, el),
      onOpenLink: url => cbRef.current.onOpenLink(url),
      onNotice: code => cbRef.current.onNotice(code),
      onEditFinished: () => cbRef.current.onEditFinished(pageId),
      onInteract: () => cbRef.current.onInteract(indexRef.current),
      onRender: () => setReady(true),
    });
    engineRef.current = eng;
    eng.setBookMode(true);
    eng.setHost(scrollRef.current);
    eng.setExternalGesture(externalRef.current);
    eng.setReadOnly(readOnlyRef.current);
    eng.setTool(toolRef.current);
    eng.setDocument({ ...nbRef.current, pages: [pageRef.current] }, 0);
    loadedRef.current = { page: pageRef.current, nbId: nbRef.current.id };
    registerEngine(pageId, eng);
    return () => {
      const cur = engineRef.current;
      engineRef.current = null;
      if (cur) {
        try { if (cur.getEditingId()) cur.commitEdit(); } catch { /* ignore */ }
        cur.destroy();
      }
      registerEngine(pageId, null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pageId]);

  useEffect(() => { engineRef.current?.setTool(tool); }, [tool]);
  useEffect(() => { engineRef.current?.setStyle(style); }, [style]);
  useEffect(() => { engineRef.current?.setReadOnly(readOnly); }, [readOnly]);

  // Follow store swaps (sync pull / conflict resolution) where the page object is replaced.
  useEffect(() => {
    const eng = engineRef.current;
    if (!eng) return;
    if (loadedRef.current.page === page && loadedRef.current.nbId === nb.id) return;
    loadedRef.current = { page, nbId: nb.id };
    setReady(false);
    eng.setDocument({ ...nb, pages: [page] }, 0);
  }, [page, nb]);

  const scale = page.w > 0 ? box.width / page.w : 1;
  const isSticky = editing?.el.kind === 'sticky';

  return (
    <div
      className={`ed-slot ${active ? 'is-active' : ''}`}
      style={{ top: box.top, left: box.left, width: box.width, height: box.height }}
      data-page-index={index}
      data-testid={`page-slot-${index}`}
      data-active={active ? 'true' : 'false'}
      data-ready={ready ? 'true' : 'false'}
    >
      {ruler && active && <RulerOverlay pageW={page.w} scale={scale} />}
      <canvas
        ref={canvasRef}
        className={`ed-canvas tool-${tool}`}
        data-testid={active ? 'editor-canvas' : 'page-canvas'}
        data-page-index={index}
        aria-label={t('pageLabel', { n: index + 1 })}
      />
      {!ready && (
        <div className="page-loading" aria-hidden="true" data-testid={`page-loading-${index}`}>
          <Loader2 size={18} className="spin" />
          <span className="sr-only">{t('pageLoading')}</span>
        </div>
      )}
      {editing && (
        <InlineEditor
          key={editing.el.id}
          el={editing.el}
          scale={scale}
          placeholder={isSticky ? t('stickyPlaceholder') : t('textPlaceholder')}
          onChangeText={text => cbRef.current.onEditPatch(pageId, { text })}
          onCommit={() => cbRef.current.onCommitEdit(pageId)}
          onCancel={() => cbRef.current.onCancelEdit(pageId)}
        />
      )}
      <span className="slot-num" aria-hidden="true">{index + 1}</span>
    </div>
  );
}

/**
 * Continuous vertical PDF/notebook reader and annotator. Pages are stacked with their original
 * proportions, scroll/swipe naturally, and the current page is derived from what is visible.
 */
export const ContinuousStage = forwardRef<StageHandle, ContinuousStageProps>(function ContinuousStage({
  nb, revision, pageIndex, tool, style, readOnly, editing, ruler, initialPage, scrollRequest, callbacks,
}, ref) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const enginesRef = useRef(new Map<string, EditorEngine>());
  const cbRef = useRef(callbacks);
  cbRef.current = callbacks;

  const n = nb.pages.length;
  const initPage = clamp(initialPage, 0, Math.max(0, n - 1));

  const [size, setSize] = useState({ w: 0, h: 0 });
  const [zoom, setZoom] = useState(1);
  const [fitMode, setFitMode] = useState<FitMode>('width');
  const [range, setRange] = useState(() => ({ start: Math.max(0, initPage - 1), end: Math.min(n - 1, initPage + 1) }));

  const layoutRef = useRef<BookLayout>(EMPTY_LAYOUT);
  const zoomRef = useRef(1);
  const fitModeRef = useRef<FitMode>('width');
  const pendingAnchorRef = useRef<ZoomAnchor | null>(null);
  const handledJumpRef = useRef<number>(-1);
  const activeIndexRef = useRef(pageIndex);
  const externalRef = useRef(false);
  const activeTouchPointersRef = useRef<Set<number>>(new Set());
  const gestureRef = useRef<PinchGesture | null>(null);

  activeIndexRef.current = pageIndex;

  // ---------------------------------------------------------------- measurements
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const apply = () => setSize(prev => {
      const w = el.clientWidth, h = el.clientHeight;
      return prev.w === w && prev.h === h ? prev : { w, h };
    });
    apply();
    const ro = new ResizeObserver(apply);
    ro.observe(el);
    window.addEventListener('orientationchange', apply);
    return () => { ro.disconnect(); window.removeEventListener('orientationchange', apply); };
  }, []);

  // ---------------------------------------------------------------- layout
  // Height-only edits (ink strokes) must not change the layout object, so depend on a compact key.
  const dimsKey = useMemo(() => nb.pages.map(p => `${p.id}:${p.w}x${p.h}`).join('|'), [nb.pages, revision]);
  const sidePad = size.w <= 900 ? 10 : 14;
  const padBottom = Math.max(170, Math.round(size.h * 0.92));
  const layout = useMemo(() => computeBookLayout(nb.pages, {
    viewportW: size.w, viewportH: size.h, zoom, fitMode,
    gap: DEFAULT_BOOK_GAP, padTop: DEFAULT_BOOK_PAD_TOP, padBottom, sidePad,
  }), [nb.pages, nb.pages.length, dimsKey, size.w, size.h, zoom, fitMode, padBottom, sidePad]);
  layoutRef.current = layout;

  const syncFromScroll = useCallback(() => {
    const el = scrollRef.current;
    const lay = layoutRef.current;
    if (!el || !lay.ready) return;
    const r = visibleRange(lay, el.scrollTop, el.clientHeight, 1);
    setRange(prev => (prev.start === r.start && prev.end === r.end ? prev : r));
    const act = activePageAt(lay, el.scrollTop, el.clientHeight);
    if (act !== activeIndexRef.current) {
      activeIndexRef.current = act;
      cbRef.current.onActivePageChange(act);
    }
  }, []);

  const jumpTo = useCallback((el: HTMLElement, lay: BookLayout, index: number) => {
    if (!lay.ready || !lay.pages.length) return;
    const idx = clamp(index, 0, lay.pages.length - 1);
    const p = lay.pages[idx];
    const vh = el.clientHeight;
    const top = p.height + 24 <= vh ? p.top - (vh - p.height) / 2 : p.top - 12;
    el.scrollTop = clamp(top, 0, Math.max(0, lay.totalHeight - el.clientHeight));
    el.scrollLeft = clamp(p.left + p.width / 2 - el.clientWidth / 2, 0, Math.max(0, lay.contentWidth - el.clientWidth));
  }, []);

  // After every layout change: run a pending jump, restore the zoom anchor, or just resync.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el || !layout.ready) return;
    const anchor = pendingAnchorRef.current;
    if (scrollRequest && handledJumpRef.current !== scrollRequest.nonce) {
      handledJumpRef.current = scrollRequest.nonce;
      pendingAnchorRef.current = null;
      jumpTo(el, layout, scrollRequest.page);
    } else if (anchor) {
      pendingAnchorRef.current = null;
      const i = clamp(anchor.pageIndex, 0, layout.pages.length - 1);
      const p = layout.pages[i];
      if (p) {
        el.scrollTop = clamp(p.top + anchor.v * p.height - anchor.dy, 0, Math.max(0, layout.totalHeight - el.clientHeight));
        el.scrollLeft = clamp(p.left + anchor.u * p.width - anchor.dx, 0, Math.max(0, layout.contentWidth - el.clientWidth));
      }
    }
    syncFromScroll();
  }, [layout, scrollRequest, jumpTo, syncFromScroll]);

  // ---------------------------------------------------------------- zoom / view
  const captureAnchorAt = useCallback((clientX?: number, clientY?: number) => {
    const el = scrollRef.current;
    const lay = layoutRef.current;
    if (!el || !lay.ready || !lay.pages.length) return;
    const sr = el.getBoundingClientRect();
    const px = clientX ?? sr.left + el.clientWidth / 2;
    const py = clientY ?? sr.top + el.clientHeight / 2;
    const a = anchorAt(lay, px - sr.left + el.scrollLeft, py - sr.top + el.scrollTop);
    if (a) pendingAnchorRef.current = { ...a, dx: px - sr.left, dy: py - sr.top };
  }, []);

  const setView = useCallback((mode: FitMode, nextZoom: number, point?: { x: number; y: number }) => {
    const z = clampBookZoom(nextZoom);
    if (mode === fitModeRef.current && Math.abs(z - zoomRef.current) < 0.0005) return;
    captureAnchorAt(point?.x, point?.y);
    zoomRef.current = z;
    fitModeRef.current = mode;
    setZoom(z);
    setFitMode(mode);
    cbRef.current.onZoomChange(Math.round(z * 100));
  }, [captureAnchorAt]);

  useImperativeHandle(ref, () => ({
    zoomBy: f => setView(fitModeRef.current, zoomRef.current * f),
    setZoom: z => setView(fitModeRef.current, z),
    fitWidth: () => setView('width', 1),
    fitPage: () => setView('page', 1),
    getZoom: () => zoomRef.current,
    recomposeAll: () => { for (const eng of enginesRef.current.values()) void eng.recompose(); },
  }), [setView]);

  // Ctrl/Cmd + wheel (trackpad pinch) zooms around the pointer without browser page zoom.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      const factor = Math.exp(-clamp(e.deltaY, -120, 120) * 0.0026);
      const z = clampBookZoom(zoomRef.current * factor);
      if (Math.abs(z - zoomRef.current) <= 0.0008) return;
      const lay = layoutRef.current;
      const sr = el.getBoundingClientRect();
      const a = anchorAt(lay, e.clientX - sr.left + el.scrollLeft, e.clientY - sr.top + el.scrollTop);
      if (a) pendingAnchorRef.current = { ...a, dx: e.clientX - sr.left, dy: e.clientY - sr.top };
      zoomRef.current = z;
      setZoom(z);
      cbRef.current.onZoomChange(Math.round(z * 100));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  // ---------------------------------------------------------------- multi-touch gestures
  const interruptAll = useCallback(() => {
    for (const eng of enginesRef.current.values()) {
      eng.interruptGesture();
      eng.setExternalGesture(true);
    }
  }, []);
  const releaseExternal = useCallback(() => {
    for (const eng of enginesRef.current.values()) eng.setExternalGesture(false);
  }, []);
  const releaseTouchState = useCallback(() => {
    gestureRef.current = null;
    if (externalRef.current) {
      externalRef.current = false;
      releaseExternal();
    }
  }, [releaseExternal]);

  // Two-finger pinch (zoom) and two-finger drag (pan) while annotating; in hand mode this
  // also keeps pinch working together with native one-finger scrolling.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length < 2 || gestureRef.current) return;
      // Stop the browser from turning a second finger into native scroll/page zoom.
      if (e.cancelable) e.preventDefault();
      const a = e.touches[0], b = e.touches[1];
      const midX = (a.clientX + b.clientX) / 2, midY = (a.clientY + b.clientY) / 2;
      const sr = el.getBoundingClientRect();
      const anchor = anchorAt(layoutRef.current, midX - sr.left + el.scrollLeft, midY - sr.top + el.scrollTop);
      if (!anchor) return;
      gestureRef.current = {
        startDist: Math.max(10, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)),
        startZoom: zoomRef.current, anchor, lastX: midX, lastY: midY,
      };
      if (!externalRef.current) {
        externalRef.current = true;
        interruptAll();
      }
    };
    const onTouchMove = (e: TouchEvent) => {
      const g = gestureRef.current;
      if (!g || e.touches.length < 2) return;
      if (!e.cancelable) {
        // The browser already claimed this gesture (e.g. native scroll in hand mode): let it
        // scroll natively instead of fighting it.
        activeTouchPointersRef.current.clear();
        releaseTouchState();
        return;
      }
      e.preventDefault();
      const a = e.touches[0], b = e.touches[1];
      const midX = (a.clientX + b.clientX) / 2, midY = (a.clientY + b.clientY) / 2;
      const dist = Math.max(10, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY));
      const z = clampBookZoom(g.startZoom * (dist / g.startDist));
      if (Math.abs(z - zoomRef.current) > 0.0008) {
        const sr = el.getBoundingClientRect();
        pendingAnchorRef.current = {
          pageIndex: g.anchor.pageIndex, u: g.anchor.u, v: g.anchor.v,
          dx: midX - sr.left, dy: midY - sr.top,
        };
        zoomRef.current = z;
        setZoom(z);
        cbRef.current.onZoomChange(Math.round(z * 100));
      } else {
        el.scrollLeft -= midX - g.lastX;
        el.scrollTop -= midY - g.lastY;
      }
      g.lastX = midX;
      g.lastY = midY;
    };
    const onTouchEnd = (e: TouchEvent) => {
      if (gestureRef.current && e.touches.length < 2) gestureRef.current = null;
      if (e.touches.length === 0) {
        activeTouchPointersRef.current.clear();
        releaseTouchState();
      }
    };
    el.addEventListener('touchstart', onTouchStart, { passive: false });
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    el.addEventListener('touchend', onTouchEnd, { passive: true });
    el.addEventListener('touchcancel', onTouchEnd, { passive: true });
    return () => {
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
      el.removeEventListener('touchend', onTouchEnd);
      el.removeEventListener('touchcancel', onTouchEnd);
    };
  }, [interruptAll, releaseTouchState]);

  // A second finger landing interrupts any stroke/erase/lasso already in progress before it
  // reaches the page canvas (capture phase), then the touch handlers take over the gesture.
  const onPointerDownCapture = (e: React.PointerEvent) => {
    if (e.pointerType !== 'touch') return;
    activeTouchPointersRef.current.add(e.pointerId);
    if (activeTouchPointersRef.current.size >= 2 && !externalRef.current) {
      externalRef.current = true;
      interruptAll();
    }
  };
  const endTouchPointer = (e: React.PointerEvent) => {
    if (e.pointerType !== 'touch') return;
    activeTouchPointersRef.current.delete(e.pointerId);
    if (activeTouchPointersRef.current.size === 0) releaseTouchState();
  };

  const registerEngine = useCallback((pageId: string, eng: EditorEngine | null) => {
    if (eng) enginesRef.current.set(pageId, eng);
    else enginesRef.current.delete(pageId);
    cbRef.current.onRegisterEngine(pageId, eng);
  }, []);

  // ---------------------------------------------------------------- render
  let start = Math.max(0, range.start);
  let end = Math.min(n - 1, range.end);
  if (editing) {
    if (editing.pageIndex < start) start = editing.pageIndex;
    if (editing.pageIndex > end) end = editing.pageIndex;
  }

  const slots: ReactNode[] = [];
  if (layout.ready) {
    for (let i = start; i <= end && i < n; i++) {
      const page = nb.pages[i];
      const box = layout.pages[i];
      if (!page || !box) continue;
      const editingHere = editing && editing.pageId === page.id ? editing : null;
      slots.push(
        <PageSlot
          key={page.id}
          nb={nb}
          page={page}
          index={i}
          box={box}
          active={i === pageIndex}
          tool={tool}
          style={style}
          readOnly={readOnly}
          ruler={ruler}
          editing={editingHere}
          scrollRef={scrollRef}
          externalRef={externalRef}
          registerEngine={registerEngine}
          cbRef={cbRef}
        />,
      );
    }
  }

  const zoomPct = Math.round(zoom * 100);
  const t = useT();

  return (
    <div className="ed-stage-wrap">
      <div
        className="ed-stage ed-book"
        ref={scrollRef}
        data-testid="stage"
        data-zoom={zoomPct}
        data-fit={fitMode}
        data-page-count={n}
        onScroll={syncFromScroll}
        onPointerDownCapture={onPointerDownCapture}
        onPointerUpCapture={endTouchPointer}
        onPointerCancelCapture={endTouchPointer}
      >
        {layout.ready && (
          <div
            className="ed-flow"
            data-testid="book-flow"
            style={{ width: layout.contentWidth, height: layout.totalHeight }}
          >
            {slots}
          </div>
        )}
      </div>
      <div className="stage-zoom" role="group" aria-label={t('zoomControls')} data-testid="zoom-pill">
        <button type="button" onClick={() => setView(fitModeRef.current, zoomRef.current / 1.15)} aria-label={t('toolZoomOut')} title={t('toolZoomOut')} data-testid="zoom-out-m">
          <Minus size={15} />
        </button>
        <button type="button" className="stage-zoom-val" onClick={() => setView('width', 1)} title={t('toolFit')} data-testid="zoom-reset-m">
          {t('zoomPercent', { value: zoomPct })}
        </button>
        <button type="button" onClick={() => setView(fitModeRef.current, zoomRef.current * 1.15)} aria-label={t('toolZoomIn')} title={t('toolZoomIn')} data-testid="zoom-in-m">
          <Plus size={15} />
        </button>
      </div>
    </div>
  );
});
