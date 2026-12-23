import { Bookmark, Check, ChevronLeft, ChevronRight, CloudOff, FileImage, Layers, Library as Shelf, PanelRight, Redo2, RefreshCw, Search, Settings, Share, Sticker, Undo2 } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef } from 'react';
import type { CanvasController } from '../engine/canvasController';
import { selectionCount } from '../engine/selection';
import { closeNotebook, copySelection, exportNotes, flushSaves, goToPage, redo, removeSelection, setBookmark, setTool, undo } from '../state/actions';
import { currentNotebook, currentPage, getState, setState, useApp } from '../state/store';
import type { ToolId } from '../types';
import { EMPTY_SELECTION } from '../engine/selection';
import { CanvasStage } from './CanvasStage';
import { PagesDrawer } from './PagesDrawer';
import { StickersDrawer } from './StickersDrawer';
import { ToolDock } from './ToolDock';
import { IconButton, Popover } from './ui';

const KEYS: Record<string, ToolId> = { p: 'fountain', b: 'ballpoint', h: 'highlighter', e: 'eraser', s: 'shape', c: 'tape', l: 'lasso', t: 'text', x: 'laser', m: 'hand' };

function useShortcuts(): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const target = e.target as HTMLElement;
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName) || getState().modal) return;
      const key = e.key.toLowerCase();
      const command = e.metaKey || e.ctrlKey;
      const selected = selectionCount(getState().selection) > 0;
      if (command && key === 'z') (e.shiftKey ? redo : undo)();
      else if (command && key === 'y') redo();
      else if (command && key === 'd' && selected) copySelection();
      else if (command && key === 'f') setState({ modal: { kind: 'search' } });
      else if (command) return;
      else if ((key === 'delete' || key === 'backspace') && selected) removeSelection();
      else if (key === 'escape' && selected) setState({ selection: EMPTY_SELECTION });
      else if (key === 'pagedown') goToPage(getState().pageIndex + 1);
      else if (key === 'pageup') goToPage(getState().pageIndex - 1);
      else if (KEYS[key] && !e.altKey) setTool(KEYS[key]);
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}

export function Workspace() {
  const controller = useRef<CanvasController | null>(null);
  const pagesOpen = useApp((s) => s.pagesOpen);
  const stickersOpen = useApp((s) => s.stickersOpen);
  const root = useRef<HTMLDivElement>(null);
  const chrome = useRef<HTMLDivElement>(null);
  useShortcuts();
  // The page and the drawers start below the toolbars, however many rows those take.
  useLayoutEffect(() => {
    const measure = (): void => {
      const height = chrome.current!.offsetHeight + 14;
      root.current!.style.setProperty('--chrome', `${height}px`);
      controller.current?.setTopInset(height);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(chrome.current!);
    measure();
    return () => observer.disconnect();
  }, []);
  return (
    <div ref={root} className="relative h-full overflow-hidden">
      <CanvasStage controllerRef={controller} />
      <div ref={chrome} className="pointer-events-none absolute inset-x-0 top-0 z-20 flex flex-col items-center gap-1.5 px-2 pt-[max(8px,env(safe-area-inset-top))] *:pointer-events-auto">
        <TopBar />
        <ToolDock />
      </div>
      <ZoomBadge onTap={() => controller.current?.toggleZoom()} />
      {pagesOpen && <PagesDrawer />}
      {stickersOpen && <StickersDrawer />}
    </div>
  );
}

function TopBar() {
  const title = useApp((s) => currentNotebook(s)?.title ?? '');
  const pageIndex = useApp((s) => s.pageIndex);
  const count = useApp((s) => s.pages.length);
  const canUndo = useApp((s) => s.canUndo);
  const canRedo = useApp((s) => s.canRedo);
  const pagesOpen = useApp((s) => s.pagesOpen);
  const stickersOpen = useApp((s) => s.stickersOpen);
  const marked = useApp((s) => currentPage(s)?.bookmark !== undefined);
  return (
    <div className="glass relative z-10 flex h-12 w-full max-w-5xl items-center gap-0.5 rounded-2xl px-1.5">
      <IconButton label="Back to shelf" onClick={() => void closeNotebook()}>
        <Shelf size={20} />
      </IconButton>
      <button
        type="button"
        dir="auto"
        title="Edit notebook"
        onClick={() => setState({ modal: { kind: 'notebook', notebookId: getState().notebookId! } })}
        className="min-w-0 truncate rounded-lg px-2 py-1 font-display max-[480px]:hidden text-base font-bold hover:bg-petal"
      >
        {title}
      </button>
      <SaveMark />
      <IconButton label="Search" className="max-[560px]:hidden" onClick={() => setState({ modal: { kind: 'search' } })}>
        <Search size={19} />
      </IconButton>
      <span className="flex-1" />
      <div className="flex items-center">
        <IconButton label="Previous page" className="max-[480px]:hidden" disabled={pageIndex === 0} onClick={() => goToPage(pageIndex - 1)}>
          <ChevronLeft size={20} />
        </IconButton>
        <button
          type="button"
          onClick={() => setState({ pagesOpen: !pagesOpen, stickersOpen: false })}
          className="min-h-9 rounded-lg px-1 text-sm font-bold whitespace-nowrap tabular-nums hover:bg-petal"
          aria-label={`Page ${pageIndex + 1} of ${count}. Show all pages`}
        >
          {pageIndex + 1} / {count}
        </button>
        <IconButton label="Next page" className="max-[480px]:hidden" disabled={pageIndex >= count - 1} onClick={() => goToPage(pageIndex + 1)}>
          <ChevronRight size={20} />
        </IconButton>
        <IconButton
          label={marked ? 'Remove bookmark' : 'Bookmark this page'}
          className="max-[560px]:hidden"
          onClick={() => {
            const page = currentPage();
            if (page) setBookmark(page.id, marked ? null : '');
          }}
        >
          <Bookmark size={19} className={marked ? 'text-rose' : ''} fill={marked ? 'currentColor' : 'none'} />
        </IconButton>
      </div>
      <span className="mx-1 h-6 w-px bg-line max-[480px]:hidden" />
      <IconButton label="Undo" disabled={!canUndo} onClick={undo}>
        <Undo2 size={20} />
      </IconButton>
      <IconButton label="Redo" disabled={!canRedo} onClick={redo}>
        <Redo2 size={20} />
      </IconButton>
      <span className="mx-1 h-6 w-px bg-line max-[480px]:hidden" />
      <IconButton label="Flashcards" className="max-[560px]:hidden" onClick={() => setState({ modal: { kind: 'cards', notebookId: getState().notebookId! } })}>
        <Layers size={20} />
      </IconButton>
      <IconButton label="Stickers" active={stickersOpen} onClick={() => setState({ stickersOpen: !stickersOpen, pagesOpen: false })}>
        <Sticker size={20} />
      </IconButton>
      <IconButton label="Pages" className="max-[480px]:hidden" active={pagesOpen} onClick={() => setState({ pagesOpen: !pagesOpen, stickersOpen: false })}>
        <PanelRight size={20} />
      </IconButton>
      <Popover label="Export" align="end" button={<Share size={20} />}>
        {(close) => (
          <div className="flex w-60 flex-col">
            {(
              [
                ['pdf', 'Whole notebook as PDF'],
                ['page-pdf', 'This page as PDF'],
                ['png', 'This page as picture (PNG)'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => {
                  close();
                  void exportNotes(id);
                }}
                className="flex min-h-11 items-center gap-2 rounded-xl px-3 text-sm font-bold hover:bg-petal"
              >
                {id === 'png' ? <FileImage size={17} /> : <Share size={17} />}
                {label}
              </button>
            ))}
          </div>
        )}
      </Popover>
      <IconButton label="Settings" className="max-[700px]:hidden" onClick={() => setState({ modal: { kind: 'settings' } })}>
        <Settings size={20} />
      </IconButton>
    </div>
  );
}

/** Quiet when all is well; says so only when something needs attention. */
function SaveMark() {
  const save = useApp((s) => s.saveState);
  const sync = useApp((s) => s.syncState);
  if (save === 'error') {
    return (
      <button type="button" onClick={() => void flushSaves()} className="flex min-h-9 items-center gap-1.5 rounded-lg px-2 text-sm font-bold whitespace-nowrap text-[#a8283b] hover:bg-petal">
        <CloudOff size={16} /> Not saved
      </button>
    );
  }
  const label = save === 'saving' ? 'Saving' : sync === 'syncing' ? 'Syncing' : 'Saved';
  return (
    <span role="status" aria-label={label} title={label} className="grid size-8 place-items-center text-[#c9a3b2]">
      {label === 'Saved' ? <Check size={17} /> : <RefreshCw size={15} className="animate-spin" />}
    </span>
  );
}

function ZoomBadge({ onTap }: { onTap: () => void }) {
  const zoom = useApp((s) => s.zoom);
  return (
    <button
      type="button"
      onClick={onTap}
      title="Switch between the whole page and 100%"
      aria-label={`Zoom ${Math.round(zoom * 100)} percent. Switch between the whole page and 100 percent`}
      className="glass absolute bottom-[max(16px,env(safe-area-inset-bottom))] left-4 z-20 min-h-10 min-w-16 rounded-full px-3 text-sm font-extrabold tabular-nums transition duration-200 ease-spring active:scale-95"
    >
      {Math.round(zoom * 100)}%
    </button>
  );
}
