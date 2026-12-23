import { getStroke, type StrokeOptions } from 'perfect-freehand';
import type { Box, InkPoint, Stroke, Vec } from '../types';

/* ------------------------------------------------------------------ */
/* Scalars and points                                                  */
/* ------------------------------------------------------------------ */

export const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const dist = (a: Vec, b: Vec): number => Math.hypot(a.x - b.x, a.y - b.y);

export function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

export function quantile(values: readonly number[], q: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const pos = clamp(q, 0, 1) * (sorted.length - 1);
  const lo = Math.floor(pos);
  return lerp(sorted[lo]!, sorted[Math.min(lo + 1, sorted.length - 1)]!, pos - lo);
}

export function pathLength(points: readonly Vec[]): number {
  let total = 0;
  for (let i = 1; i < points.length; i++) total += dist(points[i - 1]!, points[i]!);
  return total;
}

/** Distance from `p` to segment `ab`. */
export function segmentDistance(p: Vec, a: Vec, b: Vec): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / len2, 0, 1);
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/* ------------------------------------------------------------------ */
/* Boxes                                                               */
/* ------------------------------------------------------------------ */

export const emptyBox = (): Box => ({ minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity });
export const isEmptyBox = (b: Box): boolean => b.minX > b.maxX;
export const boxWidth = (b: Box): number => b.maxX - b.minX;
export const boxHeight = (b: Box): number => b.maxY - b.minY;
export const boxCenter = (b: Box): Vec => ({ x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 });
export const inflate = (b: Box, by: number): Box => ({
  minX: b.minX - by,
  minY: b.minY - by,
  maxX: b.maxX + by,
  maxY: b.maxY + by,
});
export const boxesOverlap = (a: Box, b: Box): boolean =>
  a.minX <= b.maxX && a.maxX >= b.minX && a.minY <= b.maxY && a.maxY >= b.minY;

export function unionBox(a: Box, b: Box): Box {
  return {
    minX: Math.min(a.minX, b.minX),
    minY: Math.min(a.minY, b.minY),
    maxX: Math.max(a.maxX, b.maxX),
    maxY: Math.max(a.maxY, b.maxY),
  };
}

export function pointsBox(points: readonly Vec[]): Box {
  const b = emptyBox();
  for (const p of points) {
    if (p.x < b.minX) b.minX = p.x;
    if (p.x > b.maxX) b.maxX = p.x;
    if (p.y < b.minY) b.minY = p.y;
    if (p.y > b.maxY) b.maxY = p.y;
  }
  return b;
}

const centerlineBoxes = new WeakMap<Stroke, Box>();

/** Bounds of a stroke's centreline. Cached: strokes are immutable. */
export function centerlineBox(stroke: Stroke): Box {
  let box = centerlineBoxes.get(stroke);
  if (!box) {
    box = pointsBox(stroke.points);
    centerlineBoxes.set(stroke, box);
  }
  return box;
}

/** Bounds of a stroke including its painted width. */
export const strokeBox = (stroke: Stroke): Box => inflate(centerlineBox(stroke), stroke.size / 2 + 1);

/* ------------------------------------------------------------------ */
/* Ramer-Douglas-Peucker                                               */
/* ------------------------------------------------------------------ */

/**
 * Indices of the points kept by Ramer-Douglas-Peucker for tolerance `epsilon`.
 * Iterative, so very long strokes cannot overflow the call stack. Distances are
 * measured to the chord *segment*, which keeps closed loops from collapsing.
 */
export function rdpIndices(points: readonly Vec[], epsilon: number): number[] {
  const n = points.length;
  if (n <= 2) return points.map((_, i) => i);
  const keep = new Uint8Array(n);
  keep[0] = 1;
  keep[n - 1] = 1;
  const stack: [number, number][] = [[0, n - 1]];
  while (stack.length > 0) {
    const [first, last] = stack.pop()!;
    let worst = epsilon;
    let index = -1;
    for (let i = first + 1; i < last; i++) {
      const d = segmentDistance(points[i]!, points[first]!, points[last]!);
      if (d > worst) {
        worst = d;
        index = i;
      }
    }
    if (index !== -1) {
      keep[index] = 1;
      stack.push([first, index], [index, last]);
    }
  }
  const out: number[] = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(i);
  return out;
}

export function rdp<T extends Vec>(points: readonly T[], epsilon: number): T[] {
  return rdpIndices(points, epsilon).map((i) => points[i]!);
}

/* ------------------------------------------------------------------ */
/* Centripetal Catmull-Rom                                             */
/* ------------------------------------------------------------------ */

/**
 * Point at `u` in [0, 1] on the centripetal (alpha = 0.5) Catmull-Rom segment p1 to p2,
 * evaluated with the Barry-Goldman pyramid. Centripetal knots never form cusps or
 * self-intersections inside a segment, which matters for tight handwriting loops.
 */
export function catmullRomPoint(p0: Vec, p1: Vec, p2: Vec, p3: Vec, u: number): Vec {
  const knot = (a: Vec, b: Vec): number => Math.max(Math.sqrt(dist(a, b)), 1e-4);
  const t0 = 0;
  const t1 = t0 + knot(p0, p1);
  const t2 = t1 + knot(p1, p2);
  const t3 = t2 + knot(p2, p3);
  const t = lerp(t1, t2, u);
  const mix = (a: Vec, b: Vec, ta: number, tb: number): Vec => {
    const w = (t - ta) / (tb - ta);
    return { x: a.x + (b.x - a.x) * w, y: a.y + (b.y - a.y) * w };
  };
  const a1 = mix(p0, p1, t0, t1);
  const a2 = mix(p1, p2, t1, t2);
  const a3 = mix(p2, p3, t2, t3);
  const b1 = mix(a1, a2, t0, t2);
  const b2 = mix(a2, a3, t1, t3);
  return mix(b1, b2, t1, t2);
}

/** Mirror `b` through `a`: a phantom control point before the first or after the last knot. */
export const reflect = (a: Vec, b: Vec): Vec => ({ x: 2 * a.x - b.x, y: 2 * a.y - b.y });

/* ------------------------------------------------------------------ */
/* Resampling, regression, hulls                                       */
/* ------------------------------------------------------------------ */

/** `count` points spaced evenly along the path. */
export function resample(points: readonly Vec[], count: number): Vec[] {
  if (points.length === 0) return [];
  const total = pathLength(points);
  if (total === 0 || count < 2) return [{ x: points[0]!.x, y: points[0]!.y }];
  const step = total / (count - 1);
  const out: Vec[] = [{ x: points[0]!.x, y: points[0]!.y }];
  let travelled = 0;
  for (let i = 1; i < points.length && out.length < count - 1; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    const seg = dist(a, b);
    while (seg > 0 && out.length < count - 1 && travelled + seg >= step * out.length) {
      const u = (step * out.length - travelled) / seg;
      out.push({ x: lerp(a.x, b.x, u), y: lerp(a.y, b.y, u) });
    }
    travelled += seg;
  }
  const last = points[points.length - 1]!;
  out.push({ x: last.x, y: last.y });
  return out;
}

export interface LineFit {
  slope: number;
  intercept: number;
}

/** Ordinary least squares fit of y = slope * x + intercept. */
export function leastSquares(points: readonly Vec[]): LineFit {
  const n = points.length;
  if (n === 0) return { slope: 0, intercept: 0 };
  let mx = 0;
  let my = 0;
  for (const p of points) {
    mx += p.x;
    my += p.y;
  }
  mx /= n;
  my /= n;
  let sxx = 0;
  let sxy = 0;
  for (const p of points) {
    sxx += (p.x - mx) ** 2;
    sxy += (p.x - mx) * (p.y - my);
  }
  const slope = sxx < 1e-9 ? 0 : sxy / sxx;
  return { slope, intercept: my - slope * mx };
}

const cross = (o: Vec, a: Vec, b: Vec): number => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);

/** Convex hull (Andrew's monotone chain), counter-clockwise without the closing point. */
export function convexHull(points: readonly Vec[]): Vec[] {
  const pts = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  if (pts.length <= 2) return pts;
  const half = (source: Vec[]): Vec[] => {
    const chain: Vec[] = [];
    for (const p of source) {
      while (chain.length >= 2 && cross(chain[chain.length - 2]!, chain[chain.length - 1]!, p) <= 0) chain.pop();
      chain.push(p);
    }
    chain.pop();
    return chain;
  };
  return [...half(pts), ...half([...pts].reverse())];
}

/** Unsigned area of a closed polygon (shoelace formula). */
export function polygonArea(points: readonly Vec[]): number {
  let twice = 0;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    twice += points[j]!.x * points[i]!.y - points[i]!.x * points[j]!.y;
  }
  return Math.abs(twice) / 2;
}

/** Ray-casting test: does a horizontal ray from `p` cross the polygon an odd number of times? */
export function pointInPolygon(p: Vec, polygon: readonly Vec[]): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i]!;
    const b = polygon[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

export function rotatePoint(p: Vec, center: Vec, angle: number): Vec {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const dx = p.x - center.x;
  const dy = p.y - center.y;
  return { x: center.x + dx * c - dy * s, y: center.y + dx * s + dy * c };
}

/** Corners of a rotated rectangle, clockwise from its top-left. */
export function rectCorners(cx: number, cy: number, w: number, h: number, rotation: number): Vec[] {
  const center = { x: cx, y: cy };
  return [
    { x: cx - w / 2, y: cy - h / 2 },
    { x: cx + w / 2, y: cy - h / 2 },
    { x: cx + w / 2, y: cy + h / 2 },
    { x: cx - w / 2, y: cy + h / 2 },
  ].map((p) => rotatePoint(p, center, rotation));
}

/* ------------------------------------------------------------------ */
/* Stroke outlines                                                     */
/* ------------------------------------------------------------------ */

/** Angle of a broad nib held in the right hand. */
const NIB_ANGLE = (-40 * Math.PI) / 180;

/**
 * Broad-nib effect: strokes travelling along the nib edge come out thin, strokes
 * across it come out full. Expressed as a pressure change so perfect-freehand
 * still builds one smooth outline.
 */
function applyNib(points: readonly InkPoint[], flatness: number): InkPoint[] {
  if (flatness <= 0 || points.length < 3) return points as InkPoint[];
  const factors = points.map((_, i) => {
    const a = points[Math.max(0, i - 2)]!;
    const b = points[Math.min(points.length - 1, i + 2)]!;
    const across = Math.abs(Math.sin(Math.atan2(b.y - a.y, b.x - a.x) - NIB_ANGLE));
    return 1 + flatness * (across * 1.3 - 0.8);
  });
  return points.map((pt, i) => {
    const near = (factors[Math.max(0, i - 1)]! + factors[i]! * 2 + factors[Math.min(points.length - 1, i + 1)]!) / 4;
    return { x: pt.x, y: pt.y, p: clamp(pt.p * near, 0.05, 1) };
  });
}

/** The perfect-freehand settings that give each pen its character. */
export function penOptions(stroke: Pick<Stroke, 'tool' | 'size' | 'cutStart' | 'cutEnd'>, length: number, last: boolean): StrokeOptions {
  if (stroke.tool === 'fountain') {
    return {
      size: stroke.size * 1.1,
      thinning: 0.65,
      smoothing: 0.55,
      streamline: 0.12,
      // Pressure (real or derived from velocity) is resolved in the Smart Script engine.
      simulatePressure: false,
      easing: (t) => Math.sin((t * Math.PI) / 2),
      // The nib lands round and lifts into a long, fine tail, as it does on paper.
      start: { cap: true, taper: 0 },
      end: { cap: true, taper: stroke.cutEnd ? 0 : Math.min(stroke.size * 6, Math.max(0, length - stroke.size * 2) * 0.3) },
      last,
    };
  }
  return {
    size: stroke.size,
    thinning: 0.05,
    smoothing: 0.5,
    streamline: 0.12,
    simulatePressure: false,
    start: { cap: true, taper: 0 },
    end: { cap: true, taper: 0 },
    last,
  };
}

/** Outline polygon of a pen stroke, as perfect-freehand produces it. */
export function strokeOutline(stroke: Stroke, last = true): number[][] {
  const length = pathLength(stroke.points);
  // Dots matter, above all in Arabic. A tap is one round blot of ink, never a tapered sliver.
  if (length < stroke.size * 0.8) return dotOutline(stroke);
  const pts = stroke.tool === 'fountain' ? applyNib(stroke.points, stroke.flatness ?? 0) : stroke.points;
  return getStroke(
    pts.map((p) => [p.x, p.y, p.p]),
    penOptions(stroke, length, last),
  );
}

function dotOutline(stroke: Stroke): number[][] {
  const { points, size } = stroke;
  if (points.length === 0) return [];
  const press = points.reduce((max, q) => Math.max(max, q.p), 0);
  const r = (size / 2) * (stroke.tool === 'fountain' ? 0.85 + press * 0.7 : 1.1);
  const cx = points.reduce((sum, q) => sum + q.x, 0) / points.length;
  const cy = points.reduce((sum, q) => sum + q.y, 0) / points.length;
  return Array.from({ length: 16 }, (_, i) => {
    const a = (i / 16) * Math.PI * 2;
    return [cx + Math.cos(a) * r, cy + Math.sin(a) * r];
  });
}

/** A painted stroke: either a filled outline or a constant-width line. */
export interface StrokeArt {
  path: Path2D;
  mode: 'fill' | 'stroke';
  width: number;
  cap: CanvasLineCap;
}

function outlinePath(outline: number[][]): Path2D {
  const path = new Path2D();
  const n = outline.length;
  if (n < 3) return path;
  // Quadratic curves through edge midpoints keep the outline smooth at 400% zoom.
  const first = outline[0]!;
  const second = outline[1]!;
  path.moveTo((first[0]! + second[0]!) / 2, (first[1]! + second[1]!) / 2);
  for (let i = 1; i <= n; i++) {
    const a = outline[i % n]!;
    const b = outline[(i + 1) % n]!;
    path.quadraticCurveTo(a[0]!, a[1]!, (a[0]! + b[0]!) / 2, (a[1]! + b[1]!) / 2);
  }
  path.closePath();
  return path;
}

function centerlinePath(points: readonly Vec[], smooth: boolean, closed: boolean): Path2D {
  const path = new Path2D();
  const n = points.length;
  if (n === 0) return path;
  const p0 = points[0]!;
  if (n === 1) {
    path.moveTo(p0.x, p0.y);
    path.lineTo(p0.x + 0.01, p0.y);
    return path;
  }
  if (!smooth) {
    path.moveTo(p0.x, p0.y);
    for (let i = 1; i < n; i++) path.lineTo(points[i]!.x, points[i]!.y);
    if (closed) path.closePath();
    return path;
  }
  if (closed) {
    const lastPt = points[n - 1]!;
    path.moveTo((lastPt.x + p0.x) / 2, (lastPt.y + p0.y) / 2);
    for (let i = 0; i < n; i++) {
      const a = points[i]!;
      const b = points[(i + 1) % n]!;
      path.quadraticCurveTo(a.x, a.y, (a.x + b.x) / 2, (a.y + b.y) / 2);
    }
    path.closePath();
    return path;
  }
  path.moveTo(p0.x, p0.y);
  for (let i = 1; i < n - 1; i++) {
    const a = points[i]!;
    const b = points[i + 1]!;
    path.quadraticCurveTo(a.x, a.y, (a.x + b.x) / 2, (a.y + b.y) / 2);
  }
  path.lineTo(points[n - 1]!.x, points[n - 1]!.y);
  return path;
}

export function buildStrokeArt(stroke: Stroke, last = true): StrokeArt {
  if (stroke.shape) {
    return {
      path: centerlinePath(stroke.points, stroke.shape.smooth, stroke.shape.closed),
      mode: 'stroke',
      width: stroke.size,
      cap: stroke.tool === 'highlighter' && stroke.tip !== 'round' ? 'butt' : 'round',
    };
  }
  if (stroke.tool === 'highlighter') {
    return {
      path: centerlinePath(stroke.points, true, false),
      mode: 'stroke',
      width: stroke.size,
      cap: stroke.tip === 'round' || stroke.points.length < 2 ? 'round' : 'butt',
    };
  }
  return { path: outlinePath(strokeOutline(stroke, last)), mode: 'fill', width: 0, cap: 'round' };
}

const artCache = new WeakMap<Stroke, StrokeArt>();

/** Cached drawing of a committed stroke. */
export function strokeArt(stroke: Stroke): StrokeArt {
  let art = artCache.get(stroke);
  if (!art) {
    art = buildStrokeArt(stroke);
    artCache.set(stroke, art);
  }
  return art;
}

/** Paints `art` in the context's current transform. */
export function paintStroke(ctx: CanvasRenderingContext2D, art: StrokeArt, color: string): void {
  if (art.mode === 'fill') {
    ctx.fillStyle = color;
    ctx.fill(art.path);
    return;
  }
  ctx.strokeStyle = color;
  ctx.lineWidth = art.width;
  ctx.lineCap = art.cap;
  ctx.lineJoin = 'round';
  ctx.stroke(art.path);
}

/** Highlighter ink is a pale opaque tint; the layer it sits on is multiplied over the page. */
export function highlighterInk(color: string): string {
  const m = /^#([0-9a-f]{6})$/i.exec(color);
  if (!m) return color;
  const n = parseInt(m[1]!, 16);
  const pale = [n >> 16, (n >> 8) & 255, n & 255].map((c) => Math.round(lerp(c, 255, 0.35)));
  return `rgb(${pale.join(', ')})`;
}

/* ------------------------------------------------------------------ */
/* Selection                                                           */
/* ------------------------------------------------------------------ */

/** Evenly spaced probes along a stroke, so a two-point line can still be lassoed. */
export function strokeProbes(stroke: Stroke): Vec[] {
  const pts = stroke.points;
  if (pts.length === 0) return [];
  const loop = stroke.shape?.closed ? [...pts, pts[0]!] : pts;
  return resample(loop, clamp(Math.ceil(pathLength(loop) / 6), 2, 160));
}

/** A stroke is lassoed when at least half of it lies inside the polygon. */
export function strokeInPolygon(stroke: Stroke, polygon: readonly Vec[], polygonBox: Box): boolean {
  if (!boxesOverlap(centerlineBox(stroke), polygonBox)) return false;
  const probes = strokeProbes(stroke);
  let inside = 0;
  for (const p of probes) if (pointInPolygon(p, polygon)) inside++;
  return inside * 2 >= probes.length;
}
