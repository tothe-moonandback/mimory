import { newId } from '../lib/id';
import type { Box, InkPoint, Stroke, Vec } from '../types';
import { boxesOverlap, centerlineBox, dist, inflate, lerp, pathLength, segmentDistance } from './strokeGeometry';

/** Closest distance between segments `ab` and `cd`; 0 when they cross. */
function segmentsDistance(a: Vec, b: Vec, c: Vec, d: Vec): number {
  const side = (p: Vec, q: Vec, r: Vec): number => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  if (side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0) return 0;
  return Math.min(segmentDistance(a, c, d), segmentDistance(b, c, d), segmentDistance(c, a, b), segmentDistance(d, a, b));
}

const sweepBox = (from: Vec, to: Vec, by: number): Box =>
  inflate(
    {
      minX: Math.min(from.x, to.x),
      minY: Math.min(from.y, to.y),
      maxX: Math.max(from.x, to.x),
      maxY: Math.max(from.y, to.y),
    },
    by,
  );

/** The stroke's centreline as an open path; closed shapes repeat their first point. */
const openPath = (s: Stroke): InkPoint[] => (s.shape?.closed ? [...s.points, s.points[0]!] : s.points);

/** Does the eraser, moving from `from` to `to`, touch the stroke's ink? */
export function eraserHits(stroke: Stroke, from: Vec, to: Vec, radius: number): boolean {
  const reach = radius + stroke.size / 2;
  if (!boxesOverlap(centerlineBox(stroke), sweepBox(from, to, reach))) return false;
  const pts = openPath(stroke);
  if (pts.length === 1) return segmentDistance(pts[0]!, from, to) <= reach;
  for (let i = 1; i < pts.length; i++) {
    if (segmentsDistance(pts[i - 1]!, pts[i]!, from, to) <= reach) return true;
  }
  return false;
}

/** Stroke eraser: drops every stroke the eraser touched. Same array back when nothing was hit. */
export function eraseStrokes(strokes: Stroke[], from: Vec, to: Vec, radius: number): Stroke[] {
  const kept = strokes.filter((s) => !eraserHits(s, from, to, radius));
  return kept.length === strokes.length ? strokes : kept;
}

/** The part of segment `ab` inside the circle, as parameters in [0, 1]. */
function insideInterval(a: Vec, b: Vec, center: Vec, r: number): [number, number] | null {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const fx = a.x - center.x;
  const fy = a.y - center.y;
  const qa = dx * dx + dy * dy;
  const qc = fx * fx + fy * fy - r * r;
  if (qa < 1e-12) return qc <= 0 ? [0, 1] : null;
  const qb = 2 * (fx * dx + fy * dy);
  const disc = qb * qb - 4 * qa * qc;
  if (disc <= 0) return null;
  const root = Math.sqrt(disc);
  const t0 = Math.max(0, (-qb - root) / (2 * qa));
  const t1 = Math.min(1, (-qb + root) / (2 * qa));
  return t0 < t1 ? [t0, t1] : null;
}

const pointAt = (a: InkPoint, b: InkPoint, t: number): InkPoint => ({
  x: lerp(a.x, b.x, t),
  y: lerp(a.y, b.y, t),
  p: lerp(a.p, b.p, t),
});

/**
 * Cuts a circle out of one stroke and returns what is left as separate vector strokes.
 * Cuts fall exactly on the eraser's edge, and pieces keep their pen, colour and pressure,
 * so they can still be lassoed, recoloured and beautified. Null means the stroke was missed.
 */
export function cutStroke(stroke: Stroke, center: Vec, radius: number): Stroke[] | null {
  const reach = radius + stroke.size / 2;
  if (!boxesOverlap(centerlineBox(stroke), sweepBox(center, center, reach))) return null;
  const pts = openPath(stroke);
  if (pts.length === 1) return dist(pts[0]!, center) <= reach ? [] : null;

  interface Piece {
    points: InkPoint[];
    cutStart: boolean;
    cutEnd: boolean;
  }
  const pieces: Piece[] = [];
  let current: Piece = { points: [pts[0]!], cutStart: false, cutEnd: false };
  let touched = false;
  const close = (): void => {
    if (current.points.length > 1) pieces.push(current);
  };
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]!;
    const b = pts[i]!;
    const inside = insideInterval(a, b, center, reach);
    if (!inside) {
      current.points.push(b);
      continue;
    }
    touched = true;
    const [t0, t1] = inside;
    if (t0 > 0) {
      current.points.push(pointAt(a, b, t0));
      current.cutEnd = true;
    } else if (current.points.length > 1) {
      current.cutEnd = true;
    }
    close();
    current = { points: [t1 < 1 ? pointAt(a, b, t1) : b], cutStart: true, cutEnd: false };
    if (t1 < 1) current.points.push(b);
  }
  if (!touched) return null;
  // A piece that ends inside the circle is a single leftover point, which `close` drops.
  close();

  // The seam of a closed shape is not a real end: rejoin the pieces on either side of it.
  if (stroke.shape?.closed && pieces.length > 1) {
    const head = pieces[0]!;
    const tail = pieces[pieces.length - 1]!;
    if (!head.cutStart && !tail.cutEnd) {
      pieces.pop();
      pieces[0] = { points: [...tail.points, ...head.points.slice(1)], cutStart: true, cutEnd: true };
    }
  }

  return pieces
    .filter((piece) => pathLength(piece.points) > 0.6)
    .map((piece) => {
      const next: Stroke = { ...stroke, id: newId(), points: piece.points };
      if (stroke.shape) next.shape = { type: 'line', smooth: stroke.shape.smooth, closed: false };
      if (piece.cutStart || stroke.cutStart) next.cutStart = true;
      if (piece.cutEnd || stroke.cutEnd) next.cutEnd = true;
      return next;
    });
}

/** Precision eraser: cuts the eraser's swept path out of every stroke it crosses. */
export function precisionErase(strokes: Stroke[], from: Vec, to: Vec, radius: number): Stroke[] {
  const steps = Math.max(1, Math.ceil(dist(from, to) / Math.max(radius * 0.4, 0.75)));
  let changed = false;
  const out: Stroke[] = [];
  for (const stroke of strokes) {
    if (!eraserHits(stroke, from, to, radius)) {
      out.push(stroke);
      continue;
    }
    let parts = [stroke];
    for (let i = 0; i <= steps; i++) {
      const center = { x: lerp(from.x, to.x, i / steps), y: lerp(from.y, to.y, i / steps) };
      parts = parts.flatMap((part) => cutStroke(part, center, radius) ?? [part]);
    }
    if (parts.length === 1 && parts[0] === stroke) {
      out.push(stroke);
    } else {
      changed = true;
      out.push(...parts);
    }
  }
  return changed ? out : strokes;
}
