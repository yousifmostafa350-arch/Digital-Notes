import type {
  El, EraserMode, ImageEl, LinkEl, MeasureEl, Notebook, Page, PenStyle, Pt, ShapeEl, ShapeKind, StickyEl, StrokeEl, TextEl, ToolId,
} from '../types';
import { clamp, deepClone, uid } from '../utils';
import {
  cloneWithNewIds, dist, elementAt, elementBounds, estimateTextHeight, hitElement, lassoSelect, rectSelect, rotateElement,
  scaleElement, selectionBounds, splitStrokeByCircle, translateElement, type Box,
} from './geometry';
import { composePage, drawElement, drawStroke } from './render';
import { STICKY_DEFAULT } from '../constants';

const S = 2; // canvas pixels per logical page unit
const MAX_HISTORY = 60;
const TOUCH_HANDLE = 22;

export interface TextStyleOptions {
  font: TextEl['font']; fontSize: number; bold: boolean; italic: boolean; underline: boolean; align: TextEl['align']; color: string;
}
export interface EngineStyle {
  color: string; size: number; opacityPct: number; smoothing: number; pressure: boolean; penStyle: PenStyle;
  hiColor: string; hiSize: number; hiOpacityPct: number;
  eraserSize: number; eraserMode: EraserMode;
  shapeColor: string; shapeSize: number; shapeOpacityPct: number; shapeFill: boolean; shapeFillColor: string;
  text: TextStyleOptions;
  stickyColor: string;
  measureColor: string; measureUnit: 'cm' | 'in';
}

export interface EngineCallbacks {
  onStateChange?: () => void;
  onMutate?: () => void;
  onEditElement?: (el: TextEl | StickyEl, info: { isNew: boolean }) => void;
  onOpenLink?: (url: string) => void;
  onNotice?: (message: string) => void;
  onEditFinished?: () => void;
  /** Pointer went down on this page (used by the book view to make it the active page). */
  onInteract?: () => void;
  /** The page finished composing and was painted to the visible canvas. */
  onRender?: () => void;
}

type HandleId = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';

interface HandlePoint { id: HandleId; x: number; y: number }
function handlePoints(b: Box): HandlePoint[] {
  const cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2;
  return [
    { id: 'nw', x: b.x0, y: b.y0 }, { id: 'n', x: cx, y: b.y0 }, { id: 'ne', x: b.x1, y: b.y0 }, { id: 'e', x: b.x1, y: cy },
    { id: 'se', x: b.x1, y: b.y1 }, { id: 's', x: cx, y: b.y1 }, { id: 'sw', x: b.x0, y: b.y1 }, { id: 'w', x: b.x0, y: cy },
  ];
}

type Current =
  | { kind: 'draw'; id: number; points: Pt[]; previewEl: StrokeEl }
  | { kind: 'shape'; id: number; start: [number, number]; previewEl: ShapeEl }
  | { kind: 'measure'; id: number; start: [number, number]; previewEl: MeasureEl }
  | { kind: 'lasso'; id: number; points: [number, number][]; mode: 'free' | 'rect' }
  | { kind: 'laser'; id: number };

type Drag =
  | { kind: 'move'; id: number; start: [number, number]; orig: El[]; pre: El[]; moved: boolean }
  | { kind: 'resize'; id: number; handle: HandleId; orig: El[]; pre: El[]; bounds: Box; moved: boolean }
  | { kind: 'rotate'; id: number; orig: El[]; pre: El[]; bounds: Box; center: [number, number]; startAngle: number; moved: boolean };

type Session =
  | { kind: 'pan'; id: number; startX: number; startY: number; scrollLeft: number; scrollTop: number }
  | { kind: 'pinch'; startDist: number; startZoom: number; midX: number; midY: number; scrollLeft: number; scrollTop: number }
  | { kind: 'erase'; id: number; pre: El[]; changed: boolean }
  | { kind: 'laser'; id: number };

/** Module-level clipboard so elements can be copied between pages and notebooks. */
let clipboard: El[] = [];

/**
 * Undo/redo stacks live outside the engine instances so history survives when a page engine is
 * unmounted while scrolling far away in the continuous book view (and when it mounts again).
 */
const pageHistory = new Map<string, { u: El[][]; r: El[][] }>();

export class EditorEngine {
  readonly canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private host: HTMLElement | null = null;
  private callbacks: EngineCallbacks = {};
  private ro: ResizeObserver | null = null;

  private doc: Notebook | null = null;
  private pageIndex = 0;
  private base: HTMLCanvasElement = document.createElement('canvas');
  private renderToken = 0;
  private raf = 0;
  private recomposeRaf = 0;

  tool: ToolId = 'pen';
  style!: EngineStyle;
  readOnly = false;
  /** True when this engine owns one page of the continuous vertical book view. */
  bookMode = false;
  /** While another gesture owns the screen (e.g. a two-finger pinch across pages) the engine ignores input. */
  private externalGesture = false;
  zoom = 1;
  fitMode: 'width' | 'page' = 'width';
  private spaceDown = false;

  private selectedIds = new Set<string>();
  private pointers = new Map<number, { x: number; y: number; type: string }>();
  private penCount = 0;
  private cur: Current | null = null;
  private drag: Drag | null = null;
  private session: Session | null = null;
  private editState: { id: string; pre: El[]; preJson: string; isNew: boolean } | null = null;
  private editingId: string | null = null;
  private laser: { x: number; y: number; t: number }[] = [];
  private laserLoop = 0;
  private eraseCursor: [number, number] | null = null;

  constructor(canvas: HTMLCanvasElement, style: EngineStyle, callbacks: EngineCallbacks = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d')!;
    this.style = style;
    this.callbacks = callbacks;
    canvas.style.touchAction = 'none';
    canvas.addEventListener('pointerdown', this.onPointerDown);
    canvas.addEventListener('pointermove', this.onPointerMove);
    canvas.addEventListener('pointerup', this.onPointerUp);
    canvas.addEventListener('pointercancel', this.onPointerUp);
    canvas.addEventListener('pointerleave', this.onPointerLeave);
    canvas.addEventListener('dblclick', this.onDblClick);
    canvas.addEventListener('contextmenu', this.onContextMenu);
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
  }

  // ------------------------------------------------------------------ setup

  /**
   * Put the engine in continuous-book mode: the parent sizes the canvas through CSS, owns
   * zooming/scrolling, and the engine handles only drawing/selection/erase on its own page.
   */
  setBookMode(v: boolean) {
    this.bookMode = v;
    // In book mode CSS classes drive touch-action (hand = native touch scrolling, tools = none).
    this.canvas.style.touchAction = v ? '' : 'none';
  }

  /** Called by the book view when a multi-touch gesture starts or ends. */
  setExternalGesture(active: boolean) {
    this.externalGesture = active;
  }

  /** Cancel any in-progress pointer gesture without committing it (used before pinch/pan). */
  interruptGesture() {
    this.cur = null;
    this.pointers.clear();
    let restored = false;
    if (this.drag) { this.restorePre(this.drag.pre); this.drag = null; restored = true; }
    if (this.session?.kind === 'erase') { this.restorePre(this.session.pre); restored = true; }
    this.session = null;
    this.eraseCursor = null;
    if (restored) void this.recompose(); else this.paint();
  }

  setHost(host: HTMLElement | null) {
    if (this.ro) { this.ro.disconnect(); this.ro = null; }
    this.host = host;
    if (!host || this.bookMode) return;
    this.ro = new ResizeObserver(() => { if (this.page) { this.applyCssSize(); } });
    this.ro.observe(host);
  }

  setCallbacks(cb: EngineCallbacks) { this.callbacks = cb; }
  setStyle(style: EngineStyle) { this.style = style; }

  setDocument(doc: Notebook, pageIndex = 0) {
    this.abortGestures();
    this.doc = doc;
    this.pageIndex = clamp(pageIndex, 0, Math.max(0, doc.pages.length - 1));
    this.selectedIds.clear();
    this.editingId = null; this.editState = null;
    if (!this.bookMode) {
      this.zoom = 1; this.fitMode = 'width';
      if (this.host) { this.host.scrollTop = 0; this.host.scrollLeft = 0; }
      this.applyCssSize();
    }
    void this.recompose();
    this.notify();
  }

  setPageIndex(i: number) {
    if (!this.doc) return;
    if (this.editingId) this.commitEdit();
    this.abortGestures();
    this.pageIndex = clamp(i, 0, this.doc.pages.length - 1);
    this.selectedIds.clear();
    if (!this.bookMode) {
      if (this.host) this.host.scrollTop = 0;
      this.applyCssSize();
    }
    void this.recompose();
    this.notify();
  }

  getPageIndex() { return this.pageIndex; }
  get page(): Page | null { return this.doc?.pages[this.pageIndex] || null; }

  setTool(tool: ToolId) {
    if (this.editingId) this.commitEdit();
    this.tool = tool;
    if (tool !== 'lasso') this.selectedIds.clear();
    this.eraseCursor = null;
    this.canvas.style.cursor = tool === 'hand' ? 'grab' : tool === 'text' ? 'text' : tool === 'laser' ? 'crosshair' : tool === 'eraser' ? 'none' : 'crosshair';
    this.paint();
    this.notify();
  }

  setReadOnly(v: boolean) {
    this.readOnly = v;
    if (v) { this.abortGestures(); this.selectedIds.clear(); this.paint(); }
  }

  private notify() { this.callbacks.onStateChange?.(); }

  // ------------------------------------------------------------------ history

  private stack() {
    const p = this.page!;
    if (!pageHistory.has(p.id)) pageHistory.set(p.id, { u: [], r: [] });
    return pageHistory.get(p.id)!;
  }
  canUndo() { return !!this.page && (pageHistory.get(this.page.id)?.u.length || 0) > 0; }
  canRedo() { return !!this.page && (pageHistory.get(this.page.id)?.r.length || 0) > 0; }
  private pushSnapshot(pre: El[]) {
    const h = this.stack();
    h.u.push(pre);
    if (h.u.length > MAX_HISTORY) h.u.shift();
    h.r = [];
  }
  private pushUndo() { if (this.page) this.pushSnapshot(deepClone(this.page.elements)); }
  private commit(mutate: () => void) {
    if (!this.page || this.readOnly) return;
    this.pushUndo();
    mutate();
    void this.recompose();
    this.notify();
    this.callbacks.onMutate?.();
  }
  undo() {
    const p = this.page; if (!p || this.readOnly) return;
    const h = this.stack(); if (!h.u.length) return;
    this.abortGestures();
    h.r.push(deepClone(p.elements));
    p.elements = h.u.pop()!;
    this.selectedIds.clear();
    void this.recompose(); this.notify(); this.callbacks.onMutate?.();
  }
  redo() {
    const p = this.page; if (!p || this.readOnly) return;
    const h = this.stack(); if (!h.r.length) return;
    this.abortGestures();
    h.u.push(deepClone(p.elements));
    p.elements = h.r.pop()!;
    this.selectedIds.clear();
    void this.recompose(); this.notify(); this.callbacks.onMutate?.();
  }

  // ------------------------------------------------------------------ zoom / view

  private computeBaseWidth(): number {
    const p = this.page;
    const hostW = this.host?.clientWidth || 800;
    const hostH = this.host?.clientHeight || 600;
    const availW = Math.max(200, hostW - 28);
    if (!p) return 600;
    if (this.fitMode === 'page') {
      const availH = Math.max(160, hostH - 96);
      return Math.max(140, Math.min(availW, availH * (p.w / p.h)));
    }
    return Math.max(160, Math.min(availW, p.w));
  }
  private applyCssSize() {
    const p = this.page; if (!p) return;
    if (this.bookMode) return; // the continuous book view sizes the canvas from its layout
    const cssW = Math.round(this.computeBaseWidth() * this.zoom);
    this.canvas.style.width = cssW + 'px';
    this.canvas.style.height = Math.round(cssW * (p.h / p.w)) + 'px';
  }
  /** CSS pixels per logical unit, for positioning HTML overlays above the canvas. */
  getCssScale(): number {
    const p = this.page; if (!p) return 1;
    const rect = this.canvas.getBoundingClientRect();
    return rect.width / p.w || 1;
  }
  getZoom() { return this.zoom; }
  setZoom(z: number) {
    this.abortGestures();
    this.zoom = clamp(z, 0.35, 4);
    this.applyCssSize();
    this.notify();
  }
  zoomBy(f: number) { this.setZoom(this.zoom * f); }
  fitWidth() { this.zoom = 1; this.fitMode = 'width'; this.applyCssSize(); this.notify(); }
  fitPage() { this.zoom = 1; this.fitMode = 'page'; this.applyCssSize(); this.notify(); }
  setSpaceDown(v: boolean) {
    this.spaceDown = v;
    if (this.tool === 'hand') this.canvas.style.cursor = v ? 'grabbing' : 'grab';
    else if (v) this.canvas.style.cursor = 'grab';
    else this.canvas.style.cursor = this.tool === 'eraser' ? 'none' : this.tool === 'text' ? 'text' : 'crosshair';
  }

  // ------------------------------------------------------------------ rendering

  async recompose() {
    const p = this.page; if (!p) return;
    const token = ++this.renderToken;
    try {
      await composePage(p, this.base, S, { hideId: this.editingId || undefined });
    } catch (err) { console.warn('Page compose failed', err); }
    if (token !== this.renderToken) return;
    this.paint();
    this.callbacks.onRender?.();
  }

  private schedulePaint() {
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => { this.raf = 0; this.paint(); });
  }

  /**
   * Coalesced re-composition for gestures that mutate committed elements (erasing, moving,
   * resizing, rotating). `paint()` only blits the cached base image, so without this the
   * canvas would keep showing the pre-gesture page until something else triggered a compose.
   */
  private scheduleRecompose() {
    if (this.recomposeRaf) return;
    this.recomposeRaf = requestAnimationFrame(() => { this.recomposeRaf = 0; void this.recompose(); });
  }

  paint() {
    const p = this.page; if (!p) return;
    const cv = this.canvas;
    const w = p.w * S, h = p.h * S;
    if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
    const ctx = this.ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, w, h);
    if (this.base.width && this.base.height) ctx.drawImage(this.base, 0, 0, w, h);
    else { ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, w, h); }
    ctx.save();
    ctx.scale(S, S);

    // in-progress element preview
    if (this.cur && (this.cur.kind === 'draw' || this.cur.kind === 'shape' || this.cur.kind === 'measure')) {
      ctx.save();
      if (this.cur.kind === 'draw') drawStroke(ctx, this.cur.previewEl);
      else drawElement(ctx, this.cur.previewEl);
      ctx.restore();
    }

    // lasso path
    if (this.cur && this.cur.kind === 'lasso') {
      const pts = this.cur.points;
      if (pts.length) {
        ctx.save();
        ctx.strokeStyle = '#2f6bff'; ctx.fillStyle = 'rgba(47,107,255,0.08)'; ctx.lineWidth = 1.6; ctx.setLineDash([7, 5]);
        if (this.cur.mode === 'rect' && pts.length >= 2) {
          const a = pts[0], b = pts[pts.length - 1];
          ctx.fillRect(a[0], a[1], b[0] - a[0], b[1] - a[1]);
          ctx.strokeRect(a[0], a[1], b[0] - a[0], b[1] - a[1]);
        } else {
          ctx.beginPath(); ctx.moveTo(pts[0][0], pts[0][1]); for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
          if (pts.length > 2) ctx.closePath();
          ctx.fill(); ctx.stroke();
        }
        ctx.restore();
      }
    }

    // selection overlay
    const sel = this.selectedElements();
    if (sel.length && this.tool === 'lasso' && !this.editingId) this.paintSelection(ctx, sel);

    // eraser cursor
    if (this.tool === 'eraser' && this.eraseCursor && !this.readOnly) {
      ctx.save();
      ctx.beginPath(); ctx.arc(this.eraseCursor[0], this.eraseCursor[1], this.style.eraserSize, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(47,107,255,0.10)'; ctx.fill();
      ctx.lineWidth = 1.6; ctx.strokeStyle = '#2f6bff'; ctx.stroke();
      ctx.restore();
    }

    // laser trail
    if (this.laser.length) {
      const now = performance.now();
      ctx.save();
      ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      for (let i = 1; i < this.laser.length; i++) {
        const a = this.laser[i - 1], b = this.laser[i];
        const age = (now - b.t) / 900;
        if (age >= 1) continue;
        const alpha = Math.max(0, 1 - age);
        ctx.strokeStyle = `rgba(255, 59, 92, ${alpha * 0.45})`;
        ctx.lineWidth = 16 * alpha + 4;
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
        ctx.strokeStyle = `rgba(255, 120, 140, ${alpha})`;
        ctx.lineWidth = 5 * alpha + 1.5;
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
      }
      ctx.restore();
    }
    ctx.restore();
  }

  private paintSelection(ctx: CanvasRenderingContext2D, sel: El[]) {
    const b = selectionBounds(sel);
    if (!b) return;
    const pad = 10;
    const x0 = b.x0 - pad, y0 = b.y0 - pad, x1 = b.x1 + pad, y1 = b.y1 + pad;
    ctx.save();
    ctx.strokeStyle = '#2f6bff'; ctx.lineWidth = 1.6; ctx.setLineDash([7, 5]);
    ctx.strokeRect(x0, y0, x1 - x0, y1 - y0);
    ctx.setLineDash([]);
    // rotation handle
    const cx = (x0 + x1) / 2;
    ctx.beginPath(); ctx.moveTo(cx, y0); ctx.lineTo(cx, y0 - 34); ctx.stroke();
    ctx.beginPath(); ctx.arc(cx, y0 - 42, 9, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff'; ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.arc(cx, y0 - 42, 4, 0.6, Math.PI * 1.9); ctx.stroke();
    // resize handles
    for (const hp of handlePoints({ x0, y0, x1, y1 })) {
      ctx.beginPath(); ctx.roundRect(hp.x - 7, hp.y - 7, 14, 14, 3);
      ctx.fillStyle = '#ffffff'; ctx.fill(); ctx.stroke();
    }
    ctx.restore();
  }

  private startLaserLoop() {
    if (this.laserLoop) return;
    const step = () => {
      const now = performance.now();
      this.laser = this.laser.filter(p => now - p.t < 950);
      this.paint();
      if (this.laser.length) this.laserLoop = requestAnimationFrame(step);
      else this.laserLoop = 0;
    };
    this.laserLoop = requestAnimationFrame(step);
  }

  // ------------------------------------------------------------------ selection helpers

  selectedElements(): El[] {
    const p = this.page; if (!p) return [];
    return p.elements.filter(e => this.selectedIds.has(e.id));
  }
  selectionCount() { return this.selectedIds.size; }
  hasClipboard() { return clipboard.length > 0; }
  clearSelection() {
    if (this.editingId) this.commitEdit();
    this.selectedIds.clear(); this.paint(); this.notify();
  }
  private replaceById(updated: El[]) {
    const map = new Map(updated.map(e => [e.id, e]));
    this.page!.elements = this.page!.elements.map(e => map.get(e.id) || e);
  }

  deleteSelection() {
    if (this.readOnly || !this.selectedIds.size || !this.page) return;
    const pre = deepClone(this.page.elements);
    const ids = new Set(this.selectedIds);
    this.page.elements = this.page.elements.filter(e => !ids.has(e.id));
    this.selectedIds.clear();
    this.pushSnapshot(pre);
    void this.recompose(); this.notify(); this.callbacks.onMutate?.();
  }
  duplicateSelection() {
    if (this.readOnly) return;
    const sel = this.selectedElements(); if (!sel.length) { this.callbacks.onNotice?.('none'); return; }
    this.insertClones(cloneWithNewIds(sel), 22);
  }
  copySelection() {
    const sel = this.selectedElements();
    if (!sel.length) return false;
    clipboard = deepClone(sel);
    this.notify();
    this.callbacks.onNotice?.('copied');
    return true;
  }
  cutSelection() { if (this.copySelection()) this.deleteSelection(); }
  paste() {
    if (this.readOnly) return;
    if (!clipboard.length) { this.callbacks.onNotice?.('nothingToPaste'); return; }
    const clones = cloneWithNewIds(clipboard).map(e => translateElement(e, 26, 26));
    clipboard = deepClone(clones);
    this.insertClones(clones, 0, true);
  }
  private insertClones(clones: El[], dx: number, alreadyOffset = false) {
    const p = this.page; if (!p || !clones.length) return;
    const pre = deepClone(p.elements);
    const added = alreadyOffset ? clones : clones.map(e => translateElement(e, dx, dx));
    p.elements = [...p.elements, ...added];
    this.selectedIds = new Set(added.map(e => e.id));
    this.pushSnapshot(pre);
    void this.recompose(); this.notify(); this.callbacks.onMutate?.();
  }
  bringToFront() {
    const p = this.page; if (!p || this.readOnly || !this.selectedIds.size) return;
    const pre = deepClone(p.elements);
    const sel = p.elements.filter(e => this.selectedIds.has(e.id)), rest = p.elements.filter(e => !this.selectedIds.has(e.id));
    p.elements = [...rest, ...sel];
    this.pushSnapshot(pre); void this.recompose(); this.notify(); this.callbacks.onMutate?.();
  }
  sendToBack() {
    const p = this.page; if (!p || this.readOnly || !this.selectedIds.size) return;
    const pre = deepClone(p.elements);
    const sel = p.elements.filter(e => this.selectedIds.has(e.id)), rest = p.elements.filter(e => !this.selectedIds.has(e.id));
    p.elements = [...sel, ...rest];
    this.pushSnapshot(pre); void this.recompose(); this.notify(); this.callbacks.onMutate?.();
  }
  addElement(el: El, select = true) {
    if (!this.page || this.readOnly) return;
    this.commit(() => {
      this.page!.elements = [...this.page!.elements, el];
      if (select) this.selectedIds = new Set([el.id]);
    });
  }
  addImageElement(assetId: string, natW: number, natH: number) {
    const p = this.page; if (!p || this.readOnly) return;
    const maxW = p.w * 0.56, maxH = p.h * 0.56;
    const r = Math.min(1, maxW / Math.max(1, natW), maxH / Math.max(1, natH));
    const w = Math.max(40, natW * r), h = Math.max(40, natH * r);
    const n = p.elements.filter(e => e.kind === 'image').length;
    const x = clamp((p.w - w) / 2 + (n % 5) * 18 - 36, 16, p.w - w - 16);
    const y = clamp((p.h - h) / 2 + (n % 5) * 18 - 36, 16, p.h - h - 16);
    const el: ImageEl = { id: uid(), kind: 'image', assetId, x, y, w, h, rotation: 0, opacity: 1, radius: 6 };
    this.addElement(el, true);
  }
  insertLink(title: string, url: string) {
    const p = this.page; if (!p || this.readOnly) return;
    const w = Math.min(330, p.w - 80), h = 82;
    const n = p.elements.filter(e => e.kind === 'link').length;
    const el: LinkEl = { id: uid(), kind: 'link', x: clamp(p.w / 2 - w / 2 + (n % 4) * 16 - 24, 20, p.w - w - 20), y: clamp(p.h / 2 - h / 2 + (n % 4) * 16 - 24, 20, p.h - h - 20), w, h, title, url, rotation: 0, opacity: 1 };
    this.addElement(el, true);
  }
  insertTextCard(text: string) {
    const p = this.page; if (!p || this.readOnly) return;
    const t = this.style.text;
    const w = Math.min(340, p.w - 80);
    const el: TextEl = { id: uid(), kind: 'text', x: clamp(p.w / 2 - w / 2, 20, p.w - w - 20), y: clamp(p.h / 2 - 80, 20, p.h - 120), w, text, color: t.color, fontSize: t.fontSize, font: t.font, bold: t.bold, italic: t.italic, underline: t.underline, align: t.align, opacity: 1 };
    this.addElement(el, true);
  }

  // ------------------------------------------------------------------ inline editing (text & sticky)

  private startEdit(el: TextEl | StickyEl, pre: El[], isNew: boolean) {
    this.editState = { id: el.id, pre, preJson: JSON.stringify(pre), isNew };
    this.editingId = el.id;
    void this.recompose();
    this.callbacks.onEditElement?.(el, { isNew });
    this.notify();
  }

  private createTextAt(q: [number, number]) {
    const p = this.page!; const t = this.style.text;
    const w = Math.min(360, Math.max(180, p.w - 60));
    const x = clamp(q[0], 16, p.w - w - 16);
    const y = clamp(q[1], 16, p.h - 60);
    const el: TextEl = {
      id: uid(), kind: 'text', x, y, w, text: '', color: t.color, fontSize: t.fontSize, font: t.font,
      bold: t.bold, italic: t.italic, underline: t.underline, align: t.align, opacity: 1,
    };
    const pre = deepClone(p.elements);
    p.elements = [...p.elements, el];
    this.selectedIds.clear();
    this.startEdit(el, pre, true);
  }

  private createStickyAt(q: [number, number]) {
    const p = this.page!;
    const w = Math.min(STICKY_DEFAULT.w, p.w - 40), h = Math.min(STICKY_DEFAULT.h, p.h - 40);
    const x = clamp(q[0] - w / 2, 16, p.w - w - 16);
    const y = clamp(q[1] - h / 2, 16, p.h - h - 16);
    const el: StickyEl = {
      id: uid(), kind: 'sticky', x, y, w, h, text: '', fill: this.style.stickyColor, color: '#3b3320', fontSize: 18, rotation: 0, opacity: 1,
    };
    const pre = deepClone(p.elements);
    p.elements = [...p.elements, el];
    this.selectedIds.clear();
    this.startEdit(el, pre, true);
  }

  /** Patch the element currently being edited (font size, color, text…). */
  updateEditing(patch: Partial<TextEl> & Partial<StickyEl>) {
    if (!this.editingId || !this.page) return;
    const el = this.page.elements.find(e => e.id === this.editingId);
    if (!el) return;
    Object.assign(el, patch);
  }
  getEditingId() { return this.editingId; }

  commitEdit() {
    if (!this.editState || !this.page) { this.editingId = null; return; }
    const st = this.editState, p = this.page;
    this.editState = null; this.editingId = null;
    const el = p.elements.find(e => e.id === st.id);
    if (el && (el.kind === 'text' || el.kind === 'sticky') && !el.text.trim()) {
      p.elements = p.elements.filter(e => e.id !== st.id);
    }
    const changed = JSON.stringify(p.elements) !== st.preJson;
    if (changed) { this.pushSnapshot(st.pre); this.callbacks.onMutate?.(); }
    void this.recompose(); this.notify();
    this.callbacks.onEditFinished?.();
  }

  cancelEdit() {
    if (!this.editState || !this.page) { this.editingId = null; return; }
    const st = this.editState;
    this.editState = null; this.editingId = null;
    this.page.elements = st.pre;
    void this.recompose(); this.notify();
    this.callbacks.onEditFinished?.();
  }

  private onDblClick = (e: MouseEvent) => {
    if (!this.page || this.readOnly) return;
    const q = this.toLogical(e);
    const hit = elementAt(this.page.elements, q, 8);
    if (!hit) return;
    if (hit.kind === 'link') { this.callbacks.onOpenLink?.(hit.url); return; }
    if (hit.kind === 'text' || hit.kind === 'sticky') {
      e.preventDefault();
      // Switch to the lasso tool for visual consistency while editing, but keep text/sticky tool if already chosen.
      if (this.editingId) this.commitEdit();
      this.selectedIds.clear();
      this.startEdit(hit, deepClone(this.page.elements), false);
    }
  };

  /** Called when the user clicks a link card with the hand tool or in read-only mode. */
  openLinkAt(clientX: number, clientY: number): boolean {
    if (!this.page) return false;
    const q = this.toLogical({ clientX, clientY });
    const hit = elementAt(this.page.elements, q, 6);
    if (hit && hit.kind === 'link') { this.callbacks.onOpenLink?.(hit.url); return true; }
    return false;
  }

  // ------------------------------------------------------------------ pointer handling

  private toLogical(e: { clientX: number; clientY: number }): [number, number] {
    const p = this.page!;
    const r = this.canvas.getBoundingClientRect();
    return [((e.clientX - r.left) / (r.width || 1)) * p.w, ((e.clientY - r.top) / (r.height || 1)) * p.h];
  }
  private pressureOf(e: PointerEvent): number {
    if (e.pointerType === 'pen' && e.pressure > 0) return clamp(e.pressure, 0.05, 1);
    return 0.5;
  }

  private abortGestures() {
    this.cur = null;
    let restored = false;
    if (this.drag) { this.restorePre(this.drag.pre); this.drag = null; restored = true; }
    if (this.session?.kind === 'erase') { this.restorePre(this.session.pre); restored = true; }
    this.session = null;
    this.eraseCursor = null;
    // A cancelled erase/drag may already have been composed mid-gesture; re-compose the restored page.
    if (restored) void this.recompose(); else this.paint();
  }
  private restorePre(pre: El[]) { if (this.page) this.page.elements = pre; }

  private onContextMenu = (e: Event) => { if (this.tool !== 'hand') e.preventDefault(); };

  private onKeyDown = (e: KeyboardEvent) => {
    if (e.code === 'Space' && !isTypingTarget(e.target)) { this.setSpaceDown(true); if (document.activeElement === this.canvas || this.canvas.matches(':hover')) e.preventDefault(); }
  };
  private onKeyUp = (e: KeyboardEvent) => { if (e.code === 'Space') this.setSpaceDown(false); };

  private onPointerDown = (e: PointerEvent) => {
    if (this.externalGesture) return; // a pinch / two-finger pan is being handled by the book view
    const p = this.page; if (!p) return;
    this.callbacks.onInteract?.();
    if (this.editingId) { this.commitEdit(); }
    if (e.pointerType === 'pen') this.penCount++;
    if (e.pointerType === 'touch' && this.penCount > 0) return; // palm rejection while a stylus is near
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, type: e.pointerType });

    // Second finger → pinch / pan gesture, cancelling any in-progress stroke.
    if (this.pointers.size === 2) {
      if (this.cur) this.cur = null;
      if (this.drag) { this.restorePre(this.drag.pre); this.drag = null; }
      if (this.session?.kind === 'erase') { this.restorePre(this.session.pre); this.session = null; }
      if (this.bookMode) return; // the book view owns multi-touch zoom / pan
      const [a, b] = [...this.pointers.values()];
      this.session = {
        kind: 'pinch', startDist: Math.max(10, Math.hypot(a.x - b.x, a.y - b.y)), startZoom: this.zoom,
        midX: (a.x + b.x) / 2, midY: (a.y + b.y) / 2,
        scrollLeft: this.host?.scrollLeft || 0, scrollTop: this.host?.scrollTop || 0,
      };
      this.schedulePaint();
      return;
    }
    if (this.pointers.size > 2) return;

    const q = this.toLogical(e) as [number, number];

    // Pan with hand tool, space bar or middle mouse button.
    if (this.tool === 'hand' || this.spaceDown || e.button === 1) {
      // In the book view, touch swipes with the hand tool are native scrolls (momentum included).
      if (this.bookMode && this.tool === 'hand' && !this.spaceDown && e.pointerType === 'touch') return;
      try { this.canvas.setPointerCapture(e.pointerId); } catch { /* ignore */ }
      this.session = { kind: 'pan', id: e.pointerId, startX: e.clientX, startY: e.clientY, scrollLeft: this.host?.scrollLeft || 0, scrollTop: this.host?.scrollTop || 0 };
      this.canvas.style.cursor = 'grabbing';
      return;
    }
    if (e.button > 0 && e.pointerType === 'mouse') return;

    if (this.tool === 'laser') {
      try { this.canvas.setPointerCapture(e.pointerId); } catch { /* ignore */ }
      this.session = { kind: 'laser', id: e.pointerId };
      this.laser.push({ x: q[0], y: q[1], t: performance.now() });
      this.startLaserLoop();
      return;
    }

    if (this.readOnly) return; // viewers can pan, zoom, present and use the laser, but not modify pages

    try { this.canvas.setPointerCapture(e.pointerId); } catch { /* ignore */ }

    if (this.tool === 'text') {
      e.preventDefault();
      const hit = elementAt(p.elements, q, 6);
      if (hit && (hit.kind === 'text' || hit.kind === 'sticky')) this.startEdit(hit, deepClone(p.elements), false);
      else this.createTextAt(q);
      return;
    }
    if (this.tool === 'sticky') {
      e.preventDefault();
      const hit = elementAt(p.elements, q, 6);
      if (hit && hit.kind === 'sticky') this.startEdit(hit, deepClone(p.elements), false);
      else if (hit && hit.kind === 'text') this.startEdit(hit, deepClone(p.elements), false);
      else this.createStickyAt(q);
      return;
    }
    if (this.tool === 'eraser') {
      const pre = deepClone(p.elements);
      this.session = { kind: 'erase', id: e.pointerId, pre, changed: false };
      this.eraseCursor = q;
      this.eraseAt(q);
      this.paint();
      return;
    }
    if (this.tool === 'lasso') { this.lassoPointerDown(e, q, p); return; }

    if (['line', 'arrow', 'rect', 'ellipse', 'triangle', 'diamond'].includes(this.tool)) {
      const shape = this.tool as ShapeKind;
      const el: ShapeEl = {
        id: uid(), kind: 'shape', shape, color: this.style.shapeColor, size: this.style.shapeSize,
        fill: this.style.shapeFill ? this.style.shapeFillColor : null, x1: q[0], y1: q[1], x2: q[0], y2: q[1], opacity: this.style.shapeOpacityPct / 100,
      };
      this.cur = { kind: 'shape', id: e.pointerId, start: q, previewEl: el };
      return;
    }
    if (this.tool === 'measure') {
      const el: MeasureEl = { id: uid(), kind: 'measure', x1: q[0], y1: q[1], x2: q[0], y2: q[1], color: this.style.measureColor, size: 2, unit: this.style.measureUnit, opacity: 1 };
      this.cur = { kind: 'measure', id: e.pointerId, start: q, previewEl: el };
      return;
    }
    if (this.tool === 'pen' || this.tool === 'highlighter') {
      const isHi = this.tool === 'highlighter';
      const pt: Pt = [q[0], q[1], this.pressureOf(e)];
      const el: StrokeEl = {
        id: uid(), kind: 'stroke', tool: isHi ? 'highlighter' : this.style.penStyle,
        color: isHi ? this.style.hiColor : this.style.color, size: isHi ? this.style.hiSize : this.style.size,
        opacity: (isHi ? this.style.hiOpacityPct : this.style.opacityPct) / 100, points: [pt], pressure: this.style.pressure, smoothing: this.style.smoothing,
      };
      this.cur = { kind: 'draw', id: e.pointerId, points: [pt], previewEl: el };
      return;
    }
  };

  private lassoPointerDown(e: PointerEvent, q: [number, number], p: Page) {
    const sel = this.selectedElements();
    if (sel.length) {
      const b = selectionBounds(sel)!;
      const pad = 10;
      const box = { x0: b.x0 - pad, y0: b.y0 - pad, x1: b.x1 + pad, y1: b.y1 + pad };
      const cx = (box.x0 + box.x1) / 2;
      // Dragging inside the selection (with a small tolerance so thin strokes and
      // measures stay grabbable) always moves it; handles live on the outer band.
      const grab = 8;
      if (q[0] >= b.x0 - grab && q[0] <= b.x1 + grab && q[1] >= b.y0 - grab && q[1] <= b.y1 + grab) {
        this.drag = { kind: 'move', id: e.pointerId, start: q, orig: deepClone(sel), pre: deepClone(p.elements), moved: false };
        return;
      }
      // rotate handle
      if (Math.hypot(q[0] - cx, q[1] - (box.y0 - 42)) <= TOUCH_HANDLE) {
        this.drag = { kind: 'rotate', id: e.pointerId, orig: deepClone(sel), pre: deepClone(p.elements), bounds: b, center: [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2], startAngle: Math.atan2(q[1] - (b.y0 + b.y1) / 2, q[0] - (b.x0 + b.x1) / 2), moved: false };
        return;
      }
      for (const hp of handlePoints(box)) {
        if (Math.hypot(q[0] - hp.x, q[1] - hp.y) <= TOUCH_HANDLE) {
          this.drag = { kind: 'resize', id: e.pointerId, handle: hp.id, orig: deepClone(sel), pre: deepClone(p.elements), bounds: b, moved: false };
          return;
        }
      }
      if (q[0] >= box.x0 && q[0] <= box.x1 && q[1] >= box.y0 && q[1] <= box.y1) {
        this.drag = { kind: 'move', id: e.pointerId, start: q, orig: deepClone(sel), pre: deepClone(p.elements), moved: false };
        return;
      }
    }
    const hit = elementAt(p.elements, q, 8);
    if (hit) {
      if (e.shiftKey) { if (this.selectedIds.has(hit.id)) this.selectedIds.delete(hit.id); else this.selectedIds.add(hit.id); this.drag = { kind: 'move', id: e.pointerId, start: q, orig: deepClone(this.selectedElements()), pre: deepClone(p.elements), moved: false }; }
      else { this.selectedIds = new Set([hit.id]); this.drag = { kind: 'move', id: e.pointerId, start: q, orig: [deepClone(hit)], pre: deepClone(p.elements), moved: false }; }
      this.paint(); this.notify();
      return;
    }
    // Start a freehand lasso (Shift = rectangular marquee).
    this.cur = { kind: 'lasso', id: e.pointerId, points: [q], mode: e.shiftKey ? 'rect' : 'free' };
  }

  private eraseAt(q: [number, number]) {
    const p = this.page, sess = this.session;
    if (!p || !sess || sess.kind !== 'erase') return;
    const r = this.style.eraserSize;
    const mode = this.style.eraserMode;
    let changed = false;
    const next: El[] = [];
    for (const el of p.elements) {
      if (el.locked) { next.push(el); continue; }
      if (el.kind === 'stroke') {
        if (mode === 'stroke') {
          if (hitElement(el, q, Math.max(6, r * 0.45))) { changed = true; continue; }
          next.push(el); continue;
        }
        // partial eraser: quick bbox reject
        const b = elementBounds(el);
        if (q[0] + r < b.x0 || q[0] - r > b.x1 || q[1] + r < b.y0 || q[1] - r > b.y1) { next.push(el); continue; }
        const pieces = splitStrokeByCircle(el.points, q[0], q[1], r);
        if (pieces.length === 0) { changed = true; continue; }
        if (pieces.length === 1 && pieces[0].length === el.points.length) {
          // check whether first/last points moved (trimmed ends)
          const a = pieces[0], o = el.points;
          const same = Math.abs(a[0][0] - o[0][0]) < 1e-6 && Math.abs(a[0][1] - o[0][1]) < 1e-6 && Math.abs(a[a.length - 1][0] - o[o.length - 1][0]) < 1e-6 && Math.abs(a[a.length - 1][1] - o[o.length - 1][1]) < 1e-6;
          if (same) { next.push(el); continue; }
        }
        changed = true;
        pieces.forEach((pts, i) => next.push({ ...el, id: i === 0 ? el.id : uid(), points: pts }));
      } else {
        if (hitElement(el, q, mode === 'stroke' ? Math.max(6, r * 0.5) : r)) { changed = true; continue; }
        next.push(el);
      }
    }
    if (changed) {
      sess.changed = true;
      p.elements = next;
      this.scheduleRecompose();
    }
  }

  private onPointerMove = (e: PointerEvent) => {
    if (this.externalGesture) return;
    const p = this.page; if (!p) return;
    if (this.pointers.has(e.pointerId)) this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, type: e.pointerType });
    const sess = this.session;

    if (sess?.kind === 'pinch') {
      if (this.pointers.size >= 2) {
        const [a, b] = [...this.pointers.values()];
        const distNow = Math.max(10, Math.hypot(a.x - b.x, a.y - b.y));
        const midX = (a.x + b.x) / 2, midY = (a.y + b.y) / 2;
        const nextZoom = clamp(sess.startZoom * (distNow / sess.startDist), 0.35, 4);
        const host = this.host;
        let newScrollLeft = sess.scrollLeft, newScrollTop = sess.scrollTop;
        if (host) {
          const hr = host.getBoundingClientRect();
          const fx = sess.midX - hr.left, fy = sess.midY - hr.top;
          newScrollLeft = (sess.scrollLeft + fx) * (nextZoom / sess.startZoom) - (midX - hr.left);
          newScrollTop = (sess.scrollTop + fy) * (nextZoom / sess.startZoom) - (midY - hr.top);
        }
        this.zoom = nextZoom;
        this.applyCssSize();
        if (host) { host.scrollLeft = Math.max(0, newScrollLeft); host.scrollTop = Math.max(0, newScrollTop); }
        this.notify();
      }
      return;
    }
    if (sess?.kind === 'pan') {
      if (e.pointerId !== sess.id) return;
      if (this.host) {
        this.host.scrollLeft = sess.scrollLeft - (e.clientX - sess.startX);
        this.host.scrollTop = sess.scrollTop - (e.clientY - sess.startY);
      }
      return;
    }
    if (sess?.kind === 'laser') {
      if (e.pointerId !== sess.id) return;
      const q = this.toLogical(e);
      this.laser.push({ x: q[0], y: q[1], t: performance.now() });
      if (this.laser.length > 400) this.laser.splice(0, this.laser.length - 400);
      return;
    }

    const q = this.toLogical(e) as [number, number];

    if (this.tool === 'eraser' && !sess) { this.eraseCursor = q; this.schedulePaint(); }
    if (sess?.kind === 'erase') {
      if (e.pointerId !== sess.id) return;
      this.eraseCursor = q;
      this.eraseAt(q);
      this.schedulePaint();
      return;
    }

    if (this.cur && e.pointerId === this.cur.id) {
      if (this.cur.kind === 'draw') {
        const evts: PointerEvent[] = (() => { try { return e.getCoalescedEvents ? e.getCoalescedEvents() : [e]; } catch { return [e]; } })();
        const list = evts.length ? evts : [e];
        for (const ev of list) {
          const r = this.canvas.getBoundingClientRect();
          const x = ((ev.clientX - r.left) / (r.width || 1)) * p.w, y = ((ev.clientY - r.top) / (r.height || 1)) * p.h;
          const pr = this.pressureOf(ev);
          const pts = this.cur.points;
          const last = pts[pts.length - 1];
          const smooth = clamp(this.style.smoothing, 0, 10);
          if (smooth > 0 && last) {
            const f = 1 / (1 + smooth * 0.22);
            const nx = last[0] + (x - last[0]) * f, ny = last[1] + (y - last[1]) * f;
            if (Math.hypot(nx - last[0], ny - last[1]) > 0.15) pts.push([nx, ny, pr]);
          } else if (!last || Math.hypot(x - last[0], y - last[1]) > 0.1) {
            pts.push([x, y, pr]);
          }
        }
        this.cur.previewEl = { ...this.cur.previewEl, points: this.cur.points };
        this.schedulePaint();
        return;
      }
      if (this.cur.kind === 'shape') {
        let x2 = q[0], y2 = q[1];
        if (e.shiftKey) {
          const dx = x2 - this.cur.start[0], dy = y2 - this.cur.start[1];
          if (this.cur.previewEl.shape === 'line' || this.cur.previewEl.shape === 'arrow') {
            const ang = Math.atan2(dy, dx), len = Math.hypot(dx, dy), snap = Math.round(ang / (Math.PI / 4)) * (Math.PI / 4);
            x2 = this.cur.start[0] + Math.cos(snap) * len; y2 = this.cur.start[1] + Math.sin(snap) * len;
          } else {
            const s = Math.max(Math.abs(dx), Math.abs(dy));
            x2 = this.cur.start[0] + Math.sign(dx || 1) * s; y2 = this.cur.start[1] + Math.sign(dy || 1) * s;
          }
        }
        this.cur.previewEl = { ...this.cur.previewEl, x2, y2 };
        this.schedulePaint();
        return;
      }
      if (this.cur.kind === 'measure') {
        let x2 = q[0], y2 = q[1];
        if (e.shiftKey) {
          const dx = x2 - this.cur.start[0], dy = y2 - this.cur.start[1], ang = Math.atan2(dy, dx), len = Math.hypot(dx, dy), snap = Math.round(ang / (Math.PI / 12)) * (Math.PI / 12);
          x2 = this.cur.start[0] + Math.cos(snap) * len; y2 = this.cur.start[1] + Math.sin(snap) * len;
        }
        this.cur.previewEl = { ...this.cur.previewEl, x2, y2 };
        this.schedulePaint();
        return;
      }
      if (this.cur.kind === 'lasso') {
        if (this.cur.mode === 'rect') {
          if (this.cur.points.length === 1) this.cur.points.push(q);
          else this.cur.points[1] = q;
        } else {
          const last = this.cur.points[this.cur.points.length - 1];
          if (Math.hypot(q[0] - last[0], q[1] - last[1]) > 2) this.cur.points.push(q);
        }
        this.schedulePaint();
        return;
      }
    }

    if (this.drag && e.pointerId === this.drag.id) {
      const d = this.drag;
      if (d.kind === 'move') {
        let dx = q[0] - d.start[0], dy = q[1] - d.start[1];
        if (e.shiftKey) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
        if (Math.abs(dx) + Math.abs(dy) > 0.2) d.moved = true;
        this.replaceById(d.orig.map(el => translateElement(el, dx, dy)));
        this.scheduleRecompose();
      } else if (d.kind === 'resize') {
        const b = d.bounds;
        const W = Math.max(1, b.x1 - b.x0), H = Math.max(1, b.y1 - b.y0);
        const h = d.handle;
        let ox = b.x0, oy = b.y0, sx = 1, sy = 1;
        if (h === 'se') { ox = b.x0; oy = b.y0; sx = (q[0] - ox) / W; sy = (q[1] - oy) / H; }
        else if (h === 'nw') { ox = b.x1; oy = b.y1; sx = (q[0] - ox) / (b.x0 - b.x1); sy = (q[1] - oy) / (b.y0 - b.y1); }
        else if (h === 'ne') { ox = b.x0; oy = b.y1; sx = (q[0] - ox) / W; sy = (q[1] - oy) / (b.y0 - b.y1); }
        else if (h === 'sw') { ox = b.x1; oy = b.y0; sx = (q[0] - ox) / (b.x0 - b.x1); sy = (q[1] - oy) / H; }
        else if (h === 'e') { ox = b.x0; oy = b.y0; sx = (q[0] - ox) / W; sy = 1; }
        else if (h === 'w') { ox = b.x1; oy = b.y0; sx = (q[0] - ox) / (b.x0 - b.x1); sy = 1; }
        else if (h === 's') { ox = b.x0; oy = b.y0; sx = 1; sy = (q[1] - oy) / H; }
        else if (h === 'n') { ox = b.x0; oy = b.y1; sx = 1; sy = (q[1] - oy) / (b.y0 - b.y1); }
        if (e.shiftKey && (h === 'nw' || h === 'ne' || h === 'se' || h === 'sw')) {
          const s = Math.max(Math.abs(sx), Math.abs(sy));
          sx = Math.sign(sx || 1) * s; sy = Math.sign(sy || 1) * s;
        }
        sx = Math.max(0.04, Math.min(20, sx)); sy = Math.max(0.04, Math.min(20, sy));
        if (Math.abs(sx - 1) + Math.abs(sy - 1) > 0.002) d.moved = true;
        this.replaceById(d.orig.map(el => scaleElement(el, ox, oy, sx, sy)));
        this.scheduleRecompose();
      } else if (d.kind === 'rotate') {
        const ang = Math.atan2(q[1] - d.center[1], q[0] - d.center[0]);
        let deg = ((ang - d.startAngle) * 180) / Math.PI;
        if (e.shiftKey) deg = Math.round(deg / 15) * 15;
        // Normalise to (-180, 180]
        while (deg > 180) deg -= 360; while (deg <= -180) deg += 360;
        if (Math.abs(deg) > 0.05) d.moved = true;
        this.replaceById(d.orig.map(el => rotateElement(el, d.center[0], d.center[1], deg)));
        this.scheduleRecompose();
      }
    }
  };

  private onPointerUp = (e: PointerEvent) => {
    if (e.pointerType === 'pen') this.penCount = Math.max(0, this.penCount - 1);
    this.pointers.delete(e.pointerId);
    const sess = this.session;
    if (sess?.kind === 'pinch') { if (this.pointers.size < 2) { this.session = null; this.notify(); } return; }
    if (sess?.kind === 'pan') {
      if (sess.id === e.pointerId) { this.session = null; this.canvas.style.cursor = this.tool === 'hand' ? 'grab' : this.spaceDown ? 'grab' : 'crosshair'; }
      return;
    }
    if (sess?.kind === 'laser') { if (sess.id === e.pointerId) this.session = null; return; }
    if (sess?.kind === 'erase') {
      if (sess.id !== e.pointerId) return;
      this.session = null;
      // Touch and pen lift off the page, so the eraser ring must disappear (mouse keeps it as a hover cursor).
      if (e.pointerType !== 'mouse') this.eraseCursor = null;
      if (sess.changed && this.page) {
        this.pushSnapshot(sess.pre);
        void this.recompose();
        this.notify();
        this.callbacks.onMutate?.();
      } else {
        this.paint();
      }
      return;
    }
    const p = this.page; if (!p) { this.cur = null; this.drag = null; return; }

    if (this.cur && e.pointerId === this.cur.id) {
      const cur = this.cur; this.cur = null;
      if (cur.kind === 'draw') {
        const el = { ...cur.previewEl, points: cur.points.length === 1 ? [cur.points[0], cur.points[0]] : cur.points };
        this.commit(() => { p.elements = [...p.elements, el]; });
      } else if (cur.kind === 'shape' || cur.kind === 'measure') {
        const el = cur.previewEl;
        const far = Math.hypot(el.x2 - el.x1, el.y2 - el.y1) > 3;
        if (far) this.commit(() => { p.elements = [...p.elements, el]; });
        else this.paint();
      } else if (cur.kind === 'lasso') {
        const pts = cur.points;
        let picked: El[] = [];
        if (cur.mode === 'rect' && pts.length >= 2) picked = rectSelect(p.elements, pts[0], pts[pts.length - 1]);
        else if (pts.length >= 3) picked = lassoSelect(p.elements, pts);
        if (e.shiftKey) { for (const el of picked) this.selectedIds.add(el.id); }
        else this.selectedIds = new Set(picked.map(el => el.id));
        this.paint(); this.notify();
      }
      return;
    }
    if (this.drag && e.pointerId === this.drag.id) {
      const d = this.drag; this.drag = null;
      if (d.moved) {
        this.pushSnapshot(d.pre);
        void this.recompose();
        this.notify();
        this.callbacks.onMutate?.();
      } else {
        // click inside selection without moving: keep selection; clicking an already-selected item in a multi-selection keeps it
        this.paint();
      }
      return;
    }
  };

  private onPointerLeave = () => { if (this.eraseCursor) { this.eraseCursor = null; this.schedulePaint(); } };

  // ------------------------------------------------------------------ palette export for tests

  /** Snapshot of everything needed to verify state in automated tests. */
  debugState() {
    return {
      pageIndex: this.pageIndex, zoom: this.zoom, tool: this.tool, editingId: this.editingId,
      selection: this.selectionCount(), canUndo: this.canUndo(), canRedo: this.canRedo(),
      elements: this.page?.elements || [],
    };
  }

  destroy() {
    this.abortGestures();
    this.renderToken++;
    if (this.raf) cancelAnimationFrame(this.raf);
    if (this.recomposeRaf) cancelAnimationFrame(this.recomposeRaf);
    if (this.laserLoop) cancelAnimationFrame(this.laserLoop);
    if (this.ro) this.ro.disconnect();
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    this.canvas.removeEventListener('pointermove', this.onPointerMove);
    this.canvas.removeEventListener('pointerup', this.onPointerUp);
    this.canvas.removeEventListener('pointercancel', this.onPointerUp);
    this.canvas.removeEventListener('pointerleave', this.onPointerLeave);
    this.canvas.removeEventListener('dblclick', this.onDblClick);
    this.canvas.removeEventListener('contextmenu', this.onContextMenu);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
  }
}

function isTypingTarget(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  if (!el || !el.tagName) return false;
  return ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName) || el.isContentEditable;
}

/** Preload helper so the editor can ensure image elements are decoded before first paint. */
export { elementBounds, estimateTextHeight };
export type { ImageEl };
