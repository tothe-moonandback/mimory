import { newId } from '../lib/id';
import type { Box, ID, PageContent, Selection, Sticker, Stroke, TextBox, Vec } from '../types';
import {
  centerlineBox,
  emptyBox,
  isEmptyBox,
  pointInPolygon,
  pointsBox,
  rectCorners,
  rotatePoint,
  strokeBox,
  strokeInPolygon,
  unionBox,
} from './strokeGeometry';
import { layoutText, textCenter } from './textLayout';

export const EMPTY_SELECTION: Selection = { strokeIds: [], textIds: [], stickerIds: [] };

export const selectionCount = (s: Selection): number => s.strokeIds.length + s.textIds.length + s.stickerIds.length;

export const selectionIds = (s: Selection): Set<ID> => new Set([...s.strokeIds, ...s.textIds, ...s.stickerIds]);

export function textCorners(text: TextBox): Vec[] {
  const c = textCenter(text);
  return rectCorners(c.x, c.y, text.width, layoutText(text).height, text.rotation);
}

export const stickerCorners = (s: Sticker): Vec[] => rectCorners(s.x, s.y, s.width, s.height, s.rotation);

/** Boxes count as lassoed when their centre, or most of their corners, is inside. */
function cornersInPolygon(corners: Vec[], polygon: readonly Vec[]): boolean {
  const center = { x: (corners[0]!.x + corners[2]!.x) / 2, y: (corners[0]!.y + corners[2]!.y) / 2 };
  return pointInPolygon(center, polygon) || corners.filter((c) => pointInPolygon(c, polygon)).length >= 3;
}

export function selectWithLasso(content: PageContent, polygon: readonly Vec[]): Selection {
  if (polygon.length < 3) return EMPTY_SELECTION;
  const box = pointsBox(polygon);
  return {
    strokeIds: content.strokes.filter((s) => strokeInPolygon(s, polygon, box)).map((s) => s.id),
    textIds: content.texts.filter((t) => cornersInPolygon(textCorners(t), polygon)).map((t) => t.id),
    stickerIds: content.stickers.filter((s) => cornersInPolygon(stickerCorners(s), polygon)).map((s) => s.id),
  };
}

/** Topmost text box under a point. */
export function textAt(content: PageContent, p: Vec): TextBox | undefined {
  return content.texts.findLast((t) => pointInPolygon(p, textCorners(t)));
}

/** Topmost sticker under a point. */
export function stickerAt(content: PageContent, p: Vec): Sticker | undefined {
  return content.stickers.findLast((s) => pointInPolygon(p, stickerCorners(s)));
}

/** The box drawn around a selection. Tilted when one rotated text or sticker is selected. */
export interface Frame {
  cx: number;
  cy: number;
  width: number;
  height: number;
  rotation: number;
}

export function selectedStrokes(content: PageContent, selection: Selection): Stroke[] {
  const ids = new Set(selection.strokeIds);
  return content.strokes.filter((s) => ids.has(s.id));
}

export function selectionFrame(content: PageContent, selection: Selection): Frame | null {
  const strokes = selectedStrokes(content, selection);
  const texts = content.texts.filter((t) => selection.textIds.includes(t.id));
  const stickers = content.stickers.filter((s) => selection.stickerIds.includes(s.id));
  if (strokes.length === 0 && texts.length + stickers.length === 1) {
    const sticker = stickers[0];
    if (sticker) {
      return { cx: sticker.x, cy: sticker.y, width: sticker.width, height: sticker.height, rotation: sticker.rotation };
    }
    const text = texts[0]!;
    const c = textCenter(text);
    return { cx: c.x, cy: c.y, width: text.width, height: layoutText(text).height, rotation: text.rotation };
  }
  let box: Box = emptyBox();
  for (const s of strokes) box = unionBox(box, strokeBox(s));
  for (const t of texts) box = unionBox(box, pointsBox(textCorners(t)));
  for (const s of stickers) box = unionBox(box, pointsBox(stickerCorners(s)));
  if (isEmptyBox(box)) return null;
  return {
    cx: (box.minX + box.maxX) / 2,
    cy: (box.minY + box.maxY) / 2,
    width: box.maxX - box.minX,
    height: box.maxY - box.minY,
    rotation: 0,
  };
}

/** Scale and rotate about `origin`, then translate. */
export interface Transform {
  origin: Vec;
  dx: number;
  dy: number;
  scale: number;
  rotation: number;
}

export function applyTransform(p: Vec, t: Transform): Vec {
  const r = rotatePoint(p, t.origin, t.rotation);
  return {
    x: t.origin.x + (r.x - t.origin.x) * t.scale + t.dx,
    y: t.origin.y + (r.y - t.origin.y) * t.scale + t.dy,
  };
}

export const transformStroke = (stroke: Stroke, t: Transform): Stroke => ({
  ...stroke,
  size: stroke.size * t.scale,
  points: stroke.points.map((pt) => ({ ...applyTransform(pt, t), p: pt.p })),
});

export function transformText(text: TextBox, t: Transform): TextBox {
  const c = applyTransform(textCenter(text), t);
  const next = { ...text, width: text.width * t.scale, size: text.size * t.scale, rotation: text.rotation + t.rotation };
  const height = layoutText(text).height * t.scale;
  return { ...next, x: c.x - next.width / 2, y: c.y - height / 2 };
}

export function transformSticker(sticker: Sticker, t: Transform): Sticker {
  const c = applyTransform(sticker, t);
  return {
    ...sticker,
    x: c.x,
    y: c.y,
    width: sticker.width * t.scale,
    height: sticker.height * t.scale,
    rotation: sticker.rotation + t.rotation,
  };
}

export function transformSelection(content: PageContent, selection: Selection, t: Transform): PageContent {
  const ids = selectionIds(selection);
  return {
    strokes: content.strokes.map((s) => (ids.has(s.id) ? transformStroke(s, t) : s)),
    texts: content.texts.map((s) => (ids.has(s.id) ? transformText(s, t) : s)),
    stickers: content.stickers.map((s) => (ids.has(s.id) ? transformSticker(s, t) : s)),
  };
}

export function deleteSelection(content: PageContent, selection: Selection): PageContent {
  const ids = selectionIds(selection);
  const keep = <T extends { id: ID }>(items: T[]): T[] => items.filter((i) => !ids.has(i.id));
  return { strokes: keep(content.strokes), texts: keep(content.texts), stickers: keep(content.stickers) };
}

/** Copies the selection, slightly offset, and returns the copies as the new selection. */
export function duplicateSelection(content: PageContent, selection: Selection): { content: PageContent; selection: Selection } {
  const ids = selectionIds(selection);
  const t: Transform = { origin: { x: 0, y: 0 }, dx: 18, dy: 18, scale: 1, rotation: 0 };
  const strokes = content.strokes.filter((s) => ids.has(s.id)).map((s) => ({ ...transformStroke(s, t), id: newId() }));
  const texts = content.texts.filter((s) => ids.has(s.id)).map((s) => ({ ...transformText(s, t), id: newId() }));
  const stickers = content.stickers.filter((s) => ids.has(s.id)).map((s) => ({ ...transformSticker(s, t), id: newId() }));
  return {
    content: {
      strokes: [...content.strokes, ...strokes],
      texts: [...content.texts, ...texts],
      stickers: [...content.stickers, ...stickers],
    },
    selection: {
      strokeIds: strokes.map((s) => s.id),
      textIds: texts.map((s) => s.id),
      stickerIds: stickers.map((s) => s.id),
    },
  };
}

export function recolorSelection(content: PageContent, selection: Selection, color: string): PageContent {
  const ids = selectionIds(selection);
  return {
    ...content,
    strokes: content.strokes.map((s) => (ids.has(s.id) ? { ...s, color } : s)),
    texts: content.texts.map((t) => (ids.has(t.id) ? { ...t, color } : t)),
  };
}

/** Bounds of ink only, used to size rewritten text. */
export function inkBox(strokes: readonly Stroke[]): Box {
  return strokes.reduce((b, s) => unionBox(b, centerlineBox(s)), emptyBox());
}
