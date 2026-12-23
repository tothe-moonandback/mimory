/** Typing in a text box. A whole editing session becomes one undo step. */
import { flushSync } from 'react-dom';
import { EMPTY_SELECTION } from '../engine/selection';
import { newId } from '../lib/id';
import type { ID, PageContent, TextBox, Vec } from '../types';
import { commitContent, previewContent } from './actions';
import { currentPage, getState, setState, updateSettings } from './store';

let session: { pageId: ID; textId: ID; before: PageContent } | null = null;

const selectText = (id: ID) => ({ strokeIds: [], textIds: [id], stickerIds: [] });

export function beginTextEdit(id: ID): void {
  const page = currentPage();
  if (!page || session?.textId === id) return;
  finishTextEdit();
  session = { pageId: page.id, textId: id, before: page.content };
  // Mounted synchronously: iPadOS only shows the keyboard when focus happens inside the tap.
  flushSync(() => setState({ selection: selectText(id), editingTextId: id }));
}

export function createTextAt(point: Vec): void {
  const page = currentPage();
  if (!page) return;
  finishTextEdit();
  const { text: style } = getState().settings;
  const width = Math.min(320, Math.max(120, page.width - point.x - 24));
  const box: TextBox = {
    id: newId(),
    x: Math.max(8, Math.min(point.x, page.width - width - 8)),
    y: point.y - style.size * 0.7,
    width,
    text: '',
    rotation: 0,
    ...style,
  };
  session = { pageId: page.id, textId: box.id, before: page.content };
  flushSync(() => {
    previewContent(page.id, { ...page.content, texts: [...page.content.texts, box] });
    setState({ selection: selectText(box.id), editingTextId: box.id });
  });
}

/** Changes a text box. Live while typing; its own undo step otherwise. */
export function patchText(id: ID, patch: Partial<TextBox>): void {
  const page = currentPage();
  if (!page) return;
  const content = { ...page.content, texts: page.content.texts.map((t) => (t.id === id ? { ...t, ...patch } : t)) };
  if (session?.textId === id) previewContent(page.id, content);
  else commitContent(page.id, content);
}

/** Live width change while a handle is dragged. The left edge stays put. */
export function resizeTextBox(id: ID, width: number): void {
  const page = currentPage();
  if (!page) return;
  previewContent(page.id, { ...page.content, texts: page.content.texts.map((t) => (t.id === id ? { ...t, width } : t)) });
}

/** Style changes apply to the selected text and become the default for the next one. */
export function styleText(patch: Partial<Pick<TextBox, 'font' | 'size' | 'color' | 'align'>>): void {
  const { settings, selection } = getState();
  updateSettings({ text: { ...settings.text, ...patch } });
  const id = selection.textIds[0];
  if (id) patchText(id, patch);
}

/** Ends editing and records it. A box left empty is removed. */
export function finishTextEdit(keepSelected = false): void {
  const current = session;
  if (!current) return;
  session = null;
  const page = getState().pages.find((p) => p.id === current.pageId);
  const text = page?.content.texts.find((t) => t.id === current.textId);
  const empty = !text?.text.trim();
  setState({ editingTextId: null, ...(empty || !keepSelected ? { selection: EMPTY_SELECTION } : {}) });
  if (!page) return;
  const existed = current.before.texts.find((t) => t.id === current.textId);
  if (empty) {
    if (existed) commitContent(page.id, { ...page.content, texts: page.content.texts.filter((t) => t.id !== current.textId) }, current.before);
    else previewContent(page.id, current.before);
  } else if (existed !== text) {
    commitContent(page.id, page.content, current.before);
  }
}
