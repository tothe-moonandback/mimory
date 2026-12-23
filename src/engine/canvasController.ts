/**
 * Drives the drawing surface. React mounts the canvases and this class does the rest, so no
 * pointer event ever waits on a React render.
 *
 *   bg     paper or PDF bitmap
 *   ink    committed stickers, strokes and text
 *   marks  highlighter, blended with CSS `multiply` over everything below
 *   live   only what is changing right now: current stroke, lasso, eraser ring, dragged items
 *
 * The canvases cover the viewport rather than the page, so memory stays the same at any zoom
 * and ink is always drawn at full device resolution.
 */
import { newId } from '../lib/id';
import { commitContent, goToPage, peelTape, previewContent } from '../state/actions';
import { beginTextEdit, createTextAt, finishTextEdit, resizeTextBox } from '../state/textEditing';
import { currentPage, getState, setState, subscribe, type AppState } from '../state/store';
import type { Box, ID, InkTool, Page, PageContent, RawSample, Selection, Stroke, Vec } from '../types';
import { recognizeShape, shapeStroke, snapLineEnd, straightHighlight, type Shape } from './autoShape';
import { eraseStrokes, precisionErase } from './eraser';
import { scribbledOver } from './scribble';
import { drawElements, drawHighlights, loadPageFonts } from './pageRenderer';
import { PalmRejection } from './palmRejection';
import { drawPaper } from './paperRenderer';
import { cachedPdfBitmap, pdfPageBitmap } from './pdf';
import {
  applyTransform,
  EMPTY_SELECTION,
  selectionCount,
  selectionFrame,
  selectionIds,
  selectWithLasso,
  stickerAt,
  textAt,
  transformSelection,
  type Frame,
  type Transform,
} from './selection';
import { LiveStroke } from './smartScript';
import { clearUnderTapes, drawTapes, paintTape, tapeAt } from './tape';
import {
  boxesOverlap,
  buildStrokeArt,
  clamp,
  dist,
  emptyBox,
  highlighterInk,
  isEmptyBox,
  paintStroke,
  pathLength,
  rectCorners,
  strokeArt,
  strokeBox,
  unionBox,
} from './strokeGeometry';

export const MIN_ZOOM = 0.25;
export const MAX_ZOOM = 4;

/** How long a laser trail glows behind the pen. */
const LASER_MS = 1100;
const HOLD_MS = 450;
const HOLD_SLOP = 6;
const SETTLE_MS = 130;
const GUTTER = 20;
const BOTTOM = 28;

export interface View {
  scale: number;
  x: number;
  y: number;
}

export interface Surfaces {
  root: HTMLElement;
  stack: HTMLElement;
  bg: HTMLCanvasElement;
  ink: HTMLCanvasElement;
  marks: HTMLCanvasElement;
  live: HTMLCanvasElement;
}

/** Reports positions to the DOM overlay without going through React state. */
export interface OverlayPort {
  moveView(view: View): void;
  moveFrame(frame: Frame | null, view: View): void;
}

type Handle = 'move' | 'rotate' | 'width' | 'nw' | 'ne' | 'se' | 'sw';

interface InkAction {
  kind: 'ink';
  pointerId: number;
  live: LiveStroke;
  base: Omit<Stroke, 'points' | 'shape'>;
  shapeMode: boolean;
  anchor: Vec;
  timer: number;
  shape: Shape | null;
  /** Where the pointer was when the shape snapped. */
  snapAt: Vec;
  popStart: number;
  adjusting: boolean;
}
interface EraseAction {
  kind: 'erase';
  pointerId: number;
  before: PageContent;
  last: Vec;
}
interface LassoAction {
  kind: 'lasso';
  pointerId: number;
  path: Vec[];
}
interface TransformAction {
  kind: 'transform';
  pointerId: number;
  handle: Handle;
  start: Vec;
  frame: Frame;
  selection: Selection;
  t: Transform;
  moved: boolean;
  before: PageContent;
}
interface PanAction {
  kind: 'pan';
  pointerId: number;
  start: Vec;
  last: Vec;
}
interface PinchAction {
  kind: 'pinch';
  ids: [number, number];
  startGap: number;
  startMid: Vec;
  startView: View;
}
interface TapAction {
  kind: 'tap';
  pointerId: number;
  start: Vec;
}
interface TapeAction {
  kind: 'tape';
  pointerId: number;
  /** Where it began, on screen. */
  start: Vec;
  stroke: Stroke;
}
interface LaserAction {
  kind: 'laser';
  pointerId: number;
  start: Vec;
}
type Action = TapeAction | LaserAction | InkAction | EraseAction | LassoAction | TransformAction | PanAction | PinchAction | TapAction;

const isTyping = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));

export class CanvasController {
  private readonly el: Surfaces;
  private readonly port: OverlayPort;
  private readonly ctx: Record<'bg' | 'ink' | 'marks' | 'live', CanvasRenderingContext2D>;
  private readonly palm = new PalmRejection();
  private readonly cleanup: (() => void)[] = [];

  private rect = { left: 0, top: 0, width: 1, height: 1 };
  private dpr = 1;
  private view: View = { scale: 1, x: 0, y: 0 };
  /** The view the static layers were last painted at. */
  private drawn: View = { scale: 1, x: 0, y: 0 };
  private paintCost = 0;
  private settleTimer = 0;
  private animation = 0;
  private atHome = true;
  /** Space covered by the floating toolbars, which wrap onto more rows on narrow screens. */
  private top = 142;

  private page: Page | undefined;
  private shown: AppState;
  private action: Action | null = null;
  /** Items currently drawn on the live layer instead of the ink layer. */
  private lifted: ReadonlySet<ID> = new Set();
  private readonly touches = new Map<number, Vec>();
  private hoverAt: Vec | null = null;
  /** Recent laser positions. `gap` marks where the pen was put down again. */
  private trail: { x: number; y: number; t: number; gap: boolean }[] = [];
  private spaceHeld = false;
  private liveFrame = 0;
  private liveDirty = false;
  private disposed = false;

  constructor(surfaces: Surfaces, port: OverlayPort) {
    this.el = surfaces;
    this.port = port;
    const context = (canvas: HTMLCanvasElement): CanvasRenderingContext2D => {
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('This browser cannot draw on a canvas.');
      return ctx;
    };
    this.ctx = { bg: context(surfaces.bg), ink: context(surfaces.ink), marks: context(surfaces.marks), live: context(surfaces.live) };
    this.shown = getState();
    this.page = currentPage();
    this.palm.enabled = this.shown.settings.palmRejection;
    this.listen();
    this.resize();
    this.goHome();
    this.readFonts();
  }

  dispose(): void {
    this.disposed = true;
    this.cancelAction();
    clearTimeout(this.settleTimer);
    cancelAnimationFrame(this.animation);
    cancelAnimationFrame(this.liveFrame);
    for (const off of this.cleanup) off();
  }

  /* ---------------------------------------------------------------- */
  /* Wiring                                                            */
  /* ---------------------------------------------------------------- */

  private listen(): void {
    const { root } = this.el;
    const on = <K extends keyof HTMLElementEventMap>(type: K, fn: (e: HTMLElementEventMap[K]) => void, options?: AddEventListenerOptions): void => {
      root.addEventListener(type, fn, options);
      this.cleanup.push(() => root.removeEventListener(type, fn, options));
    };
    on('pointerdown', (e) => this.onDown(e));
    on('pointermove', (e) => this.onMove(e));
    on('pointerup', (e) => this.onUp(e, false));
    on('pointercancel', (e) => this.onUp(e, true));
    on('pointerleave', () => {
      this.hoverAt = null;
      this.redrawLive();
    });
    on('wheel', (e) => this.onWheel(e), { passive: false });
    on('contextmenu', (e) => {
      if (!isTyping(e.target)) e.preventDefault();
    });
    // `touch-action: none` alone does not stop the iPadOS loupe, Scribble or text selection
    // on a long pencil press. Cancelling the touch events does, and leaves pointer events be.
    const quiet = (e: TouchEvent): void => {
      const onUi = e.target instanceof Element && e.target.closest('[data-ui]');
      if (!onUi && e.cancelable) e.preventDefault();
    };
    on('touchstart', quiet, { passive: false });
    on('touchmove', quiet, { passive: false });
    for (const type of ['gesturestart', 'gesturechange', 'gestureend']) {
      const stop = (e: Event): void => e.preventDefault();
      document.addEventListener(type, stop, { passive: false });
      this.cleanup.push(() => document.removeEventListener(type, stop));
    }

    const key = (e: KeyboardEvent): void => {
      if (e.code !== 'Space' || isTyping(e.target)) return;
      e.preventDefault();
      this.spaceHeld = e.type === 'keydown';
      this.updateCursor();
    };
    window.addEventListener('keydown', key);
    window.addEventListener('keyup', key);
    this.cleanup.push(() => {
      window.removeEventListener('keydown', key);
      window.removeEventListener('keyup', key);
    });

    const observer = new ResizeObserver(() => {
      const wasHome = this.atHome;
      this.resize();
      if (wasHome) this.goHome();
      else this.setView(this.clampView(this.view));
      this.settle();
    });
    observer.observe(root);
    this.cleanup.push(() => observer.disconnect());
    this.cleanup.push(subscribe(() => this.onStore()));
  }

  setTopInset(top: number): void {
    if (Math.abs(top - this.top) < 1) return;
    const wasHome = this.atHome;
    this.top = top;
    if (wasHome) this.goHome();
  }

  /** Fetches web fonts for the current page, then repaints with them. */
  private readFonts(): void {
    const page = this.page;
    if (!page) return;
    void loadPageFonts(page.content).then((arrived) => {
      if (!arrived || this.disposed) return;
      this.paintInk();
      this.updateFrame();
    });
  }

  private resize(): void {
    const box = this.el.root.getBoundingClientRect();
    this.rect = { left: box.left, top: box.top, width: Math.max(1, box.width), height: Math.max(1, box.height) };
    // Follow the display's real density, but stay well below the iPadOS canvas limit.
    const density = window.devicePixelRatio || 1;
    this.dpr = Math.min(density, Math.sqrt(12_000_000 / (this.rect.width * this.rect.height)));
    for (const name of ['bg', 'ink', 'marks', 'live'] as const) {
      const canvas = this.el[name];
      canvas.width = Math.round(this.rect.width * this.dpr);
      canvas.height = Math.round(this.rect.height * this.dpr);
      canvas.style.width = `${this.rect.width}px`;
      canvas.style.height = `${this.rect.height}px`;
    }
  }

  private onStore(): void {
    const next = getState();
    const prev = this.shown;
    if (next === prev) return;
    this.shown = next;
    const page = currentPage(next);
    const before = this.page;
    this.page = page;
    if (next.settings.palmRejection !== prev.settings.palmRejection) {
      this.palm.enabled = next.settings.palmRejection;
      this.palm.reset();
    }
    if (next.tool !== prev.tool) {
      this.trail = [];
      this.cancelAction();
      this.updateCursor();
      this.redrawLive();
    }
    if (!page) return;
    if (page.id !== before?.id) {
      this.trail = [];
      this.cancelAction();
      const sameSize = before && before.width === page.width && before.height === page.height;
      if (!sameSize || this.atHome) this.goHome();
      else this.setView(this.clampView({ ...this.view, y: this.top }));
      this.settle();
      this.readFonts();
      return;
    }
    if (page.content.texts !== before.content.texts || page.content.stickers !== before.content.stickers) this.readFonts();
    const editing = next.editingTextId !== prev.editingTextId;
    if (page.template !== before.template || page.tint !== before.tint) this.paintBackground();
    if (page.content !== before.content || editing) this.paintChanges(before.content, page.content, editing);
    if (page.content !== before.content || next.selection !== prev.selection || editing) this.updateFrame();
  }

  /* ---------------------------------------------------------------- */
  /* Coordinates and view                                              */
  /* ---------------------------------------------------------------- */

  private toScreen(e: { clientX: number; clientY: number }): Vec {
    return { x: e.clientX - this.rect.left, y: e.clientY - this.rect.top };
  }

  private toPage(p: Vec): Vec {
    return { x: (p.x - this.view.x) / this.view.scale, y: (p.y - this.view.y) / this.view.scale };
  }

  /** Default view: page width fills the screen, from the top of the page. */
  private homeView(): View {
    const page = this.page;
    if (!page) return this.view;
    const scale = clamp((this.rect.width - GUTTER * 2) / page.width, MIN_ZOOM, 1.3);
    return this.clampView({ scale, x: 0, y: this.top });
  }

  private fitView(): View {
    const page = this.page;
    if (!page) return this.view;
    const width = this.rect.width - GUTTER * 2;
    const height = this.rect.height - this.top - BOTTOM;
    return this.clampView({ scale: clamp(Math.min(width / page.width, height / page.height), MIN_ZOOM, MAX_ZOOM), x: 0, y: 0 });
  }

  private goHome(): void {
    this.setView(this.homeView());
    this.atHome = true;
    this.settle();
  }

  /** Zoom badge: switches between fitting the whole page and 100%. */
  toggleZoom(): void {
    const fit = this.fitView();
    const atFit = Math.abs(this.view.scale - fit.scale) < 0.01;
    const middle = { x: this.rect.width / 2, y: this.rect.height / 2 };
    this.animateTo(atFit ? this.clampView(this.zoomed(this.view, middle, 1)) : fit);
  }

  zoomBy(factor: number): void {
    const middle = { x: this.rect.width / 2, y: this.rect.height / 2 };
    this.animateTo(this.clampView(this.zoomed(this.view, middle, this.view.scale * factor)));
  }

  private zoomed(from: View, at: Vec, scale: number): View {
    const next = clamp(scale, MIN_ZOOM, MAX_ZOOM);
    const k = next / from.scale;
    return { scale: next, x: at.x - (at.x - from.x) * k, y: at.y - (at.y - from.y) * k };
  }

  /** Centres a page that fits, and keeps a larger one from being lost off screen. */
  private clampView(view: View): View {
    const page = this.page;
    if (!page) return view;
    const axis = (pos: number, size: number, room: number, start: number, end: number): number => {
      const inner = room - start - end;
      if (size <= inner) return start + (inner - size) / 2;
      return clamp(pos, room - end - size, start);
    };
    return {
      scale: view.scale,
      x: axis(view.x, page.width * view.scale, this.rect.width, GUTTER, GUTTER),
      y: axis(view.y, page.height * view.scale, this.rect.height, this.top, BOTTOM),
    };
  }

  private setView(view: View): void {
    this.view = view;
    this.atHome = false;
    const k = view.scale / this.drawn.scale;
    const same = k === 1 && view.x === this.drawn.x && view.y === this.drawn.y;
    // Move the painted layers with a compositor transform, then repaint sharp.
    this.el.stack.style.transform = same ? '' : `translate(${view.x - this.drawn.x * k}px, ${view.y - this.drawn.y * k}px) scale(${k})`;
    this.port.moveView(view);
    this.updateFrame();
    const zoom = Math.round(view.scale * 100) / 100;
    if (getState().zoom !== zoom) setState({ zoom });
    if (same) return;
    clearTimeout(this.settleTimer);
    // Light pages repaint within the frame budget, so they stay sharp during the gesture too.
    if (this.paintCost < 6 && this.drawn.scale === view.scale) this.settle();
    else this.settleTimer = window.setTimeout(() => this.settle(), SETTLE_MS);
  }

  /** Repaints every layer at the current view and drops the temporary transform. */
  private settle(): void {
    if (this.disposed) return;
    clearTimeout(this.settleTimer);
    this.drawn = this.view;
    this.el.stack.style.transform = '';
    const start = performance.now();
    this.paintBackground();
    this.paintInk();
    this.paintCost = performance.now() - start;
    this.redrawLive();
  }

  private animateTo(target: View): void {
    cancelAnimationFrame(this.animation);
    const from = this.view;
    const start = performance.now();
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const tick = (now: number): void => {
      const u = reduced ? 1 : clamp((now - start) / 220, 0, 1);
      const k = 1 - (1 - u) ** 3;
      this.setView({
        scale: from.scale + (target.scale - from.scale) * k,
        x: from.x + (target.x - from.x) * k,
        y: from.y + (target.y - from.y) * k,
      });
      if (u < 1) this.animation = requestAnimationFrame(tick);
      else this.settle();
    };
    this.animation = requestAnimationFrame(tick);
  }

  /* ---------------------------------------------------------------- */
  /* Painting the static layers                                        */
  /* ---------------------------------------------------------------- */

  private useView(ctx: CanvasRenderingContext2D, view: View): void {
    const s = view.scale * this.dpr;
    ctx.setTransform(s, 0, 0, s, view.x * this.dpr, view.y * this.dpr);
  }

  private paintBackground(): void {
    const { bg: ctx } = this.ctx;
    const page = this.page;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.el.bg.width, this.el.bg.height);
    if (!page) return;
    this.useView(ctx, this.drawn);
    const px = 1 / this.drawn.scale;
    ctx.fillStyle = 'rgba(122, 74, 96, 0.03)';
    for (const spread of [7, 5, 4, 2, 1]) {
      ctx.fillRect(-spread * px, (-spread + 3) * px, page.width + spread * 2 * px, page.height + spread * 2 * px);
    }
    const scale = this.drawn.scale * this.dpr;
    drawPaper(ctx, page, scale);
    if (!page.pdf) return;
    const { assetId, pageIndex } = page.pdf;
    const cached = cachedPdfBitmap(assetId, pageIndex, scale);
    if (cached) ctx.drawImage(cached.canvas, 0, 0, page.width, page.height);
    if (cached?.exact) return;
    pdfPageBitmap(assetId, pageIndex, scale).then(
      () => {
        if (!this.disposed && this.page?.id === page.id) this.paintBackground();
      },
      () => {
        if (this.disposed || this.page?.id !== page.id) return;
        this.useView(ctx, this.drawn);
        ctx.fillStyle = '#9A6F80';
        ctx.font = '600 18px Nunito, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('This PDF page could not be shown. Your notes on it are safe.', page.width / 2, 80);
      },
    );
  }

  /** Paints committed content. With `region`, only that part of the page is cleared and redrawn. */
  private paintInk(region?: Box): void {
    const page = this.page;
    const { width, height } = this.el.ink;
    const s = this.drawn.scale * this.dpr;
    const ox = this.drawn.x * this.dpr;
    const oy = this.drawn.y * this.dpr;
    // Whole device pixels, so a partial repaint leaves no seams.
    const left = region ? Math.max(0, Math.floor(region.minX * s + ox) - 2) : 0;
    const top = region ? Math.max(0, Math.floor(region.minY * s + oy) - 2) : 0;
    const right = region ? Math.min(width, Math.ceil(region.maxX * s + ox) + 2) : width;
    const bottom = region ? Math.min(height, Math.ceil(region.maxY * s + oy) + 2) : height;
    if (right <= left || bottom <= top) return;
    const visible: Box = { minX: (left - ox) / s, minY: (top - oy) / s, maxX: (right - ox) / s, maxY: (bottom - oy) / s };
    const editing = getState().editingTextId;
    const skip = editing ? new Set([...this.lifted, editing]) : this.lifted;

    for (const name of ['ink', 'marks'] as const) {
      const ctx = this.ctx[name];
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.beginPath();
      ctx.rect(left, top, right - left, bottom - top);
      ctx.clip();
      ctx.clearRect(left, top, right - left, bottom - top);
      if (page) {
        this.useView(ctx, this.drawn);
        ctx.beginPath();
        ctx.rect(0, 0, page.width, page.height);
        ctx.clip();
        if (name === 'ink') {
          drawElements(ctx, page.content, { skip, view: visible, onImageReady: () => this.onImageReady(page.id) });
          drawTapes(ctx, page.content, { skip, view: visible });
        } else {
          drawHighlights(ctx, page.content, { skip, view: visible });
          clearUnderTapes(ctx, page.content, 'nothing', skip);
        }
      }
      ctx.restore();
    }
  }

  private onImageReady(pageId: ID): void {
    if (!this.disposed && this.page?.id === pageId) this.paintInk();
  }

  /** Repaints only where strokes were added, removed or replaced. */
  private paintChanges(before: PageContent, after: PageContent, force: boolean): void {
    if (force || before.texts !== after.texts || before.stickers !== after.stickers) {
      this.paintInk();
      return;
    }
    const old = new Set(before.strokes);
    let region = emptyBox();
    for (const stroke of after.strokes) if (!old.delete(stroke)) region = unionBox(region, strokeBox(stroke));
    for (const stroke of old) region = unionBox(region, strokeBox(stroke));
    if (isEmptyBox(region)) return;
    // Fountain outlines can swell a little past the nominal width.
    this.paintInk({ minX: region.minX - 6, minY: region.minY - 6, maxX: region.maxX + 6, maxY: region.maxY + 6 });
  }

  /* ---------------------------------------------------------------- */
  /* Painting the live layer                                           */
  /* ---------------------------------------------------------------- */

  private redrawLive(): void {
    this.liveDirty = true;
    if (this.liveFrame) return;
    this.liveFrame = requestAnimationFrame(() => {
      this.liveFrame = 0;
      if (!this.liveDirty || this.disposed) return;
      this.liveDirty = false;
      this.paintLive();
    });
  }

  private paintLive(): void {
    const ctx = this.ctx.live;
    const page = this.page;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.el.live.width, this.el.live.height);
    if (!page) return;
    const action = this.action;
    this.el.live.style.mixBlendMode = action?.kind === 'ink' && action.base.tool === 'highlighter' ? 'multiply' : 'normal';

    // The live canvas sits inside the moving stack, so it shares the painted view.
    this.useView(ctx, this.drawn);
    if (action?.kind === 'ink') {
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, page.width, page.height);
      ctx.clip();
      this.paintActiveStroke(ctx, action);
      ctx.restore();
    } else if (action?.kind === 'tape') {
      paintTape(ctx, action.stroke);
    } else if (action?.kind === 'lasso') {
      this.paintLasso(ctx, action.path);
    } else if (action?.kind === 'transform' && action.moved && action.handle !== 'width') {
      this.paintLifted(ctx, page.content, action);
    }
    const ring = action?.kind === 'erase' ? action.last : getState().tool === 'eraser' ? this.hoverAt : null;
    if (ring) this.paintEraserRing(ctx, ring);
    if (this.trail.length > 0) this.paintLaser(ctx);
  }

  private paintActiveStroke(ctx: CanvasRenderingContext2D, action: InkAction): void {
    const { base } = action;
    const color = base.tool === 'highlighter' ? highlighterInk(base.color) : base.color;
    if (action.shape) {
      const stroke = shapeStroke(action.shape, base);
      // A brief swell tells the hand that the shape has snapped.
      const age = clamp((performance.now() - action.popStart) / 200, 0, 1);
      const swell = Math.sin(age * Math.PI) * (1 - age * 0.4);
      const art = strokeArt(stroke);
      if (base.tool !== 'highlighter' && swell > 0.01) {
        ctx.save();
        ctx.globalAlpha = swell * 0.28;
        paintStroke(ctx, { ...art, width: art.width + 9 * swell }, color);
        ctx.restore();
      }
      paintStroke(ctx, { ...art, width: art.width * (1 + swell * 0.35) }, color);
      if (age < 1) this.redrawLive();
      return;
    }
    paintStroke(ctx, buildStrokeArt({ ...base, points: action.live.preview() }, false), color);
  }

  private paintLasso(ctx: CanvasRenderingContext2D, path: readonly Vec[]): void {
    if (path.length < 2) return;
    const px = 1 / this.drawn.scale;
    ctx.beginPath();
    ctx.moveTo(path[0]!.x, path[0]!.y);
    for (const p of path) ctx.lineTo(p.x, p.y);
    ctx.fillStyle = 'rgba(217, 87, 126, 0.07)';
    ctx.fill();
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.lineWidth = 2 * px;
    ctx.strokeStyle = '#D9577E';
    ctx.setLineDash([7 * px, 6 * px]);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  private paintLifted(ctx: CanvasRenderingContext2D, content: PageContent, action: TransformAction): void {
    const { t } = action;
    const picked: PageContent = {
      strokes: content.strokes.filter((s) => this.lifted.has(s.id)),
      texts: content.texts.filter((s) => this.lifted.has(s.id)),
      stickers: content.stickers.filter((s) => this.lifted.has(s.id)),
    };
    ctx.save();
    ctx.translate(t.origin.x + t.dx, t.origin.y + t.dy);
    ctx.rotate(t.rotation);
    ctx.scale(t.scale, t.scale);
    ctx.translate(-t.origin.x, -t.origin.y);
    drawElements(ctx, picked);
    ctx.globalAlpha = 0.6;
    drawHighlights(ctx, picked);
    ctx.globalAlpha = 1;
    drawTapes(ctx, picked);
    ctx.restore();
  }

  /** A glowing trail that thins out and disappears. It is never saved. */
  private paintLaser(ctx: CanvasRenderingContext2D): void {
    const now = performance.now();
    this.trail = this.trail.filter((p) => now - p.t < LASER_MS);
    const head = this.trail[this.trail.length - 1];
    const held = this.action?.kind === 'laser';
    if (!head) return;
    const px = 1 / this.drawn.scale;
    ctx.save();
    ctx.lineCap = 'round';
    for (const [width, color, alpha] of [
      [13, getState().settings.laser.color, 0.22],
      [6, getState().settings.laser.color, 0.9],
      [2, '#FFFFFF', 0.95],
    ] as const) {
      ctx.strokeStyle = color;
      for (let i = 1; i < this.trail.length; i++) {
        const a = this.trail[i - 1]!;
        const b = this.trail[i]!;
        if (b.gap) continue;
        const life = 1 - (now - b.t) / LASER_MS;
        ctx.globalAlpha = alpha * Math.min(1, life * 2);
        ctx.lineWidth = width * px * (0.35 + 0.65 * life);
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      }
      // While the pen rests on the page, the dot stays lit.
      if (held) {
        ctx.globalAlpha = alpha;
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(head.x, head.y, (width / 2 + 1) * px, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
    if (held) head.t = now;
    this.redrawLive();
  }

  private paintEraserRing(ctx: CanvasRenderingContext2D, at: Vec): void {
    const px = 1 / this.drawn.scale;
    ctx.beginPath();
    ctx.arc(at.x, at.y, this.eraserRadius(), 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.6)';
    ctx.fill();
    ctx.lineWidth = 1.5 * px;
    ctx.strokeStyle = 'rgba(90, 60, 75, 0.65)';
    ctx.stroke();
  }

  /** The eraser keeps its size on screen, so zooming in makes it more precise. */
  private eraserRadius(): number {
    return getState().settings.eraser.size / 2 / this.view.scale;
  }

  /* ---------------------------------------------------------------- */
  /* Selection frame                                                   */
  /* ---------------------------------------------------------------- */

  private updateFrame(): void {
    const page = this.page;
    const { selection } = getState();
    if (!page || selectionCount(selection) === 0) {
      this.port.moveFrame(null, this.view);
      return;
    }
    const action = this.action;
    if (action?.kind === 'transform' && action.moved && action.handle !== 'width') {
      const { frame, t } = action;
      const c = applyTransform({ x: frame.cx, y: frame.cy }, t);
      this.port.moveFrame(
        { cx: c.x, cy: c.y, width: frame.width * t.scale, height: frame.height * t.scale, rotation: frame.rotation + t.rotation },
        this.view,
      );
      return;
    }
    this.port.moveFrame(selectionFrame(page.content, selection), this.view);
  }

  private updateCursor(): void {
    const { tool } = getState();
    const panning = this.spaceHeld || tool === 'hand';
    this.el.root.style.cursor = panning
      ? this.action?.kind === 'pan'
        ? 'grabbing'
        : 'grab'
      : tool === 'eraser'
        ? 'none'
        : tool === 'text'
          ? 'text'
          : 'crosshair';
  }

  /* ---------------------------------------------------------------- */
  /* Pointer events                                                    */
  /* ---------------------------------------------------------------- */

  private onDown(e: PointerEvent): void {
    const target = e.target instanceof Element ? e.target : null;
    if (target?.closest('[data-ui]')) return;
    const role = this.palm.down({ id: e.pointerId, type: e.pointerType, width: e.width, height: e.height, time: e.timeStamp });
    if (role === 'ignore' || !this.page) return;
    // Stop the browser from moving focus or starting a text selection.
    if (e.pointerType === 'mouse') e.preventDefault();
    const at = this.toScreen(e);

    if (e.pointerType === 'touch') {
      this.touches.set(e.pointerId, at);
      if (this.touches.size === 2) {
        this.startPinch();
        return;
      }
      if (this.touches.size > 2) return;
    }
    // A finger resting on the page must not keep the pencil from writing.
    if (e.pointerType === 'pen' && this.action?.kind === 'tap') this.cancelAction();
    if (this.action) return;
    cancelAnimationFrame(this.animation);

    const state = getState();
    const middle = e.pointerType === 'mouse' && e.button === 1;
    if (e.pointerType === 'mouse' && e.button > 1) return;
    this.capture(e.pointerId);
    if (this.spaceHeld || middle || state.tool === 'hand') {
      this.action = { kind: 'pan', pointerId: e.pointerId, start: at, last: at };
      this.updateCursor();
      return;
    }

    const point = this.toPage(at);
    const handle = target?.closest<HTMLElement>('[data-handle]')?.dataset.handle as Handle | undefined;
    if (handle) {
      this.startTransform(e.pointerId, handle, point);
      return;
    }
    const drawing = state.tool !== 'lasso' && state.tool !== 'text';
    // With a pencil around, a lone finger may point at things but never draws.
    if (role === 'gesture' && drawing) {
      this.action = { kind: 'tap', pointerId: e.pointerId, start: at };
      return;
    }

    if (state.editingTextId) finishTextEdit();
    if (selectionCount(getState().selection) > 0) setState({ selection: EMPTY_SELECTION });

    if (state.tool === 'eraser' || (e.buttons & 32) !== 0) {
      this.action = { kind: 'erase', pointerId: e.pointerId, before: this.page.content, last: point };
      this.erase(point, point);
    } else if (state.tool === 'lasso') {
      this.action = { kind: 'lasso', pointerId: e.pointerId, path: [point] };
    } else if (state.tool === 'laser') {
      this.action = { kind: 'laser', pointerId: e.pointerId, start: at };
      this.trail.push({ ...point, t: performance.now(), gap: true });
    } else if (state.tool === 'tape') {
      const { color, size } = state.settings.tape;
      const from = { ...point, p: 0.5 };
      const stroke: Stroke = { id: newId(), tool: 'tape', color, size, points: [from, from], shape: { type: 'line', smooth: false, closed: false } };
      this.action = { kind: 'tape', pointerId: e.pointerId, start: at, stroke };
    } else if (state.tool === 'text') {
      this.action = { kind: 'tap', pointerId: e.pointerId, start: at };
    } else {
      this.startInk(e, at);
    }
    this.redrawLive();
  }

  private capture(pointerId: number): void {
    try {
      this.el.root.setPointerCapture(pointerId);
    } catch {
      // The pointer was already released; its up event still arrives through bubbling.
    }
  }

  private onMove(e: PointerEvent): void {
    const at = this.toScreen(e);
    if (e.pointerType === 'pen' && e.buttons === 0) this.palm.hover(e.timeStamp);
    if (e.pointerType === 'touch') {
      if (this.palm.isPalm(e.pointerId)) return;
      if (this.touches.has(e.pointerId)) this.touches.set(e.pointerId, at);
    } else if (getState().tool === 'eraser') {
      this.hoverAt = this.toPage(at);
      if (!this.action) this.redrawLive();
    }

    const action = this.action;
    if (!action) return;
    if (action.kind === 'pinch') {
      if (action.ids.includes(e.pointerId)) this.pinch(action);
      return;
    }
    if (action.pointerId !== e.pointerId) return;
    switch (action.kind) {
      case 'ink':
        this.extendInk(e, action);
        break;
      case 'erase':
        for (const sample of this.samples(e)) {
          const p = this.toPage(this.toScreen(sample));
          this.erase(action.last, p);
          action.last = p;
        }
        this.redrawLive();
        break;
      case 'lasso': {
        for (const sample of this.samples(e)) {
          const p = this.toPage(this.toScreen(sample));
          if (dist(p, action.path[action.path.length - 1]!) * this.view.scale > 2) action.path.push(p);
        }
        this.redrawLive();
        break;
      }
      case 'transform':
        this.dragTransform(action, this.toPage(at));
        break;
      case 'pan':
        this.setView(this.clampView({ ...this.view, x: this.view.x + at.x - action.last.x, y: this.view.y + at.y - action.last.y }));
        action.last = at;
        break;
      case 'tape': {
        const from = action.stroke.points[0]!;
        const to = snapLineEnd(from, this.toPage(at), 6);
        action.stroke = { ...action.stroke, points: [from, { ...to, p: 0.5 }] };
        this.redrawLive();
        break;
      }
      case 'laser':
        for (const sample of this.samples(e)) this.trail.push({ ...this.toPage(this.toScreen(sample)), t: performance.now(), gap: false });
        this.redrawLive();
        break;
      case 'tap':
        break;
    }
  }

  private onUp(e: PointerEvent, cancelled: boolean): void {
    this.palm.up({ id: e.pointerId, type: e.pointerType, time: e.timeStamp });
    this.touches.delete(e.pointerId);
    const action = this.action;
    if (!action) return;
    if (action.kind === 'pinch') {
      if (action.ids.includes(e.pointerId)) this.endPinch(action);
      return;
    }
    if (action.pointerId !== e.pointerId) return;
    // A cancelled touch was the system taking over; a cancelled pencil stroke is still real ink.
    if (cancelled && e.pointerType !== 'pen') {
      this.cancelAction();
      return;
    }
    if (!cancelled && action.kind !== 'pan') this.onMove(e);
    this.action = null;
    const page = this.page;
    const at = this.toScreen(e);
    switch (action.kind) {
      case 'ink':
        if (page) this.commitInk(action, page);
        break;
      case 'erase':
        if (page && page.content !== action.before) commitContent(page.id, page.content, action.before);
        break;
      case 'lasso':
        if (page) this.finishLasso(action.path, page);
        break;
      case 'transform':
        if (page) this.finishTransform(action, page);
        break;
      case 'tape':
        if (page && !this.tapTape(action.start, at, page)) this.commitTape(action.stroke, page);
        break;
      case 'laser':
        if (page) this.tapTape(action.start, at, page);
        break;
      case 'pan':
        if (page) this.tapTape(action.start, at, page);
        this.settle();
        this.updateCursor();
        break;
      case 'tap':
        if (!page || dist(action.start, at) >= 14 || this.tapTape(action.start, at, page)) break;
        if (getState().tool === 'text') this.tapText(this.toPage(action.start), page);
        break;
    }
    if (e.pointerType === 'touch') this.hoverAt = null;
    this.redrawLive();
  }

  /** Every hardware sample since the last event: up to 240 a second from Apple Pencil. */
  private samples(e: PointerEvent): PointerEvent[] {
    const list = e.getCoalescedEvents?.() ?? [];
    return list.length > 0 ? list : [e];
  }

  private cancelAction(): void {
    const action = this.action;
    this.action = null;
    if (!action) return;
    if (action.kind === 'ink') clearTimeout(action.timer);
    if ((action.kind === 'erase' || (action.kind === 'transform' && action.handle === 'width')) && this.page && this.page.content !== action.before) {
      previewContent(this.page.id, action.before);
    }
    if (this.lifted.size > 0) {
      this.lifted = new Set();
      this.paintInk();
    }
    this.updateFrame();
    this.redrawLive();
  }

  /* ----------------------------- ink ------------------------------- */

  private rawSample(e: PointerEvent): RawSample {
    const p = this.toPage(this.toScreen(e));
    return { x: p.x, y: p.y, p: e.pressure, t: e.timeStamp, tiltX: e.tiltX, tiltY: e.tiltY };
  }

  private startInk(e: PointerEvent, at: Vec): void {
    const { tool, settings } = getState();
    const shapeMode = tool === 'shape';
    const inkTool: InkTool = shapeMode ? 'ballpoint' : (tool as InkTool);
    const pen = shapeMode ? settings.shape : settings[inkTool];
    const base: InkAction['base'] = { id: newId(), tool: inkTool, color: pen.color, size: pen.size };
    if (inkTool === 'fountain') {
      // Leaning the pencil broadens the nib, as it would on paper.
      const lean = clamp((Math.hypot(e.tiltX, e.tiltY) - 35) / 40, 0, 1);
      base.flatness = clamp(settings.fountain.flatness + lean * 0.3, 0, 1);
    }
    if (inkTool === 'highlighter') base.tip = settings.highlighter.tip;
    // Only a pen reporting a varying value has a real sensor. Fingers and mice send a constant.
    const sensor = e.pointerType === 'pen' && e.pressure > 0 && e.pressure !== 0.5;
    const action: InkAction = {
      kind: 'ink',
      pointerId: e.pointerId,
      live: new LiveStroke(settings.smoothing, !sensor),
      base,
      shapeMode,
      anchor: at,
      timer: 0,
      shape: null,
      snapAt: at,
      popStart: 0,
      adjusting: false,
    };
    action.live.push(this.rawSample(e));
    this.action = action;
    this.armHold(action);
  }

  private armHold(action: InkAction): void {
    clearTimeout(action.timer);
    if (getState().settings.holdToSnap || action.shapeMode) action.timer = window.setTimeout(() => this.snap(action), HOLD_MS);
  }

  private extendInk(e: PointerEvent, action: InkAction): void {
    const at = this.toScreen(e);
    if (action.shape) {
      if (!action.adjusting && dist(at, action.snapAt) < HOLD_SLOP) return;
      action.adjusting = true;
      // Lines and arrows stay attached to the pen; other shapes are already final.
      if (action.shape.type === 'line' || action.shape.type === 'arrow') {
        const tolerance = action.base.tool === 'highlighter' ? 8 : 4;
        action.shape = { ...action.shape, to: snapLineEnd(action.shape.from, this.toPage(at), tolerance) };
        this.redrawLive();
      }
      return;
    }
    for (const sample of this.samples(e)) action.live.push(this.rawSample(sample));
    if (dist(at, action.anchor) >= HOLD_SLOP) {
      action.anchor = at;
      this.armHold(action);
    }
    this.redrawLive();
  }

  private identify(action: InkAction): Shape | null {
    const path = action.live.path();
    if (action.base.tool !== 'highlighter') return recognizeShape(path);
    const shape = recognizeShape(path);
    return shape && shape.type !== 'line' && shape.type !== 'arrow' ? shape : straightHighlight(path);
  }

  /** What a finished pen stroke crosses out, if it was a scribble over writing. */
  private crossedOut(action: InkAction): ReadonlySet<ID> {
    const pen = action.base.tool !== 'highlighter' && !action.shapeMode && !action.shape;
    if (!pen || !this.page || !getState().settings.scribbleToErase) return new Set();
    return scribbledOver(action.live.path(), this.page.content.strokes);
  }

  private snap(action: InkAction): void {
    if (this.action !== action || action.shape) return;
    if (this.crossedOut(action).size > 0) return;
    const shape = this.identify(action);
    if (!shape) return;
    action.shape = shape;
    action.snapAt = action.anchor;
    action.popStart = performance.now();
    this.redrawLive();
  }

  private commitInk(action: InkAction, page: Page): void {
    clearTimeout(action.timer);
    const gone = this.crossedOut(action);
    if (gone.size > 0) {
      commitContent(page.id, { ...page.content, strokes: page.content.strokes.filter((s) => !gone.has(s.id)) });
      return;
    }
    const shape = action.shape ?? (action.shapeMode ? this.identify(action) : null);
    const stroke: Stroke = shape ? shapeStroke(shape, action.base) : { ...action.base, points: action.live.finish() };
    // Ink drawn entirely off the paper would be saved but never seen.
    const sheet: Box = { minX: 0, minY: 0, maxX: page.width, maxY: page.height };
    if (stroke.points.length === 0 || !boxesOverlap(strokeBox(stroke), sheet)) return;
    commitContent(page.id, { ...page.content, strokes: [...page.content.strokes, stroke] });
  }

  /** A tap on a tape peels it off or puts it back. True when the press was such a tap. */
  private tapTape(start: Vec, end: Vec, page: Page): boolean {
    if (dist(start, end) >= 10) return false;
    const tape = tapeAt(page.content, this.toPage(start), 4 / this.view.scale);
    // With the text tool, a peeled tape gives way to the writing under it.
    if (!tape || (tape.peeled && getState().tool === 'text')) return false;
    peelTape(page.id, !tape.peeled, tape.id);
    return true;
  }

  private commitTape(stroke: Stroke, page: Page): void {
    const sheet: Box = { minX: 0, minY: 0, maxX: page.width, maxY: page.height };
    if (pathLength(stroke.points) * this.view.scale < 10 || !boxesOverlap(strokeBox(stroke), sheet)) return;
    commitContent(page.id, { ...page.content, strokes: [...page.content.strokes, stroke] });
  }

  private erase(from: Vec, to: Vec): void {
    const page = this.page;
    if (!page) return;
    const { mode } = getState().settings.eraser;
    const cut = mode === 'stroke' ? eraseStrokes : precisionErase;
    const strokes = cut(page.content.strokes, from, to, this.eraserRadius());
    if (strokes !== page.content.strokes) previewContent(page.id, { ...page.content, strokes });
  }

  /* ---------------------------- lasso ------------------------------ */

  private finishLasso(path: Vec[], page: Page): void {
    if (path.length < 4 || pathLength(path) * this.view.scale < 24) {
      this.selectAt(path[0]!, page);
      return;
    }
    setState({ selection: selectWithLasso(page.content, path) });
  }

  private selectAt(point: Vec, page: Page): void {
    const text = textAt(page.content, point);
    const sticker = text ? undefined : stickerAt(page.content, point);
    if (text) setState({ selection: { strokeIds: [], textIds: [text.id], stickerIds: [] } });
    else if (sticker) setState({ selection: { strokeIds: [], textIds: [], stickerIds: [sticker.id] } });
  }

  private tapText(point: Vec, page: Page): void {
    const hit = textAt(page.content, point);
    if (hit) beginTextEdit(hit.id);
    else if (point.x >= 0 && point.y >= 0 && point.x <= page.width && point.y <= page.height) createTextAt(point);
  }

  /* -------------------------- transforms --------------------------- */

  private startTransform(pointerId: number, handle: Handle, start: Vec): void {
    const page = this.page;
    const { selection } = getState();
    const frame = page && selectionFrame(page.content, selection);
    if (!page || !frame) return;
    let origin: Vec = { x: frame.cx, y: frame.cy };
    const corner = ['nw', 'ne', 'se', 'sw'].indexOf(handle);
    // Resizing pivots on the opposite corner, which stays where it is.
    if (corner >= 0) origin = rectCorners(frame.cx, frame.cy, frame.width, frame.height, frame.rotation)[(corner + 2) % 4]!;
    this.action = {
      kind: 'transform',
      pointerId,
      handle,
      start,
      frame,
      selection,
      t: { origin, dx: 0, dy: 0, scale: 1, rotation: 0 },
      moved: false,
      before: page.content,
    };
  }

  private dragTransform(action: TransformAction, at: Vec): void {
    if (!action.moved) {
      if (dist(at, action.start) * this.view.scale < 4) return;
      action.moved = true;
      if (action.handle !== 'width') {
        if (getState().editingTextId) finishTextEdit(true);
        // Finishing an edit may have trimmed the text, so continue from the current content.
        const frame = this.page && selectionFrame(this.page.content, getState().selection);
        if (!frame) {
          this.cancelAction();
          return;
        }
        action.frame = frame;
        this.lifted = selectionIds(action.selection);
        this.paintInk();
      }
    }
    const { frame, start, t } = action;
    if (action.handle === 'width') {
      const id = action.selection.textIds[0];
      const along = (at.x - frame.cx) * Math.cos(frame.rotation) + (at.y - frame.cy) * Math.sin(frame.rotation);
      if (id) resizeTextBox(id, Math.max(60, along + frame.width / 2));
      return;
    }
    if (action.handle === 'move') {
      t.dx = at.x - start.x;
      t.dy = at.y - start.y;
    } else if (action.handle === 'rotate') {
      const angle = (p: Vec): number => Math.atan2(p.y - frame.cy, p.x - frame.cx);
      const total = frame.rotation + angle(at) - angle(start);
      const quarter = Math.PI / 4;
      const nearest = Math.round(total / quarter) * quarter;
      t.rotation = (Math.abs(total - nearest) < 0.06 ? nearest : total) - frame.rotation;
    } else {
      const longest = Math.max(frame.width, frame.height);
      t.scale = clamp(dist(at, t.origin) / Math.max(dist(start, t.origin), 1), 12 / longest, 4000 / longest);
    }
    this.updateFrame();
    this.redrawLive();
  }

  private finishTransform(action: TransformAction, page: Page): void {
    if (!action.moved) {
      // A plain tap on a selected text box opens it for typing.
      const { selection } = action;
      if (action.handle === 'move' && selection.textIds.length === 1 && selectionCount(selection) === 1) beginTextEdit(selection.textIds[0]!);
      return;
    }
    if (action.handle === 'width') {
      if (!getState().editingTextId) commitContent(page.id, page.content, action.before);
      return;
    }
    const moved = transformSelection(page.content, action.selection, action.t);
    this.lifted = new Set();
    commitContent(page.id, moved);
    this.updateFrame();
  }

  /* --------------------------- gestures ---------------------------- */

  private startPinch(): void {
    const action = this.action;
    // The first finger may have begun a stroke before the second landed: that was the pinch.
    if (action) this.cancelAction();
    cancelAnimationFrame(this.animation);
    const [a, b] = [...this.touches.entries()] as [[number, Vec], [number, Vec]];
    this.capture(a[0]);
    this.capture(b[0]);
    this.action = {
      kind: 'pinch',
      ids: [a[0], b[0]],
      startGap: Math.max(dist(a[1], b[1]), 10),
      startMid: { x: (a[1].x + b[1].x) / 2, y: (a[1].y + b[1].y) / 2 },
      startView: this.view,
    };
  }

  private pinch(action: PinchAction): void {
    const a = this.touches.get(action.ids[0]);
    const b = this.touches.get(action.ids[1]);
    if (!a || !b) return;
    let ratio = dist(a, b) / action.startGap;
    // Two fingers sliding together never stay exactly parallel: treat near-1 as a pure pan.
    if (Math.abs(ratio - 1) < 0.05) ratio = 1;
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const zoomed = this.zoomed(action.startView, action.startMid, action.startView.scale * ratio);
    const wanted = { ...zoomed, x: zoomed.x + mid.x - action.startMid.x, y: zoomed.y + mid.y - action.startMid.y };
    const held = this.clampView(wanted);
    // Rubber-band past the edges; `endPinch` springs back or turns the page.
    this.setView({ scale: wanted.scale, x: held.x + (wanted.x - held.x) * 0.45, y: held.y + (wanted.y - held.y) * 0.45 });
  }

  private endPinch(action: PinchAction): void {
    this.action = null;
    const held = this.clampView(this.view);
    const pull = this.view.x - held.x;
    const { pageIndex, pages } = getState();
    const panned = Math.abs(this.view.scale / action.startView.scale - 1) < 0.05;
    const turn = panned && Math.abs(pull) > 55 ? (pull < 0 ? 1 : -1) : 0;
    if (turn !== 0 && pages[pageIndex + turn]) {
      goToPage(pageIndex + turn);
      return;
    }
    this.animateTo(held);
  }

  private onWheel(e: WheelEvent): void {
    if (e.target instanceof Element && e.target.closest('[data-ui]')) return;
    e.preventDefault();
    cancelAnimationFrame(this.animation);
    const at = this.toScreen(e);
    const unit = e.deltaMode === 1 ? 16 : 1;
    if (e.ctrlKey || e.metaKey) {
      const next = this.zoomed(this.view, at, this.view.scale * Math.exp(clamp(-e.deltaY * unit, -60, 60) * 0.008));
      this.setView(this.clampView(next));
      return;
    }
    const dx = (e.shiftKey ? e.deltaY : e.deltaX) * unit;
    const dy = (e.shiftKey ? 0 : e.deltaY) * unit;
    this.setView(this.clampView({ ...this.view, x: this.view.x - dx, y: this.view.y - dy }));
  }
}
