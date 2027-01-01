import type { ReactNode } from 'react';
import { PX_PER_CM } from '../constants';

/** Centimetre ruler that sits just above a page canvas. */
export function RulerOverlay({ pageW, scale }: { pageW: number; scale: number }) {
  const step = PX_PER_CM * scale;
  const count = Math.floor(pageW / PX_PER_CM);
  const items: ReactNode[] = [];
  for (let i = 0; i <= count * 2; i++) {
    const cm = i / 2;
    const major = i % 10 === 0;
    const mid = i % 10 === 5;
    items.push(
      <i key={i} className={major ? 'major' : mid ? 'mid' : ''} style={{ left: `${cm * step}px` }}>
        {major && cm > 0 ? cm : ''}
      </i>,
    );
  }
  return <div className="ed-ruler" aria-hidden="true" style={{ width: `${pageW * scale}px` }} data-testid="ruler">{items}</div>;
}
