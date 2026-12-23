/** Recognises a rough freehand path and replaces it with exact geometry. */
import type { InkPoint, ShapeInfo, ShapeType, Stroke, Vec } from '../types';
import {
  boxHeight,
  boxWidth,
  convexHull,
  dist,
  median,
  pathLength,
  pointsBox,
  polygonArea,
  rdp,
  rectCorners,
  resample,
  segmentDistance,
} from './strokeGeometry';

export interface LineShape {
  type: 'line' | 'arrow';
  from: Vec;
  to: Vec;
}
export interface EllipseShape {
  type: 'circle' | 'ellipse';
  center: Vec;
  rx: number;
  ry: number;
  rotation: number;
}
export interface PolygonShape {
  type: 'rectangle' | 'triangle';
  corners: Vec[];
}
export type Shape = LineShape | EllipseShape | PolygonShape;

const DEG = Math.PI / 180;

/** Snaps a line to horizontal, vertical or 45 degrees when it is already close. */
export function snapLineEnd(from: Vec, to: Vec, toleranceDeg = 5): Vec {
  const len = dist(from, to);
  const angle = Math.atan2(to.y - from.y, to.x - from.x);
  const nearest = Math.round(angle / (45 * DEG)) * (45 * DEG);
  const diagonal = Math.round(nearest / (90 * DEG)) * (90 * DEG) !== nearest;
  if (Math.abs(angle - nearest) > (diagonal ? toleranceDeg * 0.5 : toleranceDeg) * DEG) return to;
  return { x: from.x + Math.cos(nearest) * len, y: from.y + Math.sin(nearest) * len };
}

interface MinRect {
  center: Vec;
  width: number;
  height: number;
  rotation: number;
  area: number;
}

/** Smallest rotated rectangle around a hull. One side always lies along a hull edge. */
function minAreaRect(hull: readonly Vec[]): MinRect {
  let best: MinRect | null = null;
  for (let i = 0; i < hull.length; i++) {
    const a = hull[i]!;
    const b = hull[(i + 1) % hull.length]!;
    const angle = Math.atan2(b.y - a.y, b.x - a.x);
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    let minU = Infinity;
    let maxU = -Infinity;
    let minV = Infinity;
    let maxV = -Infinity;
    for (const p of hull) {
      const u = p.x * c + p.y * s;
      const v = -p.x * s + p.y * c;
      minU = Math.min(minU, u);
      maxU = Math.max(maxU, u);
      minV = Math.min(minV, v);
      maxV = Math.max(maxV, v);
    }
    const area = (maxU - minU) * (maxV - minV);
    if (!best || area < best.area) {
      const u = (minU + maxU) / 2;
      const v = (minV + maxV) / 2;
      best = {
        center: { x: u * c - v * s, y: u * s + v * c },
        width: maxU - minU,
        height: maxV - minV,
        rotation: angle,
        area,
      };
    }
  }
  return best!;
}

/** Largest triangle whose corners are hull vertices. */
function maxTriangle(hull: readonly Vec[]): { corners: Vec[]; area: number } {
  let best = { corners: hull.slice(0, 3), area: 0 };
  for (let i = 0; i < hull.length - 2; i++) {
    for (let j = i + 1; j < hull.length - 1; j++) {
      for (let k = j + 1; k < hull.length; k++) {
        const corners = [hull[i]!, hull[j]!, hull[k]!];
        const area = polygonArea(corners);
        if (area > best.area) best = { corners, area };
      }
    }
  }
  return best;
}

/** Sharp corners of a closed loop: RDP vertices where the direction really turns. */
function cornerCount(loop: readonly Vec[], diagonal: number): number {
  // Start RDP at the point farthest from the centre, which is a corner if there are any.
  const c = {
    x: loop.reduce((s, p) => s + p.x, 0) / loop.length,
    y: loop.reduce((s, p) => s + p.y, 0) / loop.length,
  };
  let start = 0;
  loop.forEach((p, i) => {
    if (dist(p, c) > dist(loop[start]!, c)) start = i;
  });
  const turned = [...loop.slice(start), ...loop.slice(0, start + 1)];
  const vertices = rdp(turned, diagonal * 0.05).slice(0, -1);
  const merged = vertices.filter((v, i) => i === 0 || dist(v, vertices[i - 1]!) > diagonal * 0.1);
  const n = merged.length;
  let corners = 0;
  for (let i = 0; i < n; i++) {
    const a = merged[(i + n - 1) % n]!;
    const b = merged[i]!;
    const d = merged[(i + 1) % n]!;
    let turn = Math.abs(Math.atan2(d.y - b.y, d.x - b.x) - Math.atan2(b.y - a.y, b.x - a.x));
    if (turn > Math.PI) turn = 2 * Math.PI - turn;
    if (turn > 48 * DEG) corners++;
  }
  return corners;
}

/** Brings a rotation into (-45, 45] degrees and squares it up when it is nearly level. */
function tidyRotation(rect: MinRect, toleranceDeg: number): { w: number; h: number; rotation: number } {
  let { width: w, height: h, rotation } = rect;
  while (rotation > 45 * DEG) {
    rotation -= 90 * DEG;
    [w, h] = [h, w];
  }
  while (rotation <= -45 * DEG) {
    rotation += 90 * DEG;
    [w, h] = [h, w];
  }
  return { w, h, rotation: Math.abs(rotation) < toleranceDeg * DEG ? 0 : rotation };
}

function classifyClosed(points: readonly Vec[]): Shape | null {
  const loop = resample([...points, points[0]!], 97).slice(0, -1);
  const box = pointsBox(loop);
  const diagonal = Math.hypot(boxWidth(box), boxHeight(box));
  const hull = convexHull(loop);
  if (hull.length < 3) return null;
  const hullArea = polygonArea(hull);
  // Stars, spirals and scribbles fill little of their hull, or run around it repeatedly.
  if (hullArea < 60 || polygonArea(loop) / hullArea < 0.78) return null;
  const hullPerimeter = pathLength([...hull, hull[0]!]);
  if (pathLength(points) > hullPerimeter * 1.45) return null;

  const rect = minAreaRect(hull);
  if (Math.min(rect.width, rect.height) < 6) return null;
  const rectFill = hullArea / rect.area; // rectangle 1, ellipse 0.785, triangle 0.5
  const triangle = maxTriangle(hull);
  const triangleFill = triangle.area / hullArea; // triangle 1, rectangle 0.5, ellipse 0.41
  const corners = cornerCount(loop, diagonal);

  if (triangleFill > 0.76 && corners <= 4) return { type: 'triangle', corners: levelBase(triangle.corners) };

  const boxy = rectFill > 0.9 || (rectFill > 0.835 && corners === 4);
  if (boxy) {
    const { w, h, rotation } = tidyRotation(rect, 12);
    const square = Math.min(w, h) / Math.max(w, h) > 0.92;
    const side = (w + h) / 2;
    return {
      type: 'rectangle',
      corners: rectCorners(rect.center.x, rect.center.y, square ? side : w, square ? side : h, rotation),
    };
  }

  // Confirm an ellipse by how closely the ink follows one, not by elimination.
  const { w, h, rotation } = tidyRotation(rect, 14);
  const rx = w / 2;
  const ry = h / 2;
  const cos = Math.cos(-rotation);
  const sin = Math.sin(-rotation);
  const errors = loop.map((p) => {
    const dx = p.x - rect.center.x;
    const dy = p.y - rect.center.y;
    return Math.abs(Math.hypot((dx * cos - dy * sin) / rx, (dx * sin + dy * cos) / ry) - 1);
  });
  if (median(errors) > 0.13 || rectFill < 0.66) return null;
  if (Math.min(rx, ry) / Math.max(rx, ry) > 0.82) {
    const r = (rx + ry) / 2;
    return { type: 'circle', center: rect.center, rx: r, ry: r, rotation: 0 };
  }
  return { type: 'ellipse', center: rect.center, rx, ry, rotation };
}

/** Levels whichever triangle side is already nearly horizontal or vertical. */
function levelBase(corners: Vec[]): Vec[] {
  const out = corners.map((c) => ({ ...c }));
  for (let i = 0; i < 3; i++) {
    const a = out[i]!;
    const b = out[(i + 1) % 3]!;
    const angle = Math.abs(Math.atan2(b.y - a.y, b.x - a.x)) / DEG;
    if (angle < 9 || angle > 171) {
      a.y = b.y = (a.y + b.y) / 2;
    } else if (Math.abs(angle - 90) < 6) {
      a.x = b.x = (a.x + b.x) / 2;
    }
  }
  return out;
}

/** One-stroke arrow: a straight shaft, then a head that doubles back on both sides of it. */
function classifyArrow(points: readonly Vec[], length: number): LineShape | null {
  const path = resample(points, 96);
  const from = path[0]!;
  const vertices = rdp(path, length * 0.025);
  if (vertices.length < 4) return null;
  // The tip is the first vertex where the path turns sharply back on itself.
  let tipVertex = -1;
  for (let i = 1; i < vertices.length - 1; i++) {
    const a = vertices[i - 1]!;
    const b = vertices[i]!;
    const c = vertices[i + 1]!;
    const dot = (b.x - a.x) * (c.x - b.x) + (b.y - a.y) * (c.y - b.y);
    if (dot / (dist(a, b) * dist(b, c) || 1) < -0.17) {
      tipVertex = i;
      break;
    }
  }
  if (tipVertex < 1) return null;
  const tip = vertices[tipVertex]!;
  const shaft = dist(from, tip);
  if (shaft < 24) return null;
  const tipIndex = path.indexOf(tip);
  if (path.slice(0, tipIndex + 1).some((p) => segmentDistance(p, from, tip) > shaft * 0.1)) return null;

  const ux = (tip.x - from.x) / shaft;
  const uy = (tip.y - from.y) / shaft;
  let left = 0;
  let right = 0;
  for (const p of path.slice(tipIndex)) {
    const back = (tip.x - p.x) * ux + (tip.y - p.y) * uy;
    const side = (p.x - tip.x) * -uy + (p.y - tip.y) * ux;
    if (back > shaft * 0.6 || back < -shaft * 0.15 || Math.abs(side) > shaft * 0.6) return null;
    left = Math.max(left, side);
    right = Math.max(right, -side);
  }
  const barb = shaft * 0.05;
  return left > barb && right > barb ? { type: 'arrow', from, to: snapLineEnd(from, tip) } : null;
}

/** Identifies a freehand path, or returns null when it is ordinary writing or a sketch. */
export function recognizeShape(points: readonly InkPoint[] | readonly Vec[]): Shape | null {
  const length = pathLength(points);
  if (points.length < 2 || length < 20) return null;
  const first = points[0]!;
  const last = points[points.length - 1]!;
  const gap = dist(first, last);
  const box = pointsBox(points);
  const diagonal = Math.hypot(boxWidth(box), boxHeight(box));

  const deviation = Math.max(...resample(points, 64).map((p) => segmentDistance(p, first, last)));
  if (gap / length > 0.86 && deviation < gap * 0.09) {
    return { type: 'line', from: { ...first }, to: snapLineEnd(first, last) };
  }
  const arrow = classifyArrow(points, length);
  if (arrow) return arrow;
  // Closed when the ends nearly meet, relative to both the ink used and the size drawn.
  if (gap / length < 0.14 || gap < diagonal * 0.22) return classifyClosed(points);
  return null;
}

/** Highlighter pause: always a straight bar, level unless clearly drawn at an angle. */
export function straightHighlight(points: readonly Vec[]): LineShape | null {
  if (points.length < 2) return null;
  const box = pointsBox(points);
  const first = points[0]!;
  const last = points[points.length - 1]!;
  if (dist(first, last) < 8) return null;
  const angle = Math.abs(Math.atan2(last.y - first.y, last.x - first.x)) / DEG;
  if (angle < 15 || angle > 165) {
    const y = median(resample(points, 40).map((p) => p.y));
    const forward = last.x >= first.x;
    return {
      type: 'line',
      from: { x: forward ? box.minX : box.maxX, y },
      to: { x: forward ? box.maxX : box.minX, y },
    };
  }
  return { type: 'line', from: { ...first }, to: snapLineEnd(first, last, 8) };
}

/** Exact outline of a shape, and how that outline should be drawn. */
export function shapeGeometry(shape: Shape, strokeSize: number): { points: InkPoint[]; info: ShapeInfo } {
  const ink = (pts: Vec[]): InkPoint[] => pts.map((p) => ({ x: p.x, y: p.y, p: 0.5 }));
  const info = (type: ShapeType, smooth: boolean, closed: boolean): ShapeInfo => ({ type, smooth, closed });
  switch (shape.type) {
    case 'line':
      return { points: ink([shape.from, shape.to]), info: info('line', false, false) };
    case 'arrow': {
      const { from, to } = shape;
      const len = dist(from, to);
      const head = Math.min(Math.max(strokeSize * 4.5, 12), len * 0.4);
      const angle = Math.atan2(to.y - from.y, to.x - from.x);
      const barb = (offset: number): Vec => ({
        x: to.x - Math.cos(angle + offset) * head,
        y: to.y - Math.sin(angle + offset) * head,
      });
      return { points: ink([from, to, barb(27 * DEG), to, barb(-27 * DEG)]), info: info('arrow', false, false) };
    }
    case 'circle':
    case 'ellipse': {
      const count = 96;
      const c = Math.cos(shape.rotation);
      const s = Math.sin(shape.rotation);
      // The outline is drawn through edge midpoints, which sit slightly inside these points.
      const grow = 2 / (1 + Math.cos((2 * Math.PI) / count));
      const pts = Array.from({ length: count }, (_, i) => {
        const a = (i / count) * Math.PI * 2;
        const x = Math.cos(a) * shape.rx * grow;
        const y = Math.sin(a) * shape.ry * grow;
        return { x: shape.center.x + x * c - y * s, y: shape.center.y + x * s + y * c };
      });
      return { points: ink(pts), info: info(shape.type, true, true) };
    }
    case 'rectangle':
    case 'triangle':
      return { points: ink(shape.corners), info: info(shape.type, false, true) };
  }
}

export function shapeStroke(shape: Shape, base: Omit<Stroke, 'points' | 'shape'>): Stroke {
  const { points, info } = shapeGeometry(shape, base.size);
  return { ...base, points, shape: info };
}
