import { FileDown, FolderPlus, Heart, Layers, MoreHorizontal, PencilLine, Plus, RotateCcw, Search, Settings, Trash2, UserRound } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { coverById, CoverArt, Lantern, SunCrest } from '../assets/covers';
import { StickerView, stickerById } from '../assets/stickers';
import { dueCount } from '../engine/flashcards';
import { detectDirection } from '../engine/textLayout';
import { deleteFolder, deleteNotebook, emptyTrash, importPdf, openNotebook, restoreNotebook, toggleFolderFavorite, trashNotebook, updateNotebook } from '../state/actions';
import { setState, useApp } from '../state/store';
import { syncConfigured } from '../storage/firebaseSync';
import type { Notebook } from '../types';
import { Button, IconButton, Popover } from './ui';

const NICKNAMES = ['Mimory', "Mariam's Notes", "Mimi's Study Space", 'دفاتر مريومه ✨'];

export function Library() {
  const folders = useApp((s) => s.folders);
  const everything = useApp((s) => s.notebooks);
  const notebooks = useMemo(() => everything.filter((n) => !n.trashedAt), [everything]);
  const trash = useMemo(() => everything.filter((n) => n.trashedAt).sort((a, b) => b.trashedAt! - a.trashedAt!), [everything]);
  const filter = useApp((s) => s.filter);
  const picker = useRef<HTMLInputElement>(null);

  const folder = filter.kind === 'folder' ? folders.find((f) => f.id === filter.id) : undefined;
  const visible = notebooks
    .filter((n) => (filter.kind === 'all' ? true : filter.kind === 'favorites' ? n.favorite : filter.kind === 'folder' && n.folderId === filter.id))
    .sort((a, b) => b.updatedAt - a.updatedAt);
  const tabs = [...folders].sort((a, b) => Number(b.favorite) - Number(a.favorite) || a.createdAt - b.createdAt);

  return (
    <main className="flex h-full flex-col overflow-hidden bg-cream">
      <Header onImport={() => picker.current?.click()} />
      <input
        ref={picker}
        type="file"
        accept="application/pdf,.pdf"
        className="hidden"
        aria-label="Import a PDF"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) void importPdf(file);
        }}
      />
      {/* Only the shelves scroll. The title and the folder tabs stay where they are. */}
      <div className="relative z-10 mx-auto w-full max-w-6xl shrink-0 bg-cream px-5 after:pointer-events-none after:absolute after:inset-x-0 after:top-full after:h-5 after:bg-linear-to-b after:from-cream after:to-transparent sm:px-8">
        <nav aria-label="Folders" className="-mx-1 flex touch-pan-x items-center gap-2 overflow-x-auto overflow-y-hidden overscroll-none px-1 py-3 [scrollbar-width:none]">
          <FolderTab label="All notebooks" count={notebooks.length} active={filter.kind === 'all'} onClick={() => setState({ filter: { kind: 'all' } })} />
          <FolderTab
            label="Favourites"
            color="#E8789C"
            count={notebooks.filter((n) => n.favorite).length}
            active={filter.kind === 'favorites'}
            onClick={() => setState({ filter: { kind: 'favorites' } })}
          />
          {tabs.map((f) => (
            <FolderTab
              key={f.id}
              label={f.title}
              color={f.color}
              favorite={f.favorite}
              count={notebooks.filter((n) => n.folderId === f.id).length}
              active={folder?.id === f.id}
              onClick={() => setState({ filter: { kind: 'folder', id: f.id } })}
            />
          ))}
          <button
            type="button"
            onClick={() => setState({ modal: { kind: 'folder' } })}
            className="flex min-h-11 shrink-0 items-center gap-2 rounded-2xl px-4 text-sm font-bold text-ink-soft transition hover:bg-petal active:scale-95"
          >
            <FolderPlus size={18} /> New folder
          </button>
          {(trash.length > 0 || filter.kind === 'trash') && (
            <FolderTab label="Trash" count={trash.length} active={filter.kind === 'trash'} onClick={() => setState({ filter: { kind: 'trash' } })} />
          )}
        </nav>

        {folder && (
          <div className="flex items-center gap-1 pb-1">
            <h2 dir="auto" className="me-2 font-display text-xl font-bold">
              {folder.title}
            </h2>
            <IconButton label={folder.favorite ? 'Remove from favourites' : 'Add to favourites'} onClick={() => void toggleFolderFavorite(folder.id)}>
              <Heart size={18} className="text-[#e8789c]" fill={folder.favorite ? 'currentColor' : 'none'} />
            </IconButton>
            <IconButton label="Edit folder" onClick={() => setState({ modal: { kind: 'folder', folderId: folder.id } })}>
              <PencilLine size={18} />
            </IconButton>
            <IconButton
              label="Delete folder"
              onClick={() =>
                setState({
                  modal: {
                    kind: 'confirm',
                    title: `Delete "${folder.title}"?`,
                    body: 'The notebooks inside are kept and move back to the main shelf.',
                    action: 'Delete folder',
                    run: () => void deleteFolder(folder.id),
                  },
                })
              }
            >
              <Trash2 size={18} />
            </IconButton>
          </div>
        )}
      </div>

      <div key={folder?.id ?? filter.kind} data-testid="shelves" className="min-h-0 flex-1 overflow-y-auto overscroll-none [scrollbar-width:none]">
        <div className="mx-auto max-w-6xl px-5 pb-16 sm:px-8">
          {filter.kind === 'trash' ? (
            <TrashShelf notebooks={trash} />
          ) : filter.kind === 'favorites' && visible.length === 0 ? (
            <EmptyShelf title="No favourites yet" body="Tap the heart under a notebook to keep it here." />
          ) : (
            <div className="shelves mt-2 grid grid-cols-[repeat(auto-fill,minmax(168px,1fr))]">
              {filter.kind !== 'favorites' && <NewNotebook />}
              {visible.map((n) => (
                <NotebookCard key={n.id} notebook={n} />
              ))}
            </div>
          )}
          {filter.kind === 'folder' && visible.length === 0 && (
            <EmptyShelf title="This folder is ready to fill" body="Make a new notebook, or move one here from its Edit menu." />
          )}
        </div>
      </div>
    </main>
  );
}

function TrashShelf({ notebooks }: { notebooks: Notebook[] }) {
  if (notebooks.length === 0) return <EmptyShelf title="The trash is empty" body="Notebooks you delete wait here until you remove them for good." />;
  const confirm = (title: string, action: string, run: () => void): void =>
    setState({ modal: { kind: 'confirm', title, body: 'All of the pages and drawings are deleted. This can’t be undone.', action, run } });
  const size = notebooks.length === 1 ? '1 notebook' : `${notebooks.length} notebooks`;
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3 pt-3">
        <p className="text-ink-soft">Notebooks stay here until you delete them for good.</p>
        <Button tone="danger" onClick={() => confirm(`Delete ${size} for good?`, 'Empty trash', () => void emptyTrash())}>
          <Trash2 size={18} /> Empty trash
        </Button>
      </div>
      <ul className="mt-3 divide-y divide-line">
        {notebooks.map((n) => (
          <li key={n.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
            <span className="relative h-20 w-[56px] shrink-0 overflow-hidden rounded-l-sm rounded-r-lg shadow-sm">
              <CoverArt id={coverById(n.cover).id} className="absolute inset-0 size-full" />
              <span className="absolute inset-y-0 left-0 w-1.5" style={{ background: n.color }} />
            </span>
            <span className="min-w-32 flex-1">
              <span dir="auto" className="block font-display text-lg font-bold break-words">
                {n.title}
              </span>
              <span className="text-sm font-semibold text-ink-soft">
                {n.pageIds.length} {n.pageIds.length === 1 ? 'page' : 'pages'}, deleted {new Date(n.trashedAt!).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}
              </span>
            </span>
            <Button aria-label={`Restore ${n.title}`} onClick={() => restoreNotebook(n.id)}>
              <RotateCcw size={17} /> Restore
            </Button>
            <IconButton label={`Delete ${n.title} for good`} className="text-[#a8283b]!" onClick={() => confirm(`Delete "${n.title}" for good?`, 'Delete for good', () => void deleteNotebook(n.id))}>
              <Trash2 size={18} />
            </IconButton>
          </li>
        ))}
      </ul>
    </>
  );
}

function Header({ onImport }: { onImport: () => void }) {
  const nickname = useApp((s) => s.nickname);
  const account = useApp((s) => s.account);
  const syncState = useApp((s) => s.syncState);
  const title = NICKNAMES[nickname % NICKNAMES.length]!;
  const arabic = detectDirection(title) === 'rtl';
  return (
    <header className="relative shrink-0 overflow-hidden bg-linear-to-b from-[#fbdfe9] via-petal to-cream pt-[env(safe-area-inset-top)]">
      <svg viewBox="0 0 420 120" className="pointer-events-none absolute top-1 right-3 h-[78px] w-auto max-sm:opacity-40 lg:right-[max(1rem,calc(50%-560px))]" aria-hidden="true">
        <SunCrest x={352} y={62} scale={0.86} soft />
        <Lantern x={262} y={48} scale={0.62} opacity={0.9} />
        <Lantern x={210} y={82} scale={0.42} opacity={0.75} />
        <Lantern x={158} y={36} scale={0.36} opacity={0.65} />
        <Lantern x={104} y={76} scale={0.26} opacity={0.5} />
        <Lantern x={406} y={24} scale={0.36} opacity={0.6} />
      </svg>
      <div className="relative mx-auto flex max-w-6xl flex-wrap items-end justify-between gap-x-6 gap-y-5 px-5 pt-9 pb-6 sm:px-8">
        <div>
          <StickerView sticker={stickerById('bow-pink')!} className="mb-1 -ml-1 h-9 w-auto" />
          <h1>
            <button
              type="button"
              title="Tap to change the name"
              onClick={() => setState({ nickname: (nickname + 1) % NICKNAMES.length })}
              dir={arabic ? 'rtl' : 'ltr'}
              className={`rounded-xl font-display text-[clamp(2rem,5.5vw,3.25rem)] font-bold tracking-tight transition duration-300 ease-spring active:scale-[0.98] ${arabic ? 'leading-[1.35]' : 'leading-[1.15]'}`}
            >
              <span key={title} className="pop inline-block">
                {title}
              </span>
            </button>
          </h1>
        </div>
        <div className="flex items-center gap-2">
          <Button onClick={onImport}>
            <FileDown size={18} /> Import PDF
          </Button>
          <Button tone="primary" onClick={() => setState({ modal: { kind: 'notebook' } })}>
            <Plus size={18} /> New notebook
          </Button>
          <IconButton label="Search" className="size-11! rounded-full! border border-line bg-white" onClick={() => setState({ modal: { kind: 'search' } })}>
            <Search size={20} />
          </IconButton>
          {syncConfigured && (
            <IconButton
              label={account ? 'Your account' : 'Sign in to keep your notes safe'}
              className="relative size-11! rounded-full! border border-line bg-white"
              onClick={() => setState({ modal: { kind: 'account' } })}
            >
              <UserRound size={20} />
              {(!account || syncState === 'error') && <span className="absolute top-0 right-0 size-3 rounded-full border-2 border-white bg-amber" />}
            </IconButton>
          )}
          <IconButton label="Settings" className="size-11! rounded-full! border border-line bg-white" onClick={() => setState({ modal: { kind: 'settings' } })}>
            <Settings size={20} />
          </IconButton>
        </div>
      </div>
    </header>
  );
}

function FolderTab({ label, count, active, color, favorite, onClick }: { label: string; count: number; active: boolean; color?: string; favorite?: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={`flex min-h-11 shrink-0 items-center gap-2 rounded-2xl border px-4 text-sm font-bold transition duration-200 ease-spring active:scale-95 ${active ? 'border-[#f0b3c7] bg-blush text-rose-deep' : 'border-line bg-white text-ink hover:bg-petal'}`}
    >
      {color && (
        <svg viewBox="0 0 24 20" className="h-4 w-5" aria-hidden="true">
          <path d="M2 4a3 3 0 0 1 3-3h4l3 3h7a3 3 0 0 1 3 3v9a3 3 0 0 1-3 3H5a3 3 0 0 1-3-3z" fill={color} />
        </svg>
      )}
      <span dir="auto">{label}</span>
      {favorite && <Heart size={12} fill="currentColor" className="text-[#e8789c]" aria-label="Favourite" />}
      <span className="font-semibold text-ink-soft tabular-nums">{count}</span>
    </button>
  );
}

/** Position of a book on its shelf: every cell is one row tall and the book stands on the plank. */
const CELL = 'flex h-[312px] flex-col items-center';
const BOOK = 'h-[216px] w-[150px]';

function NewNotebook() {
  return (
    <div className={CELL}>
      <button
        type="button"
        onClick={() => setState({ modal: { kind: 'notebook' } })}
        className={`${BOOK} mt-[38px] grid place-items-center rounded-t-xl rounded-br-md rounded-bl-md border-2 border-dashed border-[#e9b7c8] bg-white/70 text-rose transition duration-200 ease-spring hover:bg-petal active:scale-[0.97]`}
      >
        <span className="flex flex-col items-center gap-2 text-sm font-bold">
          <Plus size={26} />
          New notebook
        </span>
      </button>
    </div>
  );
}

function NotebookCard({ notebook }: { notebook: Notebook }) {
  const { id, title, cover, color, favorite, pageIds } = notebook;
  const minimal = coverById(cover);
  return (
    <div className={CELL}>
      <button
        type="button"
        aria-label={`Open ${title}`}
        onClick={() => void openNotebook(id)}
        className={`${BOOK} group relative mt-[38px] origin-bottom rounded-l-md rounded-r-xl transition duration-300 ease-spring hover:-translate-y-1 active:scale-[0.97]`}
      >
        <span className="absolute inset-y-1 -right-1 w-3 rounded-r-lg bg-[linear-gradient(to_right,#f3e9e2,#fffdf9)] shadow-[2px_3px_8px_rgb(120_70_90/0.22)]" />
        <span className="absolute inset-0 overflow-hidden rounded-l-md rounded-r-xl shadow-[0_2px_5px_rgb(120_70_90/0.22)]">
          <CoverArt id={minimal.id} className="absolute inset-0 size-full" />
          <span className="absolute inset-y-0 left-0 w-3.5" style={{ background: color }} />
          <span className="absolute inset-y-0 left-3.5 w-2 bg-linear-to-r from-black/15 to-transparent" />
          <span className="absolute inset-x-0 top-[52%] mr-3 ml-7 grid min-h-14 place-items-center rounded-lg bg-white/93 px-2 py-1.5 shadow-sm">
            <span dir="auto" className="line-clamp-2 text-center font-display text-[14px] leading-snug font-bold text-balance break-words">
              {title}
            </span>
          </span>
        </span>
        {favorite && (
          <svg viewBox="0 0 20 44" className="absolute -top-1.5 right-4 h-11 w-5 drop-shadow-sm" aria-label="Favourite">
            <path d="M0 0h20v44L10 35 0 44z" fill="#E67A9D" />
            <path transform="translate(10 15) scale(.42)" d="M0 12C-15 3-16-6-12-10-8-14-2-12 0-6 2-12 8-14 12-10 16-6 15 3 0 12z" fill="#fff" />
          </svg>
        )}
      </button>
      <div className="mt-3.5 flex w-[150px] items-center justify-between text-[13px] font-semibold text-ink-soft">
        <span className="pl-1">
          {pageIds.length} {pageIds.length === 1 ? 'page' : 'pages'}
        </span>
        <span className="flex">
          <button
            type="button"
            aria-label={favorite ? `Remove ${title} from favourites` : `Add ${title} to favourites`}
            aria-pressed={favorite}
            onClick={() => updateNotebook(id, { favorite: !favorite })}
            className="grid size-9 place-items-center rounded-lg transition duration-200 ease-spring active:scale-90"
          >
            <Heart size={17} className="text-[#e8789c]" fill={favorite ? 'currentColor' : 'none'} />
          </button>
          <NotebookMenu notebook={notebook} />
        </span>
      </div>
    </div>
  );
}

function NotebookMenu({ notebook }: { notebook: Notebook }) {
  const due = dueCount(notebook.cards, Date.now());
  return (
    <Popover label={`Options for ${notebook.title}`} align="end" className="min-h-9! min-w-9!" button={<MoreHorizontal size={18} />}>
      {(close) => (
        <div className="flex w-44 flex-col">
          <button
            type="button"
            className="flex min-h-10 items-center gap-2 rounded-xl px-3 text-sm font-bold text-ink hover:bg-petal"
            onClick={() => {
              close();
              setState({ modal: { kind: 'notebook', notebookId: notebook.id } });
            }}
          >
            <PencilLine size={16} /> Edit
          </button>
          <button
            type="button"
            className="flex min-h-10 items-center gap-2 rounded-xl px-3 text-sm font-bold text-ink hover:bg-petal"
            onClick={() => {
              close();
              setState({ modal: { kind: 'cards', notebookId: notebook.id } });
            }}
          >
            <Layers size={16} /> Flashcards
            {due > 0 && <span className="ms-auto rounded-full bg-blush px-2 text-rose-deep tabular-nums">{due}</span>}
          </button>
          <button
            type="button"
            className="flex min-h-10 items-center gap-2 rounded-xl px-3 text-sm font-bold text-[#a8283b] hover:bg-petal"
            onClick={() => {
              close();
              trashNotebook(notebook.id);
            }}
          >
            <Trash2 size={16} /> Move to trash
          </button>
        </div>
      )}
    </Popover>
  );
}

export function EmptyShelf({ title, body }: { title: string; body: string }) {
  const [art] = useState(() => stickerById('blossom-branch')!);
  return (
    <div className="flex flex-col items-center py-14 text-center">
      <StickerView sticker={art} className="h-24 w-24" />
      <p className="mt-3 font-display text-lg font-bold">{title}</p>
      <p className="mt-1 text-ink-soft">{body}</p>
    </div>
  );
}
