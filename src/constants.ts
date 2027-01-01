import type { CoverPattern, PageSizeId, Orientation, PaperType, TextFont, PenStyle } from './types';

export const PAGE_SIZES: Record<PageSizeId, { w: number; h: number }> = {
  a4: { w: 800, h: 1131 },
  a5: { w: 640, h: 905 },
  letter: { w: 816, h: 1056 },
  square: { w: 900, h: 900 },
};

export function pageDimensions(size: PageSizeId, orientation: Orientation = 'portrait') {
  const s = PAGE_SIZES[size] || PAGE_SIZES.a4;
  return orientation === 'landscape' ? { w: s.h, h: s.w } : { w: s.w, h: s.h };
}

/** Logical pixels per centimetre used by the ruler and the measure tool. */
export const PX_PER_CM = 37.795;
export const PX_PER_INCH = 96;

export const PAPERS: PaperType[] = ['blank', 'ruled', 'grid', 'dots', 'cornell', 'planner', 'music', 'isometric', 'checklist'];
export const PAGE_SIZE_IDS: PageSizeId[] = ['a4', 'a5', 'letter', 'square'];

export const COVER_COLORS = [
  '#1f3a68', '#2f55b8', '#4b5fa8', '#6b4fa0', '#8e3b76', '#a83a52',
  '#b4532a', '#a97a1e', '#3f7d4e', '#1f6f6b', '#2d6a80', '#334155',
  '#1b2436', '#5b4636', '#7c2d3a', '#0f5132',
];
export const COVER_PATTERNS: CoverPattern[] = ['plain', 'dots', 'lines', 'grid', 'waves', 'diagonal'];

export const INK_PRESETS = ['#1f2430', '#2459c4', '#c43c52', '#1f8a5b', '#7c4dcc', '#e08a1e'];
export const HIGHLIGHTER_PRESETS = ['#ffe066', '#8ce99a', '#99e9f2', '#ffa8d3', '#d0bfff', '#ffc078'];
export const STICKY_COLORS = ['#fff3a3', '#ffd6a5', '#caffbf', '#9bf6ff', '#ffc6ff', '#e2e8f0'];

export const PEN_STYLES: PenStyle[] = ['ballpoint', 'fountain', 'pencil', 'brush', 'wavy', 'dotted'];

export const FONT_STACKS: Record<TextFont, string> = {
  sans: '"Inter Variable", "Inter", "IBM Plex Sans Arabic", "Segoe UI", Tahoma, sans-serif',
  serif: 'Georgia, "Noto Naskh Arabic", "Times New Roman", serif',
  hand: '"Caveat", "IBM Plex Sans Arabic", "Segoe Script", cursive',
  mono: 'ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace',
  arabic: '"IBM Plex Sans Arabic", "Inter Variable", Tahoma, sans-serif',
};

export function fontCss(font: TextFont, size: number, weight = 400, italic = false): string {
  return `${italic ? 'italic ' : ''}${weight} ${size}px ${FONT_STACKS[font] || FONT_STACKS.sans}`;
}

export const FONT_SIZE_PRESETS = [14, 18, 22, 28, 36, 48, 64];

export const STICKY_DEFAULT = { w: 230, h: 170 };
export const DEFAULT_PAPER_COLOR = '#b9c6e4';
export const HIGHLIGHTER_OPACITY = 0.38;
