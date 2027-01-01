import type { PaperType } from '../types';

/** Tiny CSS-drawn preview of a paper template. */
export function PaperSwatch({ paper }: { paper: PaperType }) {
  return <span className={`paper-swatch ps-${paper}`} aria-hidden="true"><i /></span>;
}
