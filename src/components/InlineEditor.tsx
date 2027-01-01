import { useEffect, useLayoutEffect, useRef, type CSSProperties } from 'react';
import type { StickyEl, TextEl } from '../types';
import { FONT_STACKS } from '../constants';

interface InlineEditorProps {
  el: TextEl | StickyEl;
  scale: number;
  placeholder: string;
  onChangeText: (text: string) => void;
  onCommit: () => void;
  onCancel: () => void;
}

/** Textarea overlay used to edit text boxes and sticky notes directly on the page. */
export function InlineEditor({ el, scale, placeholder, onChangeText, onCommit, onCancel }: InlineEditorProps) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const isSticky = el.kind === 'sticky';
  const isRtl = /[\u0590-\u08FF]/.test(el.text || '');
  const s = (v: number) => v * scale;

  useEffect(() => {
    const ta = ref.current;
    if (!ta) return;
    ta.focus({ preventScroll: true });
    const len = ta.value.length;
    try { ta.setSelectionRange(len, len); } catch { /* ignore */ }
    // Bring the element into view without scrolling the whole page away (works in the book view).
    const stage = ta.closest('.ed-stage') as HTMLElement | null;
    if (stage) {
      const tr = ta.getBoundingClientRect();
      const sr = stage.getBoundingClientRect();
      if (tr.bottom > sr.bottom - 150) stage.scrollBy({ top: tr.bottom - (sr.bottom - 150), behavior: 'smooth' });
      else if (tr.top < sr.top + 20) stage.scrollBy({ top: tr.top - (sr.top + 20), behavior: 'smooth' });
    }
  }, [el.id]);

  useLayoutEffect(() => {
    const ta = ref.current;
    if (!ta) return;
    ta.style.height = 'auto';
    const lh = Math.max(1, el.fontSize * scale * 1.32);
    if (el.kind === 'sticky') {
      const maxH = Math.max(lh, el.h * scale - 26 * scale);
      ta.style.height = Math.min(Math.max(lh, ta.scrollHeight), maxH) + 'px';
    } else {
      ta.style.height = Math.max(lh, ta.scrollHeight) + 'px';
    }
  }, [el.text, el.fontSize, el.kind, scale, isSticky, el.w, el.kind === 'sticky' ? el.h : 0]);

  if (isSticky) {
    const stickyStyle: CSSProperties = {
      left: s(el.x), top: s(el.y), width: s(el.w), height: s(el.h),
      padding: `${s(13)}px ${s(14)}px`,
      background: el.fill, color: el.color,
      borderRadius: s(6),
      boxShadow: '0 10px 24px rgba(15, 23, 42, 0.22)',
      fontSize: s(el.fontSize), lineHeight: 1.32, fontWeight: 500,
      fontFamily: isRtl ? FONT_STACKS.arabic : FONT_STACKS.sans,
      transform: el.rotation ? `rotate(${el.rotation}deg)` : undefined,
      direction: isRtl ? 'rtl' : 'ltr',
    };
    return (
      <textarea
        ref={ref}
        className="inline-edit is-sticky"
        style={stickyStyle}
        value={el.text}
        placeholder={placeholder}
        spellCheck={false}
        aria-label={placeholder}
        onChange={e => onChangeText(e.target.value)}
        onBlur={() => {
          window.setTimeout(() => {
            const ae = document.activeElement as HTMLElement | null;
            if (ae && ae.closest('[data-keep-edit]')) return;
            onCommit();
          }, 0);
        }}
        onKeyDown={e => {
          e.stopPropagation();
          if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onCancel(); }
          else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); onCommit(); }
        }}
      />
    );
  }

  const textStyle: CSSProperties = {
    left: s(el.x) - s(3), top: s(el.y) - s(2), width: s(el.w) + s(6),
    padding: `${s(2)}px ${s(3)}px`,
    color: el.color,
    background: 'rgba(255, 255, 255, 0.86)',
    outline: `${Math.max(1, s(1.5))}px dashed #2f6bff`,
    outlineOffset: 0,
    borderRadius: s(4),
    fontSize: s(el.fontSize),
    fontFamily: FONT_STACKS[el.font] || FONT_STACKS.sans,
    fontWeight: el.bold ? 700 : 500,
    fontStyle: el.italic ? 'italic' : 'normal',
    textDecoration: el.underline ? 'underline' : 'none',
    lineHeight: 1.32,
    textAlign: el.align,
    transform: el.rotation ? `rotate(${el.rotation}deg)` : undefined,
    direction: isRtl ? 'rtl' : 'ltr',
    opacity: el.opacity ?? 1,
  };
  return (
    <textarea
      ref={ref}
      className="inline-edit is-text"
      style={textStyle}
      value={el.text}
      placeholder={placeholder}
      spellCheck={false}
      aria-label={placeholder}
      rows={1}
      onChange={e => onChangeText(e.target.value)}
      onBlur={() => {
        window.setTimeout(() => {
          const ae = document.activeElement as HTMLElement | null;
          if (ae && ae.closest('[data-keep-edit]')) return;
          onCommit();
        }, 0);
      }}
      onKeyDown={e => {
        e.stopPropagation();
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onCancel(); }
        else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); onCommit(); }
      }}
    />
  );
}
