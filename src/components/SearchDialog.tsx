import { Bookmark, BookOpen, FileText, Layers, LoaderCircle, Search, Type } from 'lucide-react';
import { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { buildIndex, HIT_LIMIT, openHit, search, type Hit, type SearchIndex } from '../state/search';
import { getState, setState } from '../state/store';
import { Dialog, Segmented } from './ui';

const ICONS = { card: Layers, title: BookOpen, bookmark: Bookmark, typed: Type, pdf: FileText };
const PLACES = { card: 'Flashcard', title: 'Notebook name', bookmark: 'Bookmark', typed: 'Typed text', pdf: 'PDF text' };

export function SearchDialog() {
  const [notebookId] = useState(() => getState().notebookId);
  const [scope, setScope] = useState<'here' | 'all'>(notebookId ? 'here' : 'all');
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState<SearchIndex>({ pages: [], pdfs: new Map() });
  const [reading, setReading] = useState(true);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const stop = new AbortController();
    buildIndex(stop.signal, (next, more) => {
      setIndex(next);
      setReading(more);
    }).catch(() => {
      setFailed(true);
      setReading(false);
    });
    return () => stop.abort();
  }, []);

  const settled = useDeferredValue(query);
  const hits = useMemo(() => search(index, settled, scope === 'here' ? notebookId : null), [index, settled, scope, notebookId]);
  const groups = useMemo(() => {
    const byNotebook = new Map<string, Hit[]>();
    for (const hit of hits) byNotebook.set(hit.notebookId, [...(byNotebook.get(hit.notebookId) ?? []), hit]);
    return [...byNotebook];
  }, [hits]);
  const titleOf = (id: string): string => getState().notebooks.find((n) => n.id === id)?.title ?? '';

  return (
    <Dialog title="Search" wide onClose={() => setState({ modal: null })}>
      <label className="flex min-h-12 items-center gap-2.5 rounded-xl border border-line bg-white px-3.5 focus-within:border-[#e58bab] focus-within:ring-2 focus-within:ring-[#f7cddb]">
        <Search size={19} className="shrink-0 text-ink-soft" />
        <input
          autoFocus
          type="search"
          dir="auto"
          enterKeyHint="search"
          autoComplete="off"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search your notes"
          aria-label="Search your notes"
          className="min-w-0 flex-1 bg-transparent text-base outline-none"
        />
      </label>
      {notebookId && (
        <div className="mt-3">
          <Segmented
            label="Where to search"
            value={scope}
            options={[
              { id: 'here', label: 'This notebook' },
              { id: 'all', label: 'All notebooks' },
            ]}
            onChange={setScope}
          />
        </div>
      )}
      <div className="mt-4 h-[min(52dvh,460px)] overflow-y-auto overscroll-contain" aria-live="polite">
        {reading && (
          <p className="mb-3 flex items-center gap-2 text-sm font-semibold text-ink-soft">
            <LoaderCircle size={16} className="animate-spin" /> Still reading your PDFs. More results may appear.
          </p>
        )}
        {failed && <p role="alert">Your notebooks couldn't be read. Close this and try again.</p>}
        {!settled.trim() ? (
          <p className="text-ink-soft">Finds notebook names, bookmarks, flashcards, typed text and the words inside imported PDFs. Handwriting isn't searched, so bookmark the pages you want to find again.</p>
        ) : hits.length === 0 ? (
          !reading && !failed && <p className="text-ink-soft">Nothing found. Try one word, or a shorter part of it.</p>
        ) : (
          <>
            {groups.map(([id, list]) => (
              <section key={id} className="mb-4">
                <h3 dir="auto" className="mb-1 font-display text-base font-bold">
                  {titleOf(id)}
                </h3>
                <ul>
                  {list.map((hit) => {
                    const Icon = ICONS[hit.where];
                    return (
                      <li key={`${hit.where}${hit.pageId ?? hit.cardId ?? ''}`}>
                        <button type="button" onClick={() => void openHit(hit)} className="flex min-h-12 w-full items-center gap-3 rounded-xl px-2.5 py-2 text-start hover:bg-petal">
                          <Icon size={18} className="shrink-0 text-rose" aria-label={PLACES[hit.where]} />
                          <span dir="auto" className="min-w-0 flex-1 break-words">
                            {hit.snippet.before}
                            <mark className="rounded bg-[#ffe9a8] px-0.5 text-inherit">{hit.snippet.match}</mark>
                            {hit.snippet.after}
                          </span>
                          {hit.number && <span className="shrink-0 text-sm font-semibold text-ink-soft tabular-nums">Page {hit.number}</span>}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))}
            {hits.length >= HIT_LIMIT && <p className="text-sm text-ink-soft">Showing the first {HIT_LIMIT}. Add another word to narrow it down.</p>}
          </>
        )}
      </div>
    </Dialog>
  );
}
