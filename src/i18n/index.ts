import { en, type TKey, type Dict } from './en';
import { ar } from './ar';
import type { CoverPattern, Language, PageSizeId, PaperType, PenStyle, TextFont } from '../types';

export type { TKey };
export type TFunc = (key: TKey, vars?: Record<string, string | number>) => string;
export type { Dict };

const dicts: Record<Language, Dict> = { en, ar };

export function translate(lang: Language, key: TKey, vars?: Record<string, string | number>): string {
  const dict = dicts[lang] || en;
  let s: string = dict[key] ?? en[key] ?? key;
  if (vars) {
    for (const [k, v] of Object.entries(vars)) s = s.split(`{${k}}`).join(String(v));
  }
  return s;
}

export function createT(lang: Language): TFunc {
  return (key, vars) => translate(lang, key, vars);
}

export const dirFor = (lang: Language): 'rtl' | 'ltr' => (lang === 'ar' ? 'rtl' : 'ltr');

export const PAPER_LABEL: Record<PaperType, TKey> = {
  blank: 'paperBlank', ruled: 'paperRuled', grid: 'paperGrid', dots: 'paperDots', cornell: 'paperCornell',
  planner: 'paperPlanner', music: 'paperMusic', isometric: 'paperIsometric', checklist: 'paperChecklist',
};
export const SIZE_LABEL: Record<PageSizeId, TKey> = {
  a4: 'sizeA4', a5: 'sizeA5', letter: 'sizeLetter', square: 'sizeSquare',
};
export const PATTERN_LABEL: Record<CoverPattern, TKey> = {
  plain: 'patternPlain', dots: 'patternDots', lines: 'patternLines', grid: 'patternGrid', waves: 'patternWaves', diagonal: 'patternDiagonal',
};
export const PEN_LABEL: Record<PenStyle, TKey> = {
  ballpoint: 'styleBallpoint', fountain: 'styleFountain', pencil: 'stylePencil', brush: 'styleBrush', wavy: 'styleWavy', dotted: 'styleDotted',
};
export const FONT_LABEL: Record<TextFont, TKey> = {
  sans: 'fontSans', serif: 'fontSerif', hand: 'fontHand', mono: 'fontMono', arabic: 'fontArabic',
};
