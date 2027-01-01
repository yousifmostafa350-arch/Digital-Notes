import { useEffect, useRef, useState } from 'react';
import { FileSearch, Search, X } from 'lucide-react';
import { useT } from '../../hooks';
import { searchNotebook, type PageHit } from '../../search';
import type { Notebook } from '../../types';
import type { TKey } from '../../i18n';

const KIND_LABEL: Record<PageHit['kind'], TKey> = {
  text: 'hitText', sticky: 'hitSticky', pdf: 'hitPdf', link: 'hitLink',
};

function Highlight({ text, query }: { text: string; query: string }) {
  const q = query.trim();
  if (!q) return <>{text}</>;
  const i = text.toLowerCase().indexOf(q.toLowerCase());
  if (i < 0) return <>{text}</>;
  return <>{text.slice(0, i)}<mark>{text.slice(i, i + q.length)}</mark>{text.slice(i + q.length)}</>;
}

export function SearchPanel({ nb, onJump }: { nb: Notebook; onJump: (pageIndex: number) => void }) {
  const t = useT();
  const [q, setQ] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => { const id = window.setTimeout(() => inputRef.current?.focus(), 80); return () => window.clearTimeout(id); }, []);

  const query = q.trim();
  const hits = query ? searchNotebook(nb, query) : [];
  const groups: { pageIndex: number; hits: PageHit[] }[] = [];
  for (const h of hits) {
    const last = groups[groups.length - 1];
    if (last && last.pageIndex === h.pageIndex) last.hits.push(h);
    else groups.push({ pageIndex: h.pageIndex, hits: [h] });
  }

  return (
    <div className="panel-pad">
      <div className="search-box panel-search">
        <Search size={16} />
        <input ref={inputRef} type="search" value={q} onChange={e => setQ(e.target.value)} placeholder={t('searchNotebookPlaceholder')} aria-label={t('searchPanelTitle')} data-testid="panel-search-input" />
        {q && <button type="button" className="search-clear" onClick={() => { setQ(''); inputRef.current?.focus(); }} aria-label={t('clearSearch')}><X size={14} /></button>}
      </div>
      {!query && (
        <div className="panel-empty small">
          <FileSearch size={26} />
          <p>{t('searchPanelPlaceholder')}</p>
        </div>
      )}
      {query && (
        <p className="panel-count" data-testid="panel-search-count">{t('searchResultsCount', { count: hits.length })}</p>
      )}
      {query && hits.length === 0 && (
        <div className="panel-empty small">
          <FileSearch size={26} />
          <p>{t('searchNoResults', { query })}</p>
        </div>
      )}
      <div className="hit-groups">
        {groups.map(g => (
          <section key={g.pageIndex} className="hit-group">
            <h4>{t('pageLabel', { n: g.pageIndex + 1 })}</h4>
            {g.hits.map((h, i) => (
              <button key={i} type="button" className="hit hit-card" onClick={() => onJump(g.pageIndex)}>
                <span className="hit-kind">{t(KIND_LABEL[h.kind])}</span>
                <span className="hit-snippet"><Highlight text={h.snippet} query={query} /></span>
              </button>
            ))}
          </section>
        ))}
      </div>
      <p className="hint">{t('searchHintOcr')}</p>
    </div>
  );
}
