import { stickerById } from '../assets/stickers';
import { activeKey, loadAiSettings } from '../engine/aiVision';
import { PAGE_HEIGHT, PAGE_WIDTH, paperRules } from '../engine/paperRenderer';
import { readPdfPages } from '../engine/pdf';
import {
  deleteSelection,
  duplicateSelection,
  EMPTY_SELECTION,
  inkBox,
  recolorSelection,
  selectedStrokes,
  selectionCount,
} from '../engine/selection';
import { beautifyStrokes } from '../engine/smartScript';
import { setPeeled } from '../engine/tape';
import { boxHeight, boxWidth, clamp } from '../engine/strokeGeometry';
import { cssFont, detectDirection, fontFor } from '../engine/textLayout';
import { newId } from '../lib/id';
import * as db from '../storage/db';
import * as cloud from '../storage/firebaseSync';
import type { CoverId, Folder, ID, Notebook, Page, PageContent, PaperTemplate, PaperTint, Sticker, TextBox, ToolId } from '../types';
import { seedWelcome } from './seed';
import { finishTextEdit } from './textEditing';
import {
  clearHistories,
  currentNotebook,
  currentPage,
  forgetHistory,
  getState,
  historyFlags,
  historyFor,
  messageOf,
  recordStep,
  setState,
  toast,
} from './store';

const emptyContent = (): PageContent => ({ strokes: [], texts: [], stickers: [] });

export function blankPage(notebookId: ID, template: PaperTemplate, tint: PaperTint, like?: Page): Page {
  return {
    id: newId(),
    notebookId,
    width: like?.width ?? PAGE_WIDTH,
    height: like?.height ?? PAGE_HEIGHT,
    template,
    tint,
    content: emptyContent(),
    updatedAt: Date.now(),
  };
}

/* ------------------------------------------------------------------ */
/* Saving                                                              */
/* ------------------------------------------------------------------ */

const dirtyPages = new Map<ID, Page>();
const dirtyNotebooks = new Map<ID, Notebook>();
let saveTimer = 0;

function scheduleSave(): void {
  if (getState().saveState !== 'saving') setState({ saveState: 'saving' });
  clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => void flushSaves(), 700);
}

/** Writes pending changes now. Failed writes stay queued for the next attempt. */
export async function flushSaves(): Promise<void> {
  clearTimeout(saveTimer);
  const pages = [...dirtyPages.values()];
  const notebooks = [...dirtyNotebooks.values()];
  if (pages.length + notebooks.length === 0) return;
  try {
    if (pages.length > 0) await db.putPages(pages);
    for (const notebook of notebooks) await db.putNotebook(notebook);
    for (const p of pages) if (dirtyPages.get(p.id) === p) dirtyPages.delete(p.id);
    for (const n of notebooks) if (dirtyNotebooks.get(n.id) === n) dirtyNotebooks.delete(n.id);
    if (dirtyPages.size + dirtyNotebooks.size === 0) setState({ saveState: 'saved' });
    scheduleSync();
  } catch (error) {
    const first = getState().saveState !== 'error';
    setState({ saveState: 'error' });
    if (first) {
      const full = error instanceof DOMException && error.name === 'QuotaExceededError';
      toast(
        full
          ? 'This iPad is out of storage, so the last changes are not saved. Free some space, then tap Retry.'
          : 'The last changes are not saved yet.',
        'error',
        { label: 'Retry', run: () => void flushSaves() },
      );
    }
  }
}

function touchPage(page: Page): void {
  dirtyPages.set(page.id, page);
  scheduleSave();
}

function saveNotebook(notebook: Notebook): void {
  setState({ notebooks: getState().notebooks.map((n) => (n.id === notebook.id ? notebook : n)) });
  dirtyNotebooks.set(notebook.id, notebook);
  scheduleSave();
}

/* ------------------------------------------------------------------ */
/* Cloud sync                                                          */
/* ------------------------------------------------------------------ */

let syncTimer = 0;

function scheduleSync(): void {
  if (!getState().account) return;
  clearTimeout(syncTimer);
  syncTimer = window.setTimeout(() => void runSync(false), 6000);
}

export async function runSync(announce: boolean): Promise<void> {
  if (!getState().account || (!navigator.onLine && !announce)) return;
  if (getState().syncState === 'syncing') {
    // Changes made during a sync go up with the next one.
    scheduleSync();
    return;
  }
  setState({ syncState: 'syncing' });
  try {
    if (dirtyPages.size + dirtyNotebooks.size > 0) await flushSaves();
    const startedAt = Date.now();
    const result = await cloud.syncNow();
    await db.setMeta('syncedAt', startedAt);
    setState({ syncState: 'idle', syncedAt: startedAt });
    if (result.changed.length > 0) await reloadAfterSync(new Set(result.changed));
    if (announce) toast(result.pulled + result.pushed === 0 ? 'Everything is backed up.' : 'Notes backed up.', 'success');
  } catch (error) {
    setState({ syncState: 'error' });
    if (announce) toast(`Backup didn’t finish. ${cloud.cloudProblem(error)}`, 'error');
  }
}

/** Signs in or creates an account, then brings the notes on both sides together. */
export async function enterAccount(mode: 'create' | 'existing', email: string, password: string): Promise<void> {
  if (getState().notebookId) await closeNotebook();
  const account = await cloud.signIn(mode, email, password);
  setState({ account: account.email, syncState: 'idle', syncedAt: null });
  await runSync(true);
}

/** Notes stay on this device after signing out; they just stop being backed up. */
export async function leaveAccount(): Promise<void> {
  await runSync(false);
  await cloud.signOut();
  clearTimeout(syncTimer);
  await db.setMeta('syncedAt', null);
  setState({ account: null, syncState: 'off', syncedAt: null });
}

async function reloadAfterSync(changed: ReadonlySet<ID>): Promise<void> {
  const [folders, notebooks] = await Promise.all([db.getAll('folders'), db.getAll('notebooks')]);
  setState({ folders, notebooks: notebooks.map((n) => dirtyNotebooks.get(n.id) ?? n) });
  const { notebookId, pages, pageIndex } = getState();
  if (!notebookId) return;
  const open = notebooks.find((n) => n.id === notebookId);
  if (!open) {
    await closeNotebook();
    toast('This notebook was deleted on another device.');
    return;
  }
  if (!changed.has(notebookId) && !pages.some((p) => changed.has(p.id))) return;
  const visible = pages[pageIndex]?.id;
  // Pages edited since the sync began are newer than what it brought in.
  const fresh = (await db.getPages(open)).map((p) => dirtyPages.get(p.id) ?? p);
  const at = fresh.findIndex((p) => p.id === visible);
  for (const p of fresh) if (changed.has(p.id)) forgetHistory(p.id);
  setState({ pages: fresh, pageIndex: Math.max(0, at), selection: EMPTY_SELECTION, ...historyFlags(visible) });
}

/* ------------------------------------------------------------------ */
/* Start-up                                                            */
/* ------------------------------------------------------------------ */

export async function boot(): Promise<void> {
  try {
    if (!(await db.getMeta<ID | boolean>('seeded'))) {
      const existing = await db.getAll('notebooks');
      await db.setMeta('seeded', existing.length === 0 ? await seedWelcome() : true);
    }
    const [folders, notebooks] = await Promise.all([db.getAll('folders'), db.getAll('notebooks')]);
    const account = cloud.syncConfigured ? await cloud.savedAccount() : undefined;
    const syncedAt = (await db.getMeta<number | null>('syncedAt')) ?? null;
    setState({ folders, notebooks, ready: true, account: account?.email ?? null, syncedAt, syncState: account ? 'idle' : 'off' });
  } catch (error) {
    setState({ ready: true, bootError: messageOf(error) });
    return;
  }
  // Ask iPadOS not to clear the notes when storage runs low.
  void navigator.storage?.persist?.().catch(() => false);
  const flush = (): void => {
    if (document.visibilityState !== 'hidden') return;
    finishTextEdit(true);
    // iPadOS leaves a few seconds before it freezes the app: enough to back up the last lines.
    void flushSaves().then(() => runSync(false));
  };
  document.addEventListener('visibilitychange', flush);
  window.addEventListener('pagehide', () => void flushSaves());
  window.addEventListener('online', () => void runSync(false));
  void runSync(false);
}

/* ------------------------------------------------------------------ */
/* Library                                                             */
/* ------------------------------------------------------------------ */

export async function saveFolder(input: { id?: ID; title: string; color: string }): Promise<void> {
  const now = Date.now();
  const existing = getState().folders.find((f) => f.id === input.id);
  const folder: Folder = existing
    ? { ...existing, title: input.title, color: input.color, updatedAt: now }
    : { id: newId(), title: input.title, color: input.color, favorite: false, createdAt: now, updatedAt: now };
  await db.putFolder(folder);
  const rest = getState().folders.filter((f) => f.id !== folder.id);
  setState({ folders: [...rest, folder] });
  scheduleSync();
}

export async function toggleFolderFavorite(id: ID): Promise<void> {
  const folder = getState().folders.find((f) => f.id === id);
  if (!folder) return;
  const next = { ...folder, favorite: !folder.favorite, updatedAt: Date.now() };
  setState({ folders: getState().folders.map((f) => (f.id === id ? next : f)) });
  await db.putFolder(next);
  scheduleSync();
}

/** Deletes a folder. Its notebooks go back to the main shelf. */
export async function deleteFolder(id: ID): Promise<void> {
  const moved = getState()
    .notebooks.filter((n) => n.folderId === id)
    .map((n) => ({ ...n, folderId: null, updatedAt: Date.now() }));
  for (const n of moved) await db.putNotebook(n);
  await db.removeRecords('folders', [id]);
  const { filter } = getState();
  setState({
    folders: getState().folders.filter((f) => f.id !== id),
    notebooks: getState().notebooks.map((n) => moved.find((m) => m.id === n.id) ?? n),
    filter: filter.kind === 'folder' && filter.id === id ? { kind: 'all' } : filter,
  });
  scheduleSync();
}

export interface NotebookInput {
  title: string;
  cover: CoverId;
  color: string;
  folderId: ID | null;
  template: PaperTemplate;
  tint: PaperTint;
}

export async function createNotebook(input: NotebookInput): Promise<void> {
  const now = Date.now();
  const id = newId();
  const page = blankPage(id, input.template, input.tint);
  const notebook: Notebook = { id, ...input, favorite: false, pageIds: [page.id], lastPage: 0, createdAt: now, updatedAt: now };
  await db.putPages([page]);
  await db.putNotebook(notebook);
  setState({ notebooks: [...getState().notebooks, notebook] });
  await openNotebook(id);
  scheduleSync();
}

export function updateNotebook(id: ID, patch: Partial<Notebook>): void {
  const notebook = getState().notebooks.find((n) => n.id === id);
  if (notebook) saveNotebook({ ...notebook, ...patch, updatedAt: Date.now() });
}

export function trashNotebook(id: ID): void {
  const title = getState().notebooks.find((n) => n.id === id)?.title;
  updateNotebook(id, { trashedAt: Date.now() });
  toast(`"${title}" is in the trash.`, 'info', { label: 'Undo', run: () => restoreNotebook(id) });
}

export function restoreNotebook(id: ID): void {
  const notebook = getState().notebooks.find((n) => n.id === id);
  if (!notebook) return;
  const next: Notebook = { ...notebook, updatedAt: Date.now() };
  delete next.trashedAt;
  saveNotebook(next);
}

export async function emptyTrash(): Promise<void> {
  for (const n of getState().notebooks.filter((x) => x.trashedAt)) await deleteNotebook(n.id);
}

/** Deletes a notebook and its pages for good. */
export async function deleteNotebook(id: ID): Promise<void> {
  dirtyNotebooks.delete(id);
  for (const [pageId, page] of dirtyPages) if (page.notebookId === id) dirtyPages.delete(pageId);
  setState({ notebooks: getState().notebooks.filter((n) => n.id !== id) });
  await db.removeNotebook(id);
  scheduleSync();
}

export async function importPdf(file: File): Promise<void> {
  setState({ busy: 'Opening your PDF…' });
  try {
    const data = await file.arrayBuffer();
    const sizes = await readPdfPages(data);
    const now = Date.now();
    const notebookId = newId();
    const assetId = newId();
    await db.putAsset({ id: assetId, kind: 'pdf', name: file.name, mime: 'application/pdf', data, createdAt: now });
    const pages = sizes.map(
      (size, pageIndex): Page => ({
        id: newId(),
        notebookId,
        ...size,
        template: 'blank',
        tint: '#FFFFFF',
        pdf: { assetId, pageIndex },
        content: emptyContent(),
        updatedAt: now,
      }),
    );
    const { filter } = getState();
    const notebook: Notebook = {
      id: notebookId,
      title: file.name.replace(/\.pdf$/i, '') || 'Imported PDF',
      folderId: filter.kind === 'folder' ? filter.id : null,
      cover: 'cream',
      color: '#C4B5FD',
      favorite: false,
      pageIds: pages.map((p) => p.id),
      lastPage: 0,
      template: 'blank',
      tint: '#FFFFFF',
      createdAt: now,
      updatedAt: now,
    };
    await db.putPages(pages);
    await db.putNotebook(notebook);
    setState({ notebooks: [...getState().notebooks, notebook] });
    await openNotebook(notebookId);
    scheduleSync();
  } catch (error) {
    const locked = error instanceof Error && error.name === 'PasswordException';
    toast(
      locked
        ? 'This PDF is locked with a password. Save an unlocked copy, then import that.'
        : `"${file.name}" couldn't be opened. Check that it's a PDF and try again.`,
      'error',
    );
  } finally {
    setState({ busy: null });
  }
}

/* ------------------------------------------------------------------ */
/* Notebook and pages                                                  */
/* ------------------------------------------------------------------ */

export async function openNotebook(id: ID): Promise<void> {
  const notebook = getState().notebooks.find((n) => n.id === id);
  if (!notebook) return;
  await flushSaves();
  let pages = await db.getPages(notebook);
  if (pages.length === 0) {
    pages = [blankPage(id, notebook.template, notebook.tint)];
    await db.putPages(pages);
  }
  const ids = pages.map((p) => p.id);
  if (ids.join() !== notebook.pageIds.join()) updateNotebook(id, { pageIds: ids });
  clearHistories();
  setState({
    notebookId: id,
    pages,
    pageIndex: clamp(notebook.lastPage, 0, pages.length - 1),
    selection: EMPTY_SELECTION,
    editingTextId: null,
    canUndo: false,
    canRedo: false,
    pagesOpen: false,
    stickersOpen: false,
    modal: null,
  });
}

export async function closeNotebook(): Promise<void> {
  finishTextEdit();
  setState({ notebookId: null, pages: [], pageIndex: 0, selection: EMPTY_SELECTION, editingTextId: null, pagesOpen: false, stickersOpen: false });
  clearHistories();
  await flushSaves();
}

export function goToPage(index: number): void {
  finishTextEdit();
  const { pages, pageIndex, notebookId, notebooks } = getState();
  const next = clamp(index, 0, pages.length - 1);
  if (next === pageIndex) return;
  setState({ pageIndex: next, selection: EMPTY_SELECTION, editingTextId: null, ...historyFlags(pages[next]?.id) });
  // The bookmark is not an edit, so it leaves the notebook's modified date alone.
  const notebook = notebooks.find((n) => n.id === notebookId);
  if (notebook) saveNotebook({ ...notebook, lastPage: next });
}

function setPages(pages: Page[], pageIndex: number): void {
  const notebook = currentNotebook();
  if (!notebook) return;
  const index = clamp(pageIndex, 0, pages.length - 1);
  setState({ pages, pageIndex: index, selection: EMPTY_SELECTION, editingTextId: null, ...historyFlags(pages[index]?.id) });
  updateNotebook(notebook.id, { pageIds: pages.map((p) => p.id), lastPage: index });
}

export function addPage(template: PaperTemplate, tint: PaperTint, afterIndex = getState().pageIndex): void {
  finishTextEdit();
  const { pages, notebookId } = getState();
  if (!notebookId) return;
  // PDF slides are often landscape; notes added next to them use the same sheet.
  const page = blankPage(notebookId, template, tint, pages[afterIndex]);
  touchPage(page);
  setPages(pages.toSpliced(afterIndex + 1, 0, page), afterIndex + 1);
}

export function duplicatePage(index: number): void {
  finishTextEdit();
  const { pages } = getState();
  const source = pages[index];
  if (!source) return;
  const copy: Page = { ...source, id: newId(), updatedAt: Date.now() };
  delete copy.bookmark;
  touchPage(copy);
  setPages(pages.toSpliced(index + 1, 0, copy), index + 1);
}

export function movePage(from: number, to: number): void {
  finishTextEdit();
  const { pages, pageIndex } = getState();
  if (from === to || !pages[from] || to < 0 || to >= pages.length) return;
  const visible = pages[pageIndex]!.id;
  const next = [...pages];
  next.splice(to, 0, next.splice(from, 1)[0]!);
  setPages(next, next.findIndex((p) => p.id === visible));
}

export function clearPage(index: number): void {
  const page = getState().pages[index];
  if (!page) return;
  goToPage(index);
  commitContent(page.id, emptyContent());
  toast('Page cleared.', 'info', { label: 'Undo', run: undo });
}

export async function deletePage(index: number): Promise<void> {
  finishTextEdit();
  const { pages, pageIndex } = getState();
  const page = pages[index];
  const notebook = currentNotebook();
  if (!page || !notebook) return;
  dirtyPages.delete(page.id);
  let rest = pages.toSpliced(index, 1);
  if (rest.length === 0) {
    rest = [blankPage(notebook.id, notebook.template, notebook.tint)];
    touchPage(rest[0]!);
  }
  setPages(rest, index < pageIndex ? pageIndex - 1 : pageIndex);
  await db.removeRecords('pages', [page.id]);
  toast(`Page ${index + 1} deleted.`, 'info', { label: 'Undo', run: () => void restorePage(page, index) });
}

async function restorePage(page: Page, index: number): Promise<void> {
  if (getState().notebookId !== page.notebookId) {
    toast('Open the notebook again to bring that page back.');
    return;
  }
  const revived = { ...page, updatedAt: Date.now() };
  await db.restoreTombstone(page.id);
  touchPage(revived);
  setPages(getState().pages.toSpliced(index, 0, revived), index);
}

function replacePage(page: Page): void {
  setState({ pages: getState().pages.map((p) => (p.id === page.id ? page : p)) });
  touchPage(page);
}

export function setPaper(pageId: ID, template: PaperTemplate, tint: PaperTint): void {
  const page = getState().pages.find((p) => p.id === pageId);
  if (page) replacePage({ ...page, template, tint, updatedAt: Date.now() });
}

/** Bookmarks a page, renames its bookmark, or removes it with `null`. */
export function setBookmark(pageId: ID, name: string | null): void {
  const page = getState().pages.find((p) => p.id === pageId);
  if (!page) return;
  const next: Page = { ...page, updatedAt: Date.now() };
  if (name === null) delete next.bookmark;
  else next.bookmark = name;
  replacePage(next);
}

/** Peels tape off, or puts it back. Not an undo step: undo is for what she wrote. */
export function peelTape(pageId: ID, peeled: boolean, id?: ID): void {
  const page = getState().pages.find((p) => p.id === pageId);
  const content = page && setPeeled(page.content, peeled, id);
  if (page && content !== page.content) replacePage({ ...page, content: content!, updatedAt: Date.now() });
}

/* ------------------------------------------------------------------ */
/* Content, undo and redo                                              */
/* ------------------------------------------------------------------ */

/** Applies an edit as one undoable step. */
export function commitContent(pageId: ID, content: PageContent, before?: PageContent): void {
  const page = getState().pages.find((p) => p.id === pageId);
  if (!page || content === (before ?? page.content)) return;
  recordStep(pageId, before ?? page.content);
  replacePage({ ...page, content, updatedAt: Date.now() });
  setState(historyFlags(currentPage()?.id));
}

/** Shows an edit in progress, such as an eraser drag. Follow with `commitContent`. */
export function previewContent(pageId: ID, content: PageContent): void {
  setState({ pages: getState().pages.map((p) => (p.id === pageId ? { ...p, content } : p)) });
}

function step(from: 'undo' | 'redo'): void {
  finishTextEdit();
  const page = currentPage();
  if (!page) return;
  const h = historyFor(page.id);
  const content = h[from].pop();
  if (!content) return;
  h[from === 'undo' ? 'redo' : 'undo'].push(page.content);
  setState({ selection: EMPTY_SELECTION, editingTextId: null });
  replacePage({ ...page, content, updatedAt: Date.now() });
  setState(historyFlags(page.id));
}

export const undo = (): void => step('undo');
export const redo = (): void => step('redo');

/** Switches tools, closing any open text box and dropping a selection the new tool can't use. */
export function setTool(tool: ToolId): void {
  finishTextEdit(tool === 'lasso');
  setState(tool === 'lasso' ? { tool } : { tool, selection: EMPTY_SELECTION });
}

/* ------------------------------------------------------------------ */
/* Selection                                                           */
/* ------------------------------------------------------------------ */

export function removeSelection(): void {
  finishTextEdit(true);
  const page = currentPage();
  const { selection } = getState();
  if (!page || selectionCount(selection) === 0) return;
  setState({ selection: EMPTY_SELECTION, editingTextId: null });
  commitContent(page.id, deleteSelection(page.content, selection));
}

export function copySelection(): void {
  finishTextEdit(true);
  const page = currentPage();
  if (!page) return;
  const copy = duplicateSelection(page.content, getState().selection);
  commitContent(page.id, copy.content);
  setState({ selection: copy.selection });
}

export function paintSelection(color: string): void {
  const page = currentPage();
  if (page) commitContent(page.id, recolorSelection(page.content, getState().selection, color));
}

/** Tidies the lassoed handwriting, or the whole page when nothing is selected. */
export function beautify(): void {
  finishTextEdit(true);
  const page = currentPage();
  if (!page) return;
  const { selection } = getState();
  const targets = selection.strokeIds.length > 0 ? selectedStrokes(page.content, selection) : page.content.strokes;
  // PDF pages have no ruling, so writing on them is only straightened.
  const rules = page.pdf ? null : paperRules(page.template, page.width, page.height);
  const { strokes, report } = beautifyStrokes(targets, rules);
  if (report.lines === 0) {
    toast(targets.length === 0 ? 'Write something first, then tap Beautify.' : 'No handwriting found here to tidy.');
    return;
  }
  const next = new Map(strokes.map((s) => [s.id, s]));
  commitContent(page.id, { ...page.content, strokes: page.content.strokes.map((s) => next.get(s.id) ?? s) });
  toast(`Tidied ${report.lines} ${report.lines === 1 ? 'line' : 'lines'} ✨`, 'success', { label: 'Undo', run: undo });
}

/** Opens AI Read & Neatify for the lassoed strokes. */
export function startNeatify(): void {
  const page = currentPage();
  const { selection } = getState();
  if (!page) return;
  const strokeIds = selectedStrokes(page.content, selection)
    .filter((s) => s.tool !== 'tape')
    .map((s) => s.id);
  if (strokeIds.length === 0) {
    toast('Lasso some handwriting first, then tap AI Neatify.');
    return;
  }
  if (!activeKey(loadAiSettings())) {
    toast('To read handwriting, Mimi, add a free Gemini key or an OpenAI key first.', 'info', {
      label: 'Set up',
      run: () => setState({ modal: { kind: 'settings' } }),
    });
    return;
  }
  setState({ modal: { kind: 'neatify', pageId: page.id, strokeIds } });
}

/** Swaps messy strokes for a text box in the same place, colour and approximate size. */
export async function replaceWithText(pageId: ID, strokeIds: ID[], text: string): Promise<void> {
  const page = getState().pages.find((p) => p.id === pageId);
  if (!page) return;
  const ids = new Set(strokeIds);
  const strokes = page.content.strokes.filter((s) => ids.has(s.id));
  if (strokes.length === 0) return;
  const box = inkBox(strokes);
  const rtl = detectDirection(text) === 'rtl';
  const font = rtl ? 'ruqaa' : 'caveat';
  const lines = text.split('\n');

  const colors = new Map<string, number>();
  for (const s of strokes) colors.set(s.color, (colors.get(s.color) ?? 0) + s.points.length);
  const color = [...colors].sort((a, b) => b[1] - a[1])[0]![0];

  let size = clamp(boxHeight(box) / lines.length / (lines.length > 1 ? fontFor(font).lineHeight : 1.05), 14, 96);
  await Promise.race([
    document.fonts.load(cssFont({ font, size }), text).catch(() => []),
    new Promise((resolve) => setTimeout(resolve, 2500)),
  ]);
  const ctx = document.createElement('canvas').getContext('2d')!;
  ctx.font = cssFont({ font, size });
  const widest = Math.max(...lines.map((l) => ctx.measureText(l).width), 1);
  const room = rtl ? box.maxX - 16 : page.width - box.minX - 16;
  // Aim for the width of the original writing, within reason, and never run off the page.
  const fit = Math.min(clamp(boxWidth(box) / widest, 0.7, 1.35), room / widest);
  size *= fit;
  const width = Math.min(widest * fit * 1.04 + 6, room);
  const height = size * fontFor(font).lineHeight * lines.length;
  const replacement: TextBox = {
    id: newId(),
    x: rtl ? box.maxX - width : box.minX,
    y: (box.minY + box.maxY) / 2 - height / 2,
    width,
    text,
    font,
    size,
    color,
    align: 'start',
    rotation: 0,
  };
  commitContent(pageId, {
    ...page.content,
    strokes: page.content.strokes.filter((s) => !ids.has(s.id)),
    texts: [...page.content.texts, replacement],
  });
  setState({ tool: 'lasso', selection: { strokeIds: [], textIds: [replacement.id], stickerIds: [] }, modal: null });
}

/* ------------------------------------------------------------------ */
/* Stickers and images                                                 */
/* ------------------------------------------------------------------ */

let dropCount = 0;

export function placeSticker(source: string, width: number, height: number): void {
  finishTextEdit();
  const page = currentPage();
  if (!page) return;
  const limit = Math.min(1, (page.width * 0.6) / width, (page.height * 0.5) / height);
  // Fan repeated taps out a little, so they don't land in one stack.
  const nudge = (dropCount++ % 5) * 16 - 32;
  const sticker: Sticker = {
    id: newId(),
    source,
    x: page.width / 2 + nudge,
    y: page.height * 0.36 + nudge,
    width: width * limit,
    height: height * limit,
    rotation: 0,
  };
  commitContent(page.id, { ...page.content, stickers: [...page.content.stickers, sticker] });
  setState({ tool: 'lasso', selection: { strokeIds: [], textIds: [], stickerIds: [sticker.id] } });
}

export function placeBuiltIn(id: string): void {
  const art = stickerById(id);
  if (art) placeSticker(art.id, art.width, art.height);
}

/** Stores an uploaded picture, scaled down when it is far larger than a page needs. */
export async function uploadImage(file: File): Promise<void> {
  try {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.src = url;
    await image.decode().finally(() => URL.revokeObjectURL(url));
    let { naturalWidth: width, naturalHeight: height } = image;
    if (!width || !height) [width, height] = [400, 400];
    const scale = Math.min(1, 1800 / Math.max(width, height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height);
    // PNG and WebP may be cut-outs, so keep their transparency; photos are smaller as JPEG.
    const type = /jpe?g|heic|heif/i.test(file.type) ? 'image/jpeg' : 'image/png';
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.9));
    if (!blob) throw new Error('empty image');
    const id = newId();
    await db.putAsset({
      id,
      kind: 'image',
      name: file.name,
      mime: type,
      data: await blob.arrayBuffer(),
      width: canvas.width,
      height: canvas.height,
      createdAt: Date.now(),
    });
    const fit = Math.min(1, 320 / Math.max(canvas.width, canvas.height));
    placeSticker(`asset:${id}`, canvas.width * fit, canvas.height * fit);
    scheduleSync();
  } catch {
    toast(`"${file.name}" couldn't be added. Try a PNG or JPEG picture.`, 'error');
  }
}

/** Removes an uploaded picture from the drawer, unless a page still shows it. */
export async function removeUpload(id: ID): Promise<void> {
  await flushSaves();
  if (await db.isAssetUsed(id)) {
    toast('This picture is still on one of your pages. Remove it there first.');
    return;
  }
  await db.removeRecords('assets', [id]);
  scheduleSync();
}

/* ------------------------------------------------------------------ */
/* Export                                                              */
/* ------------------------------------------------------------------ */

async function deliver(blob: Blob, name: string): Promise<void> {
  const { saveFile } = await import('../engine/exporter');
  const outcome = await saveFile(blob, name);
  if (outcome === 'saved') toast(`"${name}" is ready.`, 'success');
  if (outcome === 'needs-tap') toast(`"${name}" is ready.`, 'success', { label: 'Save', run: () => void saveFile(blob, name) });
}

export async function exportNotes(what: 'png' | 'page-pdf' | 'pdf'): Promise<void> {
  finishTextEdit();
  const page = currentPage();
  const notebook = currentNotebook();
  if (!page || !notebook) return;
  const { pages, pageIndex } = getState();
  setState({ modal: null, busy: what === 'png' ? 'Drawing your page…' : 'Preparing your PDF…' });
  try {
    const { exportPagePng, exportPdf } = await import('../engine/exporter');
    if (what === 'png') {
      await deliver(await exportPagePng(page), `${notebook.title} - page ${pageIndex + 1}.png`);
    } else {
      const list = what === 'pdf' ? pages : [page];
      const blob = await exportPdf(notebook.title, list, (done) => {
        if (list.length > 1) setState({ busy: `Preparing page ${Math.min(done + 1, list.length)} of ${list.length}…` });
      });
      await deliver(blob, what === 'pdf' ? `${notebook.title}.pdf` : `${notebook.title} - page ${pageIndex + 1}.pdf`);
    }
  } catch (error) {
    toast(`The export didn't finish. ${messageOf(error)}`, 'error');
  } finally {
    setState({ busy: null });
  }
}
