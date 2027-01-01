import type { El, LinkEl, MeasureEl, Page, ShapeEl, StickyEl, StrokeEl, TextEl, ImageEl, Pt } from '../types';
import { assets, resolvePageBackground } from './assets';
import { estimateTextHeight, measureValue, rotatePoint } from './geometry';
import { fontCss } from '../constants';

const LINE = '#c5d1e6';
const LINE_SOFT = '#d7e1f0';
const MARGIN = '#eeb3bb';
const DOT = '#9eafcb';

function line(ctx: CanvasRenderingContext2D, x1: number, y1: number, x2: number, y2: number) {
  ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
}

/** Draw a paper template. The caller has already filled the page white and scaled the context. */
export function renderPaper(ctx: CanvasRenderingContext2D, page: Pick<Page, 'w' | 'h' | 'paper'>) {
  const { w, h, paper } = page;
  if (paper === 'blank') return;
  ctx.save();
  ctx.lineWidth = 1;
  ctx.strokeStyle = LINE;
  if (paper === 'ruled') {
    for (let y = 72; y < h - 16; y += 32) line(ctx, 0, y, w, y);
    ctx.strokeStyle = MARGIN; ctx.lineWidth = 1.4; line(ctx, 60, 0, 60, h);
  } else if (paper === 'grid' || paper === 'checklist') {
    const step = paper === 'checklist' ? 46 : 32;
    const start = 64;
    for (let y = start; y < h - 8; y += step) line(ctx, 0, y, w, y);
    if (paper === 'grid') for (let x = 32; x < w; x += 32) line(ctx, x, 0, x, h);
    if (paper === 'checklist') {
      ctx.lineWidth = 1.6; ctx.strokeStyle = '#8fa3c4';
      for (let y = start; y < h - 30; y += step) { ctx.beginPath(); ctx.roundRect(38, y + 10, 18, 18, 4); ctx.stroke(); }
    }
  } else if (paper === 'dots') {
    ctx.fillStyle = DOT;
    for (let y = 40; y < h - 12; y += 32) for (let x = 40; x < w - 12; x += 32) { ctx.beginPath(); ctx.arc(x, y, 1.35, 0, Math.PI * 2); ctx.fill(); }
  } else if (paper === 'cornell') {
    const summaryTop = h - 200;
    ctx.strokeStyle = '#c3b0e8'; ctx.lineWidth = 1.4;
    line(ctx, 190, 60, 190, summaryTop);
    ctx.strokeStyle = LINE; ctx.lineWidth = 1;
    for (let y = 92; y < summaryTop - 8; y += 32) line(ctx, 0, y, w, y);
    line(ctx, 0, 60, w, 60);
    ctx.strokeStyle = '#c3b0e8'; ctx.lineWidth = 1.4; line(ctx, 0, summaryTop, w, summaryTop);
    for (let y = summaryTop + 32; y < h - 8; y += 32) line(ctx, 0, y, w, y);
  } else if (paper === 'planner') {
    ctx.strokeStyle = LINE; ctx.lineWidth = 1;
    // header boxes
    const top = 48, boxH = 84;
    ctx.beginPath(); ctx.roundRect(36, top, w - 72, boxH, 10); ctx.stroke();
    line(ctx, 36 + (w - 72) * 0.42, top, 36 + (w - 72) * 0.42, top + boxH);
    line(ctx, 36 + (w - 72) * 0.72, top, 36 + (w - 72) * 0.72, top + boxH);
    for (let y = top + boxH + 44; y < h - 20; y += 34) line(ctx, 36, y, w - 36, y);
    ctx.fillStyle = '#9eafcb';
    for (let i = 0; i < 3; i++) ctx.fillRect(54 + i * 144, top + 18, 56 - i * 8, 5);
  } else if (paper === 'music') {
    ctx.strokeStyle = '#9fb1cf'; ctx.lineWidth = 1.1;
    const groups = Math.max(3, Math.floor((h - 120) / 150));
    for (let g = 0; g < groups; g++) {
      const top = 80 + g * ((h - 140) / groups);
      for (let i = 0; i < 5; i++) line(ctx, 44, top + i * 11, w - 44, top + i * 11);
      line(ctx, 44, top, 44, top + 44); line(ctx, w - 44, top, w - 44, top + 44);
    }
  } else if (paper === 'isometric') {
    ctx.strokeStyle = LINE_SOFT; ctx.lineWidth = 1;
    const step = 34;
    for (let x = 0; x <= w; x += step) line(ctx, x, 0, x, h);
    const t = Math.tan(Math.PI / 6);
    for (let c = -w * t; c <= h; c += step) { line(ctx, 0, c, w, c + w * t); line(ctx, 0, c + w * t, w, c); }
  }
  ctx.restore();
}

export function wrapText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const out: string[] = [];
  const paragraphs = (text || '').split('\n');
  for (const para of paragraphs) {
    if (!para) { out.push(''); continue; }
    const words = para.split(/(\s+)/).filter(s => s.length > 0);
    let current = '';
    for (const word of words) {
      const test = current + word;
      if (ctx.measureText(test).width > maxWidth && current.trim().length > 0) {
        out.push(current.trimEnd());
        current = /^\s+$/.test(word) ? '' : word;
        let guard = 0;
        while (current && ctx.measureText(current).width > maxWidth && guard++ < 200) {
          let cut = current.length - 1;
          while (cut > 1 && ctx.measureText(current.slice(0, cut)).width > maxWidth) cut--;
          out.push(current.slice(0, cut));
          current = current.slice(cut);
        }
      } else {
        current = test;
      }
    }
    out.push(current.trimEnd());
  }
  return out.length ? out : [''];
}

const isRtlText = (s: string) => /[\u0590-\u08FF]/.test(s || '');

function withRotation(ctx: CanvasRenderingContext2D, rotation: number | undefined, cx: number, cy: number, draw: () => void) {
  if (!rotation) { draw(); return; }
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate((rotation * Math.PI) / 180);
  ctx.translate(-cx, -cy);
  draw();
  ctx.restore();
}

function strokePolyline(ctx: CanvasRenderingContext2D, points: Pt[], widthAt: ((i: number, p: Pt) => number) | null, fixedWidth: number) {
  if (points.length === 1) {
    ctx.beginPath();
    ctx.arc(points[0][0], points[0][1], Math.max(0.4, fixedWidth / 2), 0, Math.PI * 2);
    ctx.fillStyle = ctx.strokeStyle as string;
    ctx.fill();
    return;
  }
  if (!widthAt) {
    ctx.lineWidth = fixedWidth;
    ctx.beginPath();
    ctx.moveTo(points[0][0], points[0][1]);
    if (points.length === 2) { ctx.lineTo(points[1][0], points[1][1]); ctx.stroke(); return; }
    for (let i = 1; i < points.length - 1; i++) {
      const mx = (points[i][0] + points[i + 1][0]) / 2, my = (points[i][1] + points[i + 1][1]) / 2;
      ctx.quadraticCurveTo(points[i][0], points[i][1], mx, my);
    }
    const last = points[points.length - 1];
    ctx.lineTo(last[0], last[1]);
    ctx.stroke();
    return;
  }
  for (let i = 1; i < points.length; i++) {
    const w = (widthAt(i - 1, points[i - 1]) + widthAt(i, points[i])) / 2;
    ctx.lineWidth = Math.max(0.35, w);
    ctx.beginPath();
    ctx.moveTo(points[i - 1][0], points[i - 1][1]);
    ctx.lineTo(points[i][0], points[i][1]);
    ctx.stroke();
  }
}

export function drawStroke(ctx: CanvasRenderingContext2D, el: StrokeEl) {
  const pts = el.points;
  if (!pts.length) return;
  ctx.save();
  ctx.strokeStyle = el.color;
  ctx.fillStyle = el.color;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.globalAlpha = el.opacity ?? 1;
  const size = Math.max(0.3, el.size);

  if (el.tool === 'highlighter') {
    ctx.globalCompositeOperation = 'multiply';
    ctx.lineCap = 'butt';
    strokePolyline(ctx, pts, null, Math.max(6, size * 3.4));
    ctx.restore();
    return;
  }
  if (el.tool === 'pencil') {
    ctx.globalAlpha *= 0.72;
    strokePolyline(ctx, pts, null, Math.max(0.6, size * 0.75));
    ctx.restore();
    return;
  }
  if (el.tool === 'brush') {
    const pressure = el.pressure !== false;
    strokePolyline(ctx, pts, pressure ? (_i, p) => size * 1.85 * (0.4 + (p[2] ?? 0.5) * 1.15) : null, size * 1.85);
    ctx.restore();
    return;
  }
  if (el.tool === 'wavy') {
    const amp = Math.min(8, Math.max(1.8, size * 1.15));
    const wavelength = Math.max(9, size * 2.5);
    ctx.lineWidth = Math.max(0.6, size * 0.85);
    ctx.beginPath();
    let arc = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1];
      const dx = b[0] - a[0], dy = b[1] - a[1];
      const len = Math.hypot(dx, dy);
      if (len < 0.001) continue;
      const nx = -dy / len, ny = dx / len;
      const steps = Math.max(1, Math.ceil(len / 2.5));
      for (let j = 0; j <= steps; j++) {
        const t = j / steps;
        const off = Math.sin(((arc + len * t) / wavelength) * Math.PI * 2) * amp;
        const x = a[0] + dx * t + nx * off, y = a[1] + dy * t + ny * off;
        if (i === 0 && j === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      arc += len;
    }
    ctx.stroke();
    ctx.restore();
    return;
  }
  if (el.tool === 'dotted') {
    const spacing = Math.max(5.5, size * 2.25);
    const radius = Math.max(0.6, size * 0.5);
    let carry = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1];
      const dx = b[0] - a[0], dy = b[1] - a[1];
      const len = Math.hypot(dx, dy);
      if (len < 0.001) continue;
      let d = carry;
      while (d <= len) {
        const t = d / len;
        const r = radius * (el.pressure !== false ? 0.8 + (a[2] + (b[2] - a[2]) * t) * 0.45 : 1);
        ctx.beginPath(); ctx.arc(a[0] + dx * t, a[1] + dy * t, r, 0, Math.PI * 2); ctx.fill();
        d += spacing;
      }
      carry = d - len;
    }
    if (pts.length === 1) { ctx.beginPath(); ctx.arc(pts[0][0], pts[0][1], radius, 0, Math.PI * 2); ctx.fill(); }
    ctx.restore();
    return;
  }
  // ballpoint / fountain
  const pressure = el.pressure !== false;
  if (el.tool === 'fountain' && pressure) {
    strokePolyline(ctx, pts, (_i, p) => size * (0.28 + (p[2] ?? 0.5) * 1.5), size);
  } else if (el.tool === 'fountain') {
    strokePolyline(ctx, pts, null, size * 1.05);
  } else if (pressure) {
    strokePolyline(ctx, pts, (_i, p) => size * (0.72 + (p[2] ?? 0.5) * 0.55), size);
  } else {
    strokePolyline(ctx, pts, null, size);
  }
  ctx.restore();
}

export function shapePolygonPoints(el: Pick<ShapeEl, 'shape' | 'x1' | 'y1' | 'x2' | 'y2'>): [number, number][] {
  const xa = Math.min(el.x1, el.x2), xb = Math.max(el.x1, el.x2), ya = Math.min(el.y1, el.y2), yb = Math.max(el.y1, el.y2);
  switch (el.shape) {
    case 'triangle': return [[(el.x1 + el.x2) / 2, ya], [xb, yb], [xa, yb]];
    case 'diamond': return [[(xa + xb) / 2, ya], [xb, (ya + yb) / 2], [(xa + xb) / 2, yb], [xa, (ya + yb) / 2]];
    default: return [[el.x1, el.y1], [el.x2, el.y2]];
  }
}

export function drawShape(ctx: CanvasRenderingContext2D, el: ShapeEl) {
  ctx.save();
  ctx.globalAlpha = el.opacity ?? 1;
  ctx.strokeStyle = el.color;
  ctx.fillStyle = el.fill || 'transparent';
  ctx.lineWidth = Math.max(0.4, el.size);
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  const xa = Math.min(el.x1, el.x2), xb = Math.max(el.x1, el.x2), ya = Math.min(el.y1, el.y2), yb = Math.max(el.y1, el.y2);
  ctx.beginPath();
  if (el.shape === 'rect') ctx.rect(xa, ya, xb - xa, yb - ya);
  else if (el.shape === 'ellipse') ctx.ellipse((xa + xb) / 2, (ya + yb) / 2, Math.max(0.5, (xb - xa) / 2), Math.max(0.5, (yb - ya) / 2), 0, 0, Math.PI * 2);
  else if (el.shape === 'triangle' || el.shape === 'diamond') {
    const poly = shapePolygonPoints(el);
    ctx.moveTo(poly[0][0], poly[0][1]);
    for (let i = 1; i < poly.length; i++) ctx.lineTo(poly[i][0], poly[i][1]);
    ctx.closePath();
  } else {
    ctx.moveTo(el.x1, el.y1); ctx.lineTo(el.x2, el.y2);
    if (el.shape === 'arrow') {
      const ang = Math.atan2(el.y2 - el.y1, el.x2 - el.x1);
      const h = Math.min(34, Math.max(12, el.size * 4.2));
      ctx.moveTo(el.x2 - h * Math.cos(ang - 0.48), el.y2 - h * Math.sin(ang - 0.48)); ctx.lineTo(el.x2, el.y2);
      ctx.lineTo(el.x2 - h * Math.cos(ang + 0.48), el.y2 - h * Math.sin(ang + 0.48));
      if (el.fill) { ctx.moveTo(el.x2, el.y2); ctx.lineTo(el.x2 - h * Math.cos(ang - 0.48), el.y2 - h * Math.sin(ang - 0.48)); ctx.lineTo(el.x2 - h * Math.cos(ang + 0.48), el.y2 - h * Math.sin(ang + 0.48)); ctx.closePath(); ctx.fill(); ctx.beginPath(); ctx.moveTo(el.x1, el.y1); ctx.lineTo(el.x2, el.y2); }
    }
  }
  if (el.fill && el.shape !== 'line' && el.shape !== 'arrow') ctx.fill();
  ctx.stroke();
  ctx.restore();
}

export function drawMeasure(ctx: CanvasRenderingContext2D, el: MeasureEl) {
  ctx.save();
  ctx.strokeStyle = el.color; ctx.fillStyle = el.color;
  ctx.lineWidth = Math.max(1, el.size * 0.6); ctx.lineCap = 'round';
  ctx.globalAlpha = el.opacity ?? 1;
  const dx = el.x2 - el.x1, dy = el.y2 - el.y1, len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len, ny = dx / len;
  ctx.beginPath();
  ctx.moveTo(el.x1, el.y1); ctx.lineTo(el.x2, el.y2);
  ctx.moveTo(el.x1 - nx * 7, el.y1 - ny * 7); ctx.lineTo(el.x1 + nx * 7, el.y1 + ny * 7);
  ctx.moveTo(el.x2 - nx * 7, el.y2 - ny * 7); ctx.lineTo(el.x2 + nx * 7, el.y2 + ny * 7);
  ctx.stroke();
  const label = measureValue(el).label;
  ctx.font = '600 14px "Inter Variable", "IBM Plex Sans Arabic", system-ui, sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  const tw = ctx.measureText(label).width + 16;
  const mx = (el.x1 + el.x2) / 2, my = (el.y1 + el.y2) / 2;
  ctx.fillStyle = 'rgba(255,255,255,0.94)';
  ctx.beginPath(); ctx.roundRect(mx - tw / 2, my - 12, tw, 24, 8); ctx.fill();
  ctx.strokeStyle = el.color; ctx.lineWidth = 1; ctx.stroke();
  ctx.fillStyle = el.color; ctx.fillText(label, mx, my + 0.5);
  ctx.restore();
}

export function drawText(ctx: CanvasRenderingContext2D, el: TextEl) {
  const font = fontCss(el.font, el.fontSize, el.bold ? 700 : 500, el.italic);
  ctx.save();
  ctx.globalAlpha = el.opacity ?? 1;
  ctx.font = font;
  ctx.fillStyle = el.color;
  ctx.textBaseline = 'top';
  ctx.direction = isRtlText(el.text) ? 'rtl' : 'ltr';
  const lines = wrapText(ctx, el.text || ' ', Math.max(20, el.w));
  const lineHeight = el.fontSize * 1.32;
  const height = Math.max(lineHeight, lines.length * lineHeight) + 4;
  ctx.translate(el.x + el.w / 2, el.y + height / 2);
  if (el.rotation) ctx.rotate((el.rotation * Math.PI) / 180);
  ctx.translate(-(el.x + el.w / 2), -(el.y + height / 2));
  ctx.textAlign = el.align;
  const ax = el.align === 'left' ? el.x : el.align === 'center' ? el.x + el.w / 2 : el.x + el.w;
  for (let i = 0; i < lines.length; i++) {
    const y = el.y + 2 + i * lineHeight;
    if (el.underline && lines[i]) {
      const w = ctx.measureText(lines[i]).width;
      const ux = el.align === 'left' ? ax : el.align === 'center' ? ax - w / 2 : ax - w;
      ctx.fillRect(ux, y + el.fontSize * 1.08, w, Math.max(1, el.fontSize * 0.055));
    }
    ctx.fillText(lines[i], ax, y);
  }
  ctx.restore();
}

export function drawSticky(ctx: CanvasRenderingContext2D, el: StickyEl) {
  ctx.save();
  ctx.globalAlpha = el.opacity ?? 1;
  withRotation(ctx, el.rotation, el.x + el.w / 2, el.y + el.h / 2, () => {
    ctx.save();
    ctx.shadowColor = 'rgba(15, 23, 42, 0.22)'; ctx.shadowBlur = 12; ctx.shadowOffsetY = 4;
    ctx.fillStyle = el.fill;
    ctx.beginPath(); ctx.roundRect(el.x, el.y, el.w, el.h, 6); ctx.fill();
    ctx.restore();
    // folded corner
    const f = Math.min(22, el.w * 0.16, el.h * 0.2);
    ctx.fillStyle = 'rgba(0,0,0,0.08)';
    ctx.beginPath(); ctx.moveTo(el.x + el.w - f, el.y + el.h); ctx.lineTo(el.x + el.w, el.y + el.h - f); ctx.lineTo(el.x + el.w, el.y + el.h); ctx.closePath(); ctx.fill();
    // text
    ctx.beginPath(); ctx.rect(el.x + 10, el.y + 8, el.w - 20, el.h - 16); ctx.clip();
    ctx.font = fontCss(isRtlText(el.text) ? 'arabic' : 'sans', el.fontSize, 500, false);
    ctx.fillStyle = el.color; ctx.textBaseline = 'top'; ctx.textAlign = 'start';
    ctx.direction = isRtlText(el.text) ? 'rtl' : 'ltr';
    const pad = 14;
    const lines = wrapText(ctx, el.text || '', Math.max(20, el.w - pad * 2));
    const lh = el.fontSize * 1.32;
    const maxLines = Math.max(1, Math.floor((el.h - pad * 2) / lh));
    const tx = isRtlText(el.text) ? el.x + el.w - pad : el.x + pad;
    for (let i = 0; i < Math.min(lines.length, maxLines); i++) ctx.fillText(lines[i], tx, el.y + pad + i * lh);
  });
  ctx.restore();
}

export function drawImageEl(ctx: CanvasRenderingContext2D, el: ImageEl) {
  const img = assets.imageSync(el);
  ctx.save();
  ctx.globalAlpha = el.opacity ?? 1;
  const cx = el.x + el.w / 2, cy = el.y + el.h / 2;
  if (el.rotation) { ctx.translate(cx, cy); ctx.rotate((el.rotation * Math.PI) / 180); ctx.translate(-cx, -cy); }
  if (el.radius) {
    ctx.beginPath(); ctx.roundRect(el.x, el.y, el.w, el.h, el.radius); ctx.clip();
  }
  if (img) {
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, el.x, el.y, el.w, el.h);
  } else {
    ctx.fillStyle = '#eef2f8'; ctx.fillRect(el.x, el.y, el.w, el.h);
    ctx.strokeStyle = '#c5d1e6'; ctx.setLineDash([8, 6]); ctx.lineWidth = 2; ctx.strokeRect(el.x + 1, el.y + 1, el.w - 2, el.h - 2);
    ctx.setLineDash([]); ctx.fillStyle = '#8b9bb5'; ctx.font = '600 16px "Inter Variable", sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('Image unavailable', cx, cy);
  }
  ctx.restore();
}

export function drawLink(ctx: CanvasRenderingContext2D, el: LinkEl) {
  ctx.save();
  ctx.globalAlpha = el.opacity ?? 1;
  withRotation(ctx, el.rotation, el.x + el.w / 2, el.y + el.h / 2, () => {
    ctx.save();
    ctx.shadowColor = 'rgba(15,23,42,0.14)'; ctx.shadowBlur = 10; ctx.shadowOffsetY = 3;
    ctx.fillStyle = '#ffffff';
    ctx.beginPath(); ctx.roundRect(el.x, el.y, el.w, el.h, 12); ctx.fill();
    ctx.restore();
    ctx.fillStyle = '#2f6bff';
    ctx.beginPath(); ctx.roundRect(el.x, el.y, 7, el.h, [12, 0, 0, 12]); ctx.fill();
    ctx.strokeStyle = '#d5e0f5'; ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.roundRect(el.x, el.y, el.w, el.h, 12); ctx.stroke();
    ctx.beginPath(); ctx.rect(el.x + 16, el.y, Math.max(10, el.w - 28), el.h); ctx.clip();
    ctx.fillStyle = '#12203a'; ctx.textBaseline = 'middle'; ctx.textAlign = 'start'; ctx.direction = 'ltr';
    ctx.font = '600 17px "Inter Variable", "IBM Plex Sans Arabic", sans-serif';
    ctx.fillText(fitText(ctx, el.title || el.url, el.w - 36), el.x + 20, el.y + el.h * 0.36);
    ctx.fillStyle = '#5b6f90'; ctx.font = '500 12px "Inter Variable", "IBM Plex Sans Arabic", sans-serif';
    ctx.fillText(fitText(ctx, prettyUrl(el.url), el.w - 36), el.x + 20, el.y + el.h * 0.68);
  });
  ctx.restore();
}

function fitText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let t = text;
  while (t.length > 2 && ctx.measureText(t + '…').width > maxWidth) t = t.slice(0, -1);
  return t + '…';
}
function prettyUrl(url: string): string {
  try { const u = new URL(url); return u.hostname.replace(/^www\./, '') + (u.pathname !== '/' ? u.pathname : ''); } catch { return url; }
}

/** Draw one element. The context must already be scaled to logical page units. */
export function drawElement(ctx: CanvasRenderingContext2D, el: El) {
  switch (el.kind) {
    case 'stroke': drawStroke(ctx, el); break;
    case 'shape': drawShape(ctx, el); break;
    case 'measure': drawMeasure(ctx, el); break;
    case 'text': drawText(ctx, el); break;
    case 'sticky': drawSticky(ctx, el); break;
    case 'image': drawImageEl(ctx, el); break;
    case 'link': drawLink(ctx, el); break;
  }
}

export interface ComposeOptions {
  /** Element currently edited in an HTML overlay, hidden from the canvas. */
  hideId?: string;
  /** Replace the page background (used to hide/show while editing). */
  skipElements?: boolean;
}

/**
 * Render a complete page (background + all elements) into `canvas` at `scale` pixels per logical unit.
 * `canvas` may be the visible canvas or any offscreen canvas (thumbnails, PDF export).
 */
export async function composePage(page: Page, canvas: HTMLCanvasElement, scale = 2, opts: ComposeOptions = {}): Promise<void> {
  await assets.preloadImages(page.elements);
  const bg = (page.pdf || page.bgAsset || page.bg) ? await resolvePageBackground(page) : null;
  const w = Math.max(1, Math.round(page.w * scale)), h = Math.max(1, Math.round(page.h * scale));
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable');
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);
  ctx.save();
  ctx.scale(scale, scale);
  ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, page.w, page.h);
  if (bg) ctx.drawImage(bg, 0, 0, page.w, page.h);
  else renderPaper(ctx, page);
  if (!opts.skipElements) {
    for (const el of page.elements) {
      if (opts.hideId && el.id === opts.hideId) continue;
      ctx.save();
      drawElement(ctx, el);
      ctx.restore();
    }
  }
  ctx.restore();
}

/** Compose only the background at a given scale (used for exports and previews). */
export async function composeThumbnail(page: Page, canvas: HTMLCanvasElement, maxDim = 220): Promise<void> {
  const scale = maxDim / Math.max(page.w, page.h);
  await composePage(page, canvas, scale);
}

export { rotatePoint, estimateTextHeight };
