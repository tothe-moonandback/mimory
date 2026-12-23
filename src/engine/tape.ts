/**
 * Study tape: an opaque strip that hides an answer until it is tapped. A tape is stored as a
 * stroke, so the eraser, lasso, undo and sync treat it like any other mark.
 */
import type { ID, PageContent, Stroke, Vec } from '../types';
import { boxesOverlap, segmentDistance, strokeBox } from './strokeGeometry';
import type { DrawOptions } from './pageRenderer';

function trace(ctx: CanvasRenderingContext2D, tape: Stroke): void {
  ctx.beginPath();
  tape.points.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
  ctx.lineCap = 'butt';
  ctx.lineJoin = 'round';
}

export function paintTape(ctx: CanvasRenderingContext2D, tape: Stroke): void {
  ctx.save();
  trace(ctx, tape);
  // Peeled tape leaves a faint trace, so it can be found and put back.
  if (tape.peeled) ctx.globalAlpha *= 0.2;
  ctx.lineWidth = tape.size;
  ctx.strokeStyle = tape.color;
  ctx.stroke();
  // Washi bands across the strip.
  const band = Math.max(4, tape.size * 0.3);
  ctx.setLineDash([band, band]);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.34)';
  ctx.stroke();
  ctx.restore();
}

/** Tapes lie on top of everything else on the page. */
export function drawTapes(ctx: CanvasRenderingContext2D, content: PageContent, { skip, view }: DrawOptions = {}): void {
  for (const stroke of content.strokes) {
    if (stroke.tool !== 'tape' || skip?.has(stroke.id)) continue;
    if (view && !boxesOverlap(strokeBox(stroke), view)) continue;
    paintTape(ctx, stroke);
  }
}

/**
 * Highlights are blended over the page as a layer of their own, which would tint the tape and
 * give away what is under it. This clears that layer beneath every closed tape: to nothing, or
 * to white where the layer is an opaque sheet.
 */
export function clearUnderTapes(ctx: CanvasRenderingContext2D, content: PageContent, to: 'nothing' | 'white', skip?: ReadonlySet<ID>): void {
  ctx.save();
  if (to === 'nothing') ctx.globalCompositeOperation = 'destination-out';
  ctx.strokeStyle = '#FFFFFF';
  for (const stroke of content.strokes) {
    if (stroke.tool !== 'tape' || stroke.peeled || skip?.has(stroke.id)) continue;
    trace(ctx, stroke);
    ctx.lineWidth = stroke.size;
    ctx.stroke();
  }
  ctx.restore();
}

/** Topmost tape under a point. `slack` is extra reach for fingertips. */
export function tapeAt(content: PageContent, p: Vec, slack = 0): Stroke | undefined {
  return content.strokes.findLast(
    (s) => s.tool === 'tape' && s.points.some((b, i) => i > 0 && segmentDistance(p, s.points[i - 1]!, b) <= s.size / 2 + slack),
  );
}

export const hasTape = (content: PageContent, peeled?: boolean): boolean =>
  content.strokes.some((s) => s.tool === 'tape' && (peeled === undefined || !!s.peeled === peeled));

/** Peels or replaces the given tapes, or every tape on the page. Same content back when nothing changes. */
export function setPeeled(content: PageContent, peeled: boolean, id?: ID): PageContent {
  let changed = false;
  const strokes = content.strokes.map((s) => {
    if (s.tool !== 'tape' || !!s.peeled === peeled || (id && s.id !== id)) return s;
    changed = true;
    return { ...s, peeled };
  });
  return changed ? { ...content, strokes } : content;
}
