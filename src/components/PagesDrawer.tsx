import { Bookmark, Copy, Eraser, GripVertical, MoreHorizontal, NotebookPen, Plus, Trash2, X } from 'lucide-react';
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { releaseCanvas, renderPage } from '../engine/pageRenderer';
import { clearPage, deletePage, duplicatePage, goToPage, movePage, setBookmark } from '../state/actions';
import { setState, useApp } from '../state/store';
import type { Page } from '../types';
import { Button, IconButton, Popover, Segmented } from './ui';

/** Miniature of a page, drawn when it scrolls into view and refreshed shortly after edits. */
export function PageThumb({ page, width }: { page: Page; width: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [near, setNear] = useState(false);
  const drawn = useRef(false);
  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => setNear(!!entry?.isIntersecting), { rootMargin: '300px' });
    observer.observe(canvas.current!);
    return () => observer.disconnect();
  }, []);
  const { content, template, tint } = page;
  useEffect(() => {
    if (!near) return;
    let stale = false;
    const timer = setTimeout(
      () => {
        renderPage(page, (width * 2) / page.width).then(
          (image) => {
            const target = canvas.current;
            if (!stale && target) {
              target.width = image.width;
              target.height = image.height;
              target.getContext('2d')?.drawImage(image, 0, 0);
              drawn.current = true;
            }
            releaseCanvas(image);
          },
          () => undefined,
        );
      },
      drawn.current ? 450 : 0,
    );
    return () => {
      stale = true;
      clearTimeout(timer);
    };
    // `page` changes identity on every edit; only these parts affect the picture.
  }, [near, content, template, tint, width]);
  return <canvas ref={canvas} className="block w-full rounded-md bg-white" style={{ aspectRatio: `${page.width} / ${page.height}` }} />;
}

export function PagesDrawer() {
  const pages = useApp((s) => s.pages);
  const pageIndex = useApp((s) => s.pageIndex);
  const list = useRef<HTMLOListElement>(null);
  const [show, setShow] = useState<'all' | 'marked'>('all');
  const [drag, setDrag] = useState<{ from: number; to: number } | null>(null);

  useEffect(() => {
    list.current?.querySelector('[aria-current=page]')?.scrollIntoView({ block: 'nearest' });
  }, [pageIndex, show]);

  const startDrag = (from: number) => (e: ReactPointerEvent<HTMLElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    setDrag({ from, to: from });
  };
  const moveDrag = (e: ReactPointerEvent<HTMLElement>): void => {
    if (!drag || !list.current) return;
    const rows = [...list.current.children].map((c) => c.getBoundingClientRect());
    let to = rows.findIndex((r) => e.clientY < r.top + r.height / 2);
    if (to === -1) to = rows.length;
    // Dropping just before or after itself leaves the page where it is.
    to = to > drag.from ? to - 1 : to;
    if (to !== drag.to) setDrag({ ...drag, to });
    const box = list.current.getBoundingClientRect();
    if (e.clientY < box.top + 50) list.current.scrollBy(0, -12);
    if (e.clientY > box.bottom - 50) list.current.scrollBy(0, 12);
  };
  const endDrag = (): void => {
    if (drag) movePage(drag.from, drag.to);
    setDrag(null);
  };

  return (
    <aside aria-label="Pages" className="slide-right glass absolute top-(--chrome) right-2 bottom-2 z-30 flex w-60 flex-col rounded-3xl">
      <div className="flex items-center justify-between pt-2 pr-2 pl-5">
        <h2 className="font-display text-lg font-bold">Pages</h2>
        <IconButton label="Close pages" onClick={() => setState({ pagesOpen: false })}>
          <X size={18} />
        </IconButton>
      </div>
      <div className="px-3 pt-1 pb-2">
        <Segmented
          label="Pages to show"
          value={show}
          options={[
            { id: 'all', label: 'All' },
            { id: 'marked', label: 'Bookmarks' },
          ]}
          onChange={setShow}
        />
      </div>
      {show === 'marked' && !pages.some((p) => p.bookmark !== undefined) && (
        <p className="px-5 py-2 text-sm text-ink-soft">No bookmarks yet. Tap the ribbon under a page to keep it here.</p>
      )}
      <ol ref={list} className="flex-1 space-y-3 overflow-y-auto overscroll-contain px-4 py-2">
        {pages.map((page, i) => {
          const marked = page.bookmark !== undefined;
          if (show === 'marked' && !marked) return null;
          const target = drag && drag.to === i && drag.from !== i;
          return (
            <li key={page.id} className={`relative transition-opacity ${drag?.from === i ? 'opacity-40' : ''}`}>
              {target && <span className={`absolute inset-x-0 h-1 rounded-full bg-rose ${drag.to > drag.from ? '-bottom-2.5' : '-top-2'}`} />}
              <button
                type="button"
                aria-label={`Go to page ${i + 1}`}
                aria-current={i === pageIndex ? 'page' : undefined}
                onClick={() => goToPage(i)}
                className={`block w-full rounded-lg border-2 p-0.5 transition ${i === pageIndex ? 'border-[#e58bab]' : 'border-line hover:border-[#f0b3c7]'}`}
              >
                <PageThumb page={page} width={200} />
              </button>
              <div className="flex items-center justify-between">
                {show === 'all' && (
                  <span
                    role="button"
                    tabIndex={0}
                    aria-label={`Move page ${i + 1}. Use the arrow keys, or drag`}
                    title="Drag to reorder"
                    onPointerDown={startDrag(i)}
                    onPointerMove={moveDrag}
                    onPointerUp={endDrag}
                    onPointerCancel={() => setDrag(null)}
                    onKeyDown={(e) => {
                      if (e.key === 'ArrowUp') movePage(i, i - 1);
                      else if (e.key === 'ArrowDown') movePage(i, i + 1);
                      else return;
                      e.preventDefault();
                      e.stopPropagation();
                    }}
                    className="grid size-10 cursor-grab touch-none place-items-center rounded-xl text-ink-soft hover:bg-petal"
                  >
                    <GripVertical size={17} />
                  </span>
                )}
                <span className="text-sm font-bold tabular-nums">{i + 1}</span>
                <IconButton label={marked ? `Remove bookmark from page ${i + 1}` : `Bookmark page ${i + 1}`} onClick={() => setBookmark(page.id, marked ? null : '')}>
                  <Bookmark size={17} className={marked ? 'text-rose' : 'text-ink-soft'} fill={marked ? 'currentColor' : 'none'} />
                </IconButton>
                <PageMenu index={i} pageId={page.id} />
              </div>
              {marked && (
                <input
                  dir="auto"
                  value={page.bookmark}
                  placeholder="Name this page"
                  aria-label={`Bookmark name for page ${i + 1}`}
                  maxLength={80}
                  onChange={(e) => setBookmark(page.id, e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') e.currentTarget.blur();
                  }}
                  className="min-h-10 w-full rounded-xl border border-line bg-white px-3 text-sm font-bold outline-none placeholder:font-semibold placeholder:text-ink-soft focus:border-[#e58bab]"
                />
              )}
            </li>
          );
        })}
      </ol>
      <div className="p-3">
        <Button tone="primary" className="w-full" onClick={() => setState({ modal: { kind: 'page' } })}>
          <Plus size={18} /> Add page
        </Button>
      </div>
    </aside>
  );
}

function PageMenu({ index, pageId }: { index: number; pageId: string }) {
  const items = [
    { label: 'Duplicate', icon: <Copy size={16} />, run: () => duplicatePage(index) },
    { label: 'Change paper', icon: <NotebookPen size={16} />, run: () => setState({ modal: { kind: 'page', pageId } }) },
    { label: 'Clear page', icon: <Eraser size={16} />, run: () => clearPage(index) },
    { label: 'Delete page', icon: <Trash2 size={16} />, run: () => void deletePage(index) },
  ];
  return (
    <Popover label={`Options for page ${index + 1}`} align="end" button={<MoreHorizontal size={18} />}>
      {(close) => (
        <div className="flex w-44 flex-col">
          {items.map((item) => (
            <button
              key={item.label}
              type="button"
              onClick={() => {
                close();
                item.run();
              }}
              className={`flex min-h-10 items-center gap-2 rounded-xl px-3 text-sm font-bold hover:bg-petal ${item.label === 'Delete page' ? 'text-[#a8283b]' : ''}`}
            >
              {item.icon}
              {item.label}
            </button>
          ))}
        </div>
      )}
    </Popover>
  );
}
