import { findIn, type Snippet } from '../engine/textSearch';
import { readPdfText } from '../engine/pdf';
import * as db from '../storage/db';
import type { ID, Page } from '../types';
import { flushSaves, goToPage, openNotebook } from './actions';
import { getState, setState } from './store';

/** The words on one page. Drawings are left out, so an index of every notebook stays small. */
interface PageWords {
  notebookId: ID;
  pageId: ID;
  number: number;
  bookmark: string | undefined;
  typed: string;
  pdf?: { assetId: ID; pageIndex: number };
}

export interface SearchIndex {
  pages: PageWords[];
  /** Text of each PDF read so far, by page. */
  pdfs: Map<ID, string[]>;
}

export interface Hit {
  notebookId: ID;
  /** Missing when the notebook's name matched. */
  pageId?: ID;
  number?: number;
  cardId?: ID;
  where: 'card' | 'title' | 'bookmark' | 'typed' | 'pdf';
  snippet: Snippet;
}

const wordsOf = (page: Page, number: number): PageWords => ({
  notebookId: page.notebookId,
  pageId: page.id,
  number,
  bookmark: page.bookmark,
  typed: page.content.texts.map((t) => t.text).join('\n'),
  ...(page.pdf ? { pdf: page.pdf } : {}),
});

async function pdfText(assetId: ID): Promise<string[]> {
  const key = db.pdfTextKey(assetId);
  const known = await db.getMeta<string[]>(key);
  if (known) return known;
  const asset = await db.getAsset(assetId);
  if (!asset) return [];
  const text = await readPdfText(asset.data);
  await db.setMeta(key, text);
  return text;
}

/**
 * Reads every notebook, then the text of each imported PDF, which is kept for next time.
 * `onProgress` gets a new index object whenever there is more to search.
 */
export async function buildIndex(signal: AbortSignal, onProgress: (index: SearchIndex, reading: boolean) => void): Promise<void> {
  await flushSaves();
  const { notebookId } = getState();
  // The open notebook comes first, because that is usually the one being searched.
  const notebooks = getState().notebooks.filter((n) => !n.trashedAt).sort((a, b) => Number(b.id === notebookId) - Number(a.id === notebookId) || b.updatedAt - a.updatedAt);
  const pages: PageWords[] = [];
  const pdfs = new Map<ID, string[]>();
  const report = (reading: boolean): void => {
    if (!signal.aborted) onProgress({ pages: [...pages], pdfs: new Map(pdfs) }, reading);
  };
  for (const notebook of notebooks) {
    if (signal.aborted) return;
    pages.push(...(await db.getPages(notebook)).map((page, i) => wordsOf(page, i + 1)));
  }
  const wanted = new Set(pages.flatMap((p) => (p.pdf ? [p.pdf.assetId] : [])));
  report(wanted.size > 0);
  let left = wanted.size;
  for (const id of wanted) {
    if (signal.aborted) return;
    // One unreadable PDF must not stop the rest from being searched.
    pdfs.set(id, await pdfText(id).catch(() => []));
    report(--left > 0);
  }
}

export const HIT_LIMIT = 80;

export function search(index: SearchIndex, query: string, only: ID | null): Hit[] {
  const hits: Hit[] = [];
  for (const n of getState().notebooks) {
    if (n.trashedAt || (only && n.id !== only)) continue;
    const title = only ? null : findIn(n.title, query);
    if (title) hits.push({ notebookId: n.id, where: 'title', snippet: title });
    for (const card of n.cards ?? []) {
      const snippet = findIn(`${card.front} ${card.back}`, query);
      if (snippet) hits.push({ notebookId: n.id, cardId: card.id, where: 'card', snippet });
    }
  }
  for (const page of index.pages) {
    if (hits.length >= HIT_LIMIT) break;
    if (only && page.notebookId !== only) continue;
    const add = (where: Hit['where'], text: string | undefined): void => {
      const snippet = text ? findIn(text, query) : null;
      if (snippet) hits.push({ notebookId: page.notebookId, pageId: page.pageId, number: page.number, where, snippet });
    };
    add('bookmark', page.bookmark);
    add('typed', page.typed);
    if (page.pdf) add('pdf', index.pdfs.get(page.pdf.assetId)?.[page.pdf.pageIndex]);
  }
  return hits;
}

export async function openHit(hit: Hit): Promise<void> {
  if (hit.where === 'card') {
    setState({ modal: { kind: 'cards', notebookId: hit.notebookId } });
    return;
  }
  setState({ modal: null });
  if (getState().notebookId !== hit.notebookId) await openNotebook(hit.notebookId);
  const index = getState().pages.findIndex((p) => p.id === hit.pageId);
  if (index >= 0) goToPage(index);
}
