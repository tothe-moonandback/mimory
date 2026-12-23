import { BlendMode, PDFDocument, type PDFEmbeddedPage, type PDFPage } from 'pdf-lib';
import { getAsset } from '../storage/db';
import type { Page } from '../types';
import { drawElements, drawHighlights, makeCanvas, preparePage, releaseCanvas, renderPage } from './pageRenderer';
import { UNITS_PER_POINT } from './pdf';
import { clearUnderTapes, drawTapes } from './tape';

/** 288 pixels per inch, about the finest an iPad can hold for one A4 page. */
const PRINT_SCALE = 3;
const MAX_PIXELS = 14_000_000;

const exportScale = (page: Page): number => Math.min(PRINT_SCALE, Math.sqrt(MAX_PIXELS / (page.width * page.height)));

function toBlob(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('The page image could not be created.'))),
      type,
      quality,
    );
  });
}

export async function exportPagePng(page: Page): Promise<Blob> {
  const canvas = await renderPage(page, exportScale(page));
  try {
    return await toBlob(canvas, 'image/png');
  } finally {
    releaseCanvas(canvas);
  }
}

/** One transparent layer of a page as PNG bytes, or null when the layer is empty. */
async function layerPng(page: Page, layer: 'elements' | 'highlights'): Promise<ArrayBuffer | null> {
  const { strokes, texts, stickers } = page.content;
  const highlights = strokes.some((s) => s.tool === 'highlighter');
  const ink = strokes.some((s) => s.tool !== 'highlighter');
  if (layer === 'highlights' ? !highlights : !ink && texts.length + stickers.length === 0) return null;
  const scale = exportScale(page);
  const [canvas, ctx] = makeCanvas(page.width * scale, page.height * scale);
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  if (layer === 'highlights') {
    // Multiplying with white changes nothing, so an opaque base keeps the blend exact.
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, page.width, page.height);
    drawHighlights(ctx, page.content);
    clearUnderTapes(ctx, page.content, 'white');
  } else {
    drawElements(ctx, page.content);
    drawTapes(ctx, page.content);
  }
  try {
    return await (await toBlob(canvas, 'image/png')).arrayBuffer();
  } finally {
    releaseCanvas(canvas);
  }
}

/**
 * Embeds original PDF pages as vectors, so imported lecture text stays sharp and selectable.
 * Returns null for pages pdf-lib cannot copy faithfully (rotated or encrypted), which are
 * exported as print-resolution images instead.
 */
class SourcePdfs {
  private readonly target: PDFDocument;
  private readonly sources = new Map<string, Promise<PDFDocument | null>>();

  constructor(target: PDFDocument) {
    this.target = target;
  }

  private load(assetId: string): Promise<PDFDocument | null> {
    let source = this.sources.get(assetId);
    if (!source) {
      source = (async () => {
        const asset = await getAsset(assetId);
        if (!asset) return null;
        try {
          return await PDFDocument.load(asset.data, { updateMetadata: false });
        } catch {
          return null;
        }
      })();
      this.sources.set(assetId, source);
    }
    return source;
  }

  async embed(page: Page): Promise<PDFEmbeddedPage | null> {
    if (!page.pdf) return null;
    const source = await this.load(page.pdf.assetId);
    if (!source || page.pdf.pageIndex >= source.getPageCount()) return null;
    const original = source.getPage(page.pdf.pageIndex);
    if (original.getRotation().angle % 360 !== 0) return null;
    const crop = original.getCropBox();
    try {
      return await this.target.embedPage(original, {
        left: crop.x,
        bottom: crop.y,
        right: crop.x + crop.width,
        top: crop.y + crop.height,
      });
    } catch {
      return null;
    }
  }
}

export async function exportPdf(title: string, pages: readonly Page[], onProgress?: (done: number) => void): Promise<Blob> {
  const doc = await PDFDocument.create();
  doc.setTitle(title);
  doc.setCreator('Mimory');
  const sources = new SourcePdfs(doc);
  let done = 0;
  for (const page of pages) {
    const width = page.width / UNITS_PER_POINT;
    const height = page.height / UNITS_PER_POINT;
    const sheet = doc.addPage([width, height]);
    const full = { x: 0, y: 0, width, height };
    const original = await sources.embed(page);
    if (original) {
      await preparePage(page.content);
      sheet.drawPage(original, full);
      await stampLayer(doc, sheet, await layerPng(page, 'elements'), full, BlendMode.Normal);
      await stampLayer(doc, sheet, await layerPng(page, 'highlights'), full, BlendMode.Multiply);
    } else {
      const canvas = await renderPage(page, exportScale(page));
      // PNG keeps ruled lines and ink crisp; scanned or photo pages compress far better as JPEG.
      const photographic = !!page.pdf || page.content.stickers.some((s) => s.source.startsWith('asset:'));
      const bytes = await (await toBlob(canvas, photographic ? 'image/jpeg' : 'image/png', 0.92)).arrayBuffer();
      releaseCanvas(canvas);
      sheet.drawImage(photographic ? await doc.embedJpg(bytes) : await doc.embedPng(bytes), full);
    }
    onProgress?.(++done);
    // Let the interface breathe between pages of a long notebook.
    await new Promise((resolve) => setTimeout(resolve));
  }
  const bytes = await doc.save();
  return new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'application/pdf' });
}

async function stampLayer(
  doc: PDFDocument,
  sheet: PDFPage,
  png: ArrayBuffer | null,
  area: { x: number; y: number; width: number; height: number },
  blendMode: BlendMode,
): Promise<void> {
  if (png) sheet.drawImage(await doc.embedPng(png), { ...area, blendMode });
}

export type SaveOutcome = 'saved' | 'needs-tap' | 'cancelled';

const safeName = (name: string): string => name.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'Notes';

/**
 * Hands a file to the user. A Home Screen web app on iPad has no download bar, so touch
 * devices use the share sheet. iPadOS only opens that right after a tap; when rendering
 * took too long, `needs-tap` asks the caller to offer a button.
 */
export async function saveFile(blob: Blob, name: string): Promise<SaveOutcome> {
  const file = new File([blob], safeName(name), { type: blob.type });
  if (navigator.maxTouchPoints > 0 && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return 'saved';
    } catch (error) {
      const reason = error instanceof DOMException ? error.name : '';
      if (reason === 'AbortError') return 'cancelled';
      if (reason === 'NotAllowedError') return 'needs-tap';
    }
  }
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = file.name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return 'saved';
}
