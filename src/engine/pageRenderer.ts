import { STICKER_FONT, stickerById, stickerSvg, type StickerArt } from '../assets/stickers';
import { getAsset } from '../storage/db';
import type { Box, ID, Page, PageContent, Sticker } from '../types';
import { drawPaper } from './paperRenderer';
import { pdfPageBitmap } from './pdf';
import { boxesOverlap, highlighterInk, paintStroke, pointsBox, rectCorners, strokeArt, strokeBox } from './strokeGeometry';
import { drawTapes } from './tape';
import { drawTextBox, loadFontsFor } from './textLayout';

/* ------------------------------------------------------------------ */
/* Sticker images                                                      */
/* ------------------------------------------------------------------ */

const images = new Map<string, HTMLImageElement>();
const pending = new Map<string, Promise<void>>();

async function decode(source: string): Promise<void> {
  const image = new Image();
  image.decoding = 'async';
  if (source.startsWith('asset:')) {
    const asset = await getAsset(source.slice(6));
    if (!asset) throw new Error('This image is no longer stored on this device.');
    image.src = URL.createObjectURL(new Blob([asset.data], { type: asset.mime }));
  } else {
    const art = stickerById(source);
    if (!art) throw new Error(`Unknown sticker "${source}".`);
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(stickerSvg(art, 3))}`;
  }
  await image.decode();
  images.set(source, image);
}

/** Decodes a sticker's image once and shares it. Failures are not cached, so they can be retried. */
export function loadStickerImage(source: string): Promise<void> {
  if (images.has(source)) return Promise.resolve();
  let job = pending.get(source);
  if (!job) {
    job = decode(source).finally(() => pending.delete(source));
    pending.set(source, job);
  }
  return job;
}

function drawStickerText(ctx: CanvasRenderingContext2D, art: StickerArt): void {
  // Text is painted here because an SVG used as an image cannot reach the page's web fonts.
  for (const t of art.text ?? []) {
    ctx.save();
    ctx.translate(t.x, t.y);
    if (t.rotate) ctx.rotate((t.rotate * Math.PI) / 180);
    ctx.font = `${t.weight ?? 700} ${t.size}px ${STICKER_FONT}`;
    ctx.fillStyle = t.color;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.direction = t.rtl ? 'rtl' : 'ltr';
    ctx.fillText(t.value, 0, 0);
    ctx.restore();
  }
}

/** Draws a sticker, or a quiet placeholder while its image is still decoding. */
export function drawSticker(ctx: CanvasRenderingContext2D, sticker: Sticker, onReady?: () => void): void {
  const image = images.get(sticker.source);
  ctx.save();
  ctx.translate(sticker.x, sticker.y);
  ctx.rotate(sticker.rotation);
  if (image) {
    ctx.drawImage(image, -sticker.width / 2, -sticker.height / 2, sticker.width, sticker.height);
    const art = stickerById(sticker.source);
    if (art?.text) {
      ctx.scale(sticker.width / art.width, sticker.height / art.height);
      ctx.translate(-art.width / 2, -art.height / 2);
      drawStickerText(ctx, art);
    }
  } else {
    ctx.fillStyle = 'rgba(244, 194, 211, 0.25)';
    ctx.fillRect(-sticker.width / 2, -sticker.height / 2, sticker.width, sticker.height);
    if (onReady) loadStickerImage(sticker.source).then(onReady, () => undefined);
  }
  ctx.restore();
}

/* ------------------------------------------------------------------ */
/* Page content                                                        */
/* ------------------------------------------------------------------ */

export interface DrawOptions {
  /** Elements to leave out, such as those being dragged on the active layer. */
  skip?: ReadonlySet<ID>;
  /** Visible part of the page. Elements outside it are not painted. */
  view?: Box;
  onImageReady?: () => void;
}

/** Stickers, pen ink and text, bottom to top, in page units. Tapes go on top, with `drawTapes`. */
export function drawElements(ctx: CanvasRenderingContext2D, content: PageContent, options: DrawOptions = {}): void {
  const { skip, view, onImageReady } = options;
  for (const sticker of content.stickers) {
    if (skip?.has(sticker.id)) continue;
    const box = pointsBox(rectCorners(sticker.x, sticker.y, sticker.width, sticker.height, sticker.rotation));
    if (view && !boxesOverlap(box, view)) continue;
    drawSticker(ctx, sticker, onImageReady);
  }
  for (const stroke of content.strokes) {
    if (stroke.tool === 'highlighter' || stroke.tool === 'tape' || skip?.has(stroke.id)) continue;
    if (view && !boxesOverlap(strokeBox(stroke), view)) continue;
    paintStroke(ctx, strokeArt(stroke), stroke.color);
  }
  for (const text of content.texts) {
    if (!skip?.has(text.id)) drawTextBox(ctx, text);
  }
}

/**
 * Highlighter strokes. Callers multiply this layer over the page, with a CSS blend mode
 * on screen, a composite operation for PNG and a PDF blend mode for print, so dark ink
 * and PDF text underneath keep full contrast.
 */
export function drawHighlights(ctx: CanvasRenderingContext2D, content: PageContent, options: DrawOptions = {}): void {
  const { skip, view } = options;
  ctx.save();
  ctx.globalCompositeOperation = 'multiply';
  for (const stroke of content.strokes) {
    if (stroke.tool !== 'highlighter' || skip?.has(stroke.id)) continue;
    if (view && !boxesOverlap(strokeBox(stroke), view)) continue;
    paintStroke(ctx, strokeArt(stroke), highlighterInk(stroke.color));
  }
  ctx.restore();
}

let stickerFontsReady = false;

async function loadStickerFonts(): Promise<boolean> {
  if (stickerFontsReady) return false;
  const faces = await Promise.allSettled(['Aa', 'مريومه'].map((sample) => document.fonts.load(`700 20px ${STICKER_FONT}`, sample)));
  stickerFontsReady = faces.every((f) => f.status === 'fulfilled');
  return stickerFontsReady;
}

/** Loads the fonts a page draws with. Resolves to true when it needs repainting. */
export async function loadPageFonts(content: PageContent): Promise<boolean> {
  const lettered = content.stickers.some((s) => stickerById(s.source)?.text);
  const [texts, stickers] = await Promise.all([loadFontsFor(content.texts), lettered ? loadStickerFonts() : false]);
  return texts || stickers;
}

/** Makes sure every font and image a page uses is ready before a one-off render. */
export async function preparePage(content: PageContent): Promise<void> {
  // On a poor connection a font can hang for minutes; an export should not.
  const patience = new Promise((resolve) => setTimeout(resolve, 4000));
  await Promise.allSettled([Promise.race([loadPageFonts(content), patience]), ...content.stickers.map((s) => loadStickerImage(s.source))]);
}

export function makeCanvas(width: number, height: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('This device ran out of canvas memory. Close other tabs and try again.');
  return [canvas, ctx];
}

/** iOS frees canvas memory lazily; shrinking the canvas releases it straight away. */
export function releaseCanvas(canvas: HTMLCanvasElement): void {
  canvas.width = 1;
  canvas.height = 1;
}

/** Renders a finished page, everything included, at `scale` pixels per page unit. */
export async function renderPage(page: Page, scale: number): Promise<HTMLCanvasElement> {
  const [canvas, ctx] = makeCanvas(page.width * scale, page.height * scale);
  await preparePage(page.content);
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  drawPaper(ctx, page, scale);
  if (page.pdf) {
    const bitmap = await pdfPageBitmap(page.pdf.assetId, page.pdf.pageIndex, scale);
    ctx.drawImage(bitmap, 0, 0, page.width, page.height);
  }
  drawElements(ctx, page.content);
  drawHighlights(ctx, page.content);
  drawTapes(ctx, page.content);
  return canvas;
}
