import { useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from './store';
import { createT, dirFor, type TFunc } from './i18n';
import { assets } from './editor/assets';

export function useT(): TFunc {
  const lang = useStore(s => s.settings.language);
  return useMemo(() => createT(lang), [lang]);
}

export function useLang() {
  const lang = useStore(s => s.settings.language);
  return { lang, dir: dirFor(lang), isRtl: lang === 'ar' };
}

/** Resolve an IndexedDB asset id into an object URL (revoked when the cache drops it). */
export function useAssetUrl(assetId: string | undefined | null): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    if (!assetId) { setUrl(null); return; }
    assets.getBlobUrl(assetId).then(u => { if (alive) setUrl(u); }).catch(() => { if (alive) setUrl(null); });
    return () => { alive = false; };
  }, [assetId]);
  return url;
}

/** Reactive media query. */
export function useMediaQuery(query: string): boolean {
  const get = () => { try { return window.matchMedia(query).matches; } catch { return false; } };
  const [matches, setMatches] = useState(get);
  useEffect(() => {
    let mql: MediaQueryList;
    try { mql = window.matchMedia(query); } catch { return; }
    const onChange = () => setMatches(mql.matches);
    setMatches(mql.matches);
    if (mql.addEventListener) mql.addEventListener('change', onChange); else mql.addListener(onChange);
    return () => { if (mql.removeEventListener) mql.removeEventListener('change', onChange); else mql.removeListener(onChange); };
  }, [query]);
  return matches;
}

/** Close a popover/menu when clicking outside of it or pressing Escape. */
export function useDismiss<T extends HTMLElement>(open: boolean, onDismiss: () => void) {
  const ref = useRef<T | null>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const el = ref.current;
      if (el && e.target instanceof Node && !el.contains(e.target)) onDismiss();
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onDismiss(); } };
    // Defer registration so the click that opened the menu does not immediately close it.
    const id = window.setTimeout(() => {
      document.addEventListener('pointerdown', onDown, true);
      document.addEventListener('keydown', onKey, true);
    }, 0);
    return () => {
      window.clearTimeout(id);
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [open, onDismiss, ref]);
  return ref;
}
