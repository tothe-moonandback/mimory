import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist';
// `?worker` makes Vite bundle the worker as an ordinary hashed .js file. That avoids the two
// usual production failures: an unresolved worker path, and hosts that serve .mjs with the
// wrong MIME type. The legacy build adds the polyfills older iPadOS versions need.
import PdfWorker from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?worker';
import { getAsset } from '../storage/db';
import type { ID } from '../types';

/** PDF points are 1/72 inch; page units are CSS pixels at 1/96 inch. */
export const UNITS_PER_POINT = 96 / 72;

type PdfJs = typeof import('pdfjs-dist/legacy/build/pdf.mjs');
let library: Promise<PdfJs> | null = null;

/** pdf.js is over a megabyte, so it is only loaded once a PDF is actually opened. */
function loadLibrary(): Promise<PdfJs> {
  library ??= import('pdfjs-dist/legacy/build/pdf.mjs').then((pdfjs) => {
    pdfjs.GlobalWorkerOptions.workerPort = new PdfWorker();
    return pdfjs;
  });
  library.catch(() => (library = null));
  return library;
}

async function open(data: ArrayBuffer): Promise<PDFDocumentProxy> {
  const pdfjs = await loadLibrary();
  const base = new URL('./pdfjs/', document.baseURI).href;
  return pdfjs.getDocument({
    // pdf.js transfers the buffer to its worker, which would empty the stored copy.
    data: new Uint8Array(data.slice(0)),
    cMapUrl: `${base}cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${base}standard_fonts/`,
    wasmUrl: `${base}wasm/`,
    iccUrl: `${base}iccs/`,
  }).promise as Promise<PDFDocumentProxy>;
}

const documents = new Map<ID, Promise<PDFDocumentProxy>>();

function documentFor(assetId: ID): Promise<PDFDocumentProxy> {
  let doc = documents.get(assetId);
  if (!doc) {
    doc = (async () => {
      const asset = await getAsset(assetId);
      if (!asset) throw new Error('The PDF behind this page is not stored on this device.');
      return open(asset.data);
    })();
    doc.catch(() => documents.delete(assetId));
    documents.set(assetId, doc);
  }
  return doc;
}

/** Page sizes of a PDF, in page units with rotation applied. Throws when it cannot be read. */
export async function readPdfPages(data: ArrayBuffer): Promise<{ width: number; height: number }[]> {
  const doc = await open(data);
  try {
    const sizes: { width: number; height: number }[] = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      const { width, height } = page.getViewport({ scale: UNITS_PER_POINT });
      sizes.push({ width, height });
      page.cleanup();
    }
    return sizes;
  } finally {
    await doc.loadingTask.destroy();
  }
}

/** The words on each page of a PDF. Scanned pages have none. */
export async function readPdfText(data: ArrayBuffer): Promise<string[]> {
  const doc = await open(data);
  try {
    const out: string[] = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      const { items } = await page.getTextContent();
      out.push(items.map((item) => ('str' in item ? item.str + (item.hasEOL ? '\n' : '') : '')).join(''));
      page.cleanup();
    }
    return out;
  } finally {
    await doc.loadingTask.destroy();
  }
}

/** Zoom tiers, in device pixels per page unit. */
const TIERS = [0.3, 0.75, 1.5, 2.25, 3.2, 4.2];
/** iPadOS refuses canvases above about 16.7 megapixels. */
const MAX_PIXELS = 14_000_000;
const CACHE_LIMIT = 7;

/** Rendered pages, least recently used first. */
const bitmaps = new Map<string, HTMLCanvasElement>();
const rendering = new Map<string, Promise<HTMLCanvasElement>>();

export function pdfTier(scale: number): number {
  return TIERS.find((t) => t >= scale * 0.98) ?? TIERS[TIERS.length - 1]!;
}

const keyFor = (assetId: ID, pageIndex: number, tier: number): string => `${assetId}/${pageIndex}/${tier}`;

async function renderTier(page: PDFPageProxy, tier: number): Promise<HTMLCanvasElement> {
  const base = page.getViewport({ scale: UNITS_PER_POINT });
  const fit = Math.sqrt(MAX_PIXELS / (base.width * base.height));
  const viewport = page.getViewport({ scale: UNITS_PER_POINT * Math.min(tier, fit) });
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  await page.render({ canvas, viewport }).promise;
  return canvas;
}

/** A PDF page as a bitmap at least as sharp as `scale`, cached per zoom tier. */
export async function pdfPageBitmap(assetId: ID, pageIndex: number, scale: number): Promise<HTMLCanvasElement> {
  const tier = pdfTier(scale);
  const key = keyFor(assetId, pageIndex, tier);
  const hit = bitmaps.get(key);
  if (hit) {
    bitmaps.delete(key);
    bitmaps.set(key, hit);
    return hit;
  }
  let job = rendering.get(key);
  if (!job) {
    job = (async () => {
      const doc = await documentFor(assetId);
      const canvas = await renderTier(await doc.getPage(pageIndex + 1), tier);
      bitmaps.set(key, canvas);
      // Evicted canvases are left to the garbage collector: a caller may still be drawing one.
      while (bitmaps.size > CACHE_LIMIT) bitmaps.delete(bitmaps.keys().next().value!);
      return canvas;
    })().finally(() => rendering.delete(key));
    rendering.set(key, job);
  }
  return job;
}

/** Best bitmap already in memory, to show while the right tier renders. */
export function cachedPdfBitmap(assetId: ID, pageIndex: number, scale: number): { canvas: HTMLCanvasElement; exact: boolean } | null {
  const wanted = pdfTier(scale);
  const exact = bitmaps.get(keyFor(assetId, pageIndex, wanted));
  if (exact) return { canvas: exact, exact: true };
  for (const tier of [...TIERS].reverse()) {
    const other = bitmaps.get(keyFor(assetId, pageIndex, tier));
    if (other) return { canvas: other, exact: false };
  }
  return null;
}
