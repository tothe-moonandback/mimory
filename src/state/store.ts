import { useSyncExternalStore } from 'react';
import type { Folder, ID, Notebook, Page, PageContent, Selection, ToolId, ToolSettings } from '../types';
import { EMPTY_SELECTION } from '../engine/selection';

export interface Toast {
  id: number;
  message: string;
  tone: 'info' | 'success' | 'error';
  action?: { label: string; run: () => void };
}

export type Modal =
  | { kind: 'notebook'; notebookId?: ID }
  | { kind: 'folder'; folderId?: ID }
  | { kind: 'settings' }
  | { kind: 'account' }
  | { kind: 'search' }
  | { kind: 'cards'; notebookId: ID }
  | { kind: 'page'; pageId?: ID }
  | { kind: 'confirm'; title: string; body: string; action: string; run: () => void }
  | { kind: 'neatify'; pageId: ID; strokeIds: ID[] };

export type ShelfFilter = { kind: 'all' } | { kind: 'favorites' } | { kind: 'trash' } | { kind: 'folder'; id: ID };

export interface AppState {
  ready: boolean;
  bootError: string | null;
  folders: Folder[];
  notebooks: Notebook[];
  filter: ShelfFilter;
  notebookId: ID | null;
  pages: Page[];
  pageIndex: number;
  tool: ToolId;
  settings: ToolSettings;
  selection: Selection;
  editingTextId: ID | null;
  canUndo: boolean;
  canRedo: boolean;
  zoom: number;
  pagesOpen: boolean;
  stickersOpen: boolean;
  modal: Modal | null;
  toasts: Toast[];
  saveState: 'saved' | 'saving' | 'error';
  syncState: 'off' | 'idle' | 'syncing' | 'error';
  /** Signed-in email, or null when notes stay on this device. */
  account: string | null;
  /** When the cloud last had everything. */
  syncedAt: number | null;
  /** Shown while a long job runs, such as an import or export. */
  busy: string | null;
  nickname: number;
}

const DEFAULT_SETTINGS: ToolSettings = {
  fountain: { color: '#332B30', size: 3, flatness: 0.25 },
  ballpoint: { color: '#332B30', size: 2 },
  highlighter: { color: '#FFD84D', size: 20, tip: 'chisel' },
  shape: { color: '#D9577E', size: 2.4 },
  tape: { color: '#F2A7BE', size: 34 },
  laser: { color: '#F0284A' },
  eraser: { mode: 'stroke', size: 20 },
  text: { font: 'caveat', size: 28, color: '#332B30', align: 'start' },
  smoothing: 45,
  palmRejection: true,
  holdToSnap: true,
  scribbleToErase: true,
};

const PREFS = 'mariam-notes.prefs';

interface Prefs {
  settings: ToolSettings;
  nickname: number;
}

function loadPrefs(): Prefs {
  try {
    const saved = JSON.parse(localStorage.getItem(PREFS) ?? '{}') as Partial<Prefs>;
    const s = saved.settings;
    return {
      nickname: saved.nickname ?? 0,
      settings: {
        ...DEFAULT_SETTINGS,
        ...s,
        fountain: { ...DEFAULT_SETTINGS.fountain, ...s?.fountain },
        ballpoint: { ...DEFAULT_SETTINGS.ballpoint, ...s?.ballpoint },
        highlighter: { ...DEFAULT_SETTINGS.highlighter, ...s?.highlighter },
        shape: { ...DEFAULT_SETTINGS.shape, ...s?.shape },
        tape: { ...DEFAULT_SETTINGS.tape, ...s?.tape },
        laser: { ...DEFAULT_SETTINGS.laser, ...s?.laser },
        eraser: { ...DEFAULT_SETTINGS.eraser, ...s?.eraser },
        text: { ...DEFAULT_SETTINGS.text, ...s?.text },
      },
    };
  } catch {
    return { settings: DEFAULT_SETTINGS, nickname: 0 };
  }
}

const prefs = loadPrefs();

let state: AppState = {
  ready: false,
  bootError: null,
  folders: [],
  notebooks: [],
  filter: { kind: 'all' },
  notebookId: null,
  pages: [],
  pageIndex: 0,
  tool: 'fountain',
  settings: prefs.settings,
  selection: EMPTY_SELECTION,
  editingTextId: null,
  canUndo: false,
  canRedo: false,
  zoom: 1,
  pagesOpen: false,
  stickersOpen: false,
  modal: null,
  toasts: [],
  saveState: 'saved',
  syncState: 'off',
  account: null,
  syncedAt: null,
  busy: null,
  nickname: prefs.nickname,
};

const listeners = new Set<() => void>();

export const getState = (): AppState => state;

export function setState(patch: Partial<AppState>): void {
  const before = state;
  state = { ...state, ...patch };
  if (before.settings !== state.settings || before.nickname !== state.nickname) {
    localStorage.setItem(PREFS, JSON.stringify({ settings: state.settings, nickname: state.nickname } satisfies Prefs));
  }
  for (const listener of [...listeners]) listener();
}

export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Subscribes a component to one slice of state. `selector` must return a stable reference. */
export function useApp<T>(selector: (s: AppState) => T): T {
  return useSyncExternalStore(subscribe, () => selector(state));
}

export const currentPage = (s: AppState = state): Page | undefined => s.pages[s.pageIndex];
export const currentNotebook = (s: AppState = state): Notebook | undefined => s.notebooks.find((n) => n.id === s.notebookId);

export function updateSettings(patch: Partial<ToolSettings>): void {
  setState({ settings: { ...state.settings, ...patch } });
}

let toastId = 0;

export function toast(message: string, tone: Toast['tone'] = 'info', action?: Toast['action']): void {
  const id = ++toastId;
  setState({ toasts: [...state.toasts.slice(-2), action ? { id, message, tone, action } : { id, message, tone }] });
  setTimeout(() => dismissToast(id), action ? 9000 : 4500);
}

export function dismissToast(id: number): void {
  if (state.toasts.some((t) => t.id === id)) setState({ toasts: state.toasts.filter((t) => t.id !== id) });
}

export const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/* ------------------------------------------------------------------ */
/* Undo and redo                                                       */
/* ------------------------------------------------------------------ */

/**
 * Page content is immutable and shares unchanged strokes, so a step is just a reference to
 * the previous content. One mechanism therefore covers every kind of edit.
 */
interface History {
  undo: PageContent[];
  redo: PageContent[];
}

const LIMIT = 150;
const histories = new Map<ID, History>();

export function historyFor(pageId: ID): History {
  let h = histories.get(pageId);
  if (!h) {
    h = { undo: [], redo: [] };
    histories.set(pageId, h);
  }
  return h;
}

export function recordStep(pageId: ID, before: PageContent): void {
  const h = historyFor(pageId);
  h.undo.push(before);
  if (h.undo.length > LIMIT) h.undo.shift();
  h.redo = [];
}

export const clearHistories = (): void => histories.clear();
export const forgetHistory = (pageId: ID): boolean => histories.delete(pageId);

export function historyFlags(pageId: ID | undefined): Pick<AppState, 'canUndo' | 'canRedo'> {
  const h = pageId ? histories.get(pageId) : undefined;
  return { canUndo: !!h?.undo.length, canRedo: !!h?.redo.length };
}
