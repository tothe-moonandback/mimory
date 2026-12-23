/** Scribble to erase: rubbing the pen back and forth over writing removes it. */
import type { ID, Stroke, Vec } from '../types';
import { eraserHits } from './eraser';
import { boxesOverlap, boxHeight, boxWidth, centerlineBox, convexHull, inflate, median, pathLength, pointInPolygon, pointsBox, polygonArea, resample, segmentDistance } from './strokeGeometry';

/** Fewest back-and-forth passes that count. Letters such as w, m and س rarely reach it. */
const MIN_PASSES = 5;
/** Shortest useful pass and narrowest scribble, in page units (a letter is about 16 tall). */
const MIN_PASS = 7;
const MIN_WIDTH = 6;
/** How far beyond the scribble's edge still counts as covered. */
const MARGIN = 3;

interface Rubbing {
  /** Where in the path each pass starts; the last entry ends the final pass. */
  turns: number[];
  hull: Vec[];
  /** Gap between neighbouring passes, as a share of their length. */
  spacing: number;
}

/** Reads a path as passes back and forth along one direction, or null if it is anything else. */
function readRubbing(path: readonly Vec[]): Rubbing | null {
  const length = pathLength(path);
  if (length < MIN_PASSES * MIN_PASS) return null;

  // The main direction. Angles are doubled so that there and back count as the same way.
  let c = 0;
  let s = 0;
  for (let i = 1; i < path.length; i++) {
    const dx = path[i]!.x - path[i - 1]!.x;
    const dy = path[i]!.y - path[i - 1]!.y;
    const d = Math.hypot(dx, dy);
    if (d === 0) continue;
    c += (dx * dx - dy * dy) / d;
    s += (2 * dx * dy) / d;
  }
  const angle = Math.atan2(s, c) / 2;
  const ux = Math.cos(angle);
  const uy = Math.sin(angle);
  const along = path.map((p) => p.x * ux + p.y * uy);

  // Turning points, ignoring wobbles smaller than the shortest pass.
  const turns = [0];
  let extreme = 0;
  let heading = 0;
  for (let i = 1; i < along.length; i++) {
    const step = along[i]! - along[extreme]!;
    if (heading === 0 ? Math.abs(step) >= MIN_PASS : step * heading > 0) {
      if (heading === 0) heading = Math.sign(step);
      extreme = i;
    } else if (heading !== 0 && Math.abs(step) >= MIN_PASS) {
      turns.push(extreme);
      extreme = i;
      heading = -heading;
    }
  }
  turns.push(extreme);

  const passes = turns.slice(1).map((t, i) => Math.abs(along[t]! - along[turns[i]!]!));
  const typical = median(passes);
  if (passes.filter((p) => p > typical * 0.4).length < MIN_PASSES) return null;
  // Straight passes cover the whole path; loops and round letters do not.
  if (passes.reduce((a, b) => a + b, 0) / length < 0.72) return null;

  const across = path.map((p) => p.y * ux - p.x * uy);
  if (Math.max(...across) - Math.min(...across) < MIN_WIDTH) return null;
  const hull = convexHull(path);
  return { turns, hull, spacing: polygonArea(hull) / length / typical };
}

const covers = (hull: readonly Vec[], p: Vec): boolean =>
  pointInPolygon(p, hull) || hull.some((a, i) => segmentDistance(p, a, hull[(i + 1) % hull.length]!) <= MARGIN);

/** Earlier shading must not vanish when more is drawn over it. */
function isShading(stroke: Stroke): boolean {
  const rubbing = readRubbing(stroke.points);
  return rubbing !== null && rubbing.spacing < 0.25;
}

/**
 * The strokes a scribble crosses out; empty when the path is ordinary writing or drawing.
 * Highlighter is never included, so the marking stays when the words under it go.
 */
export function scribbledOver(path: readonly Vec[], strokes: readonly Stroke[]): Set<ID> {
  const nothing = new Set<ID>();
  const rubbing = readRubbing(path);
  if (!rubbing || rubbing.spacing > 0.6) return nothing;
  const { turns, hull } = rubbing;
  const area = inflate(pointsBox(path), MARGIN);

  // Does the pen itself, on this pass, touch the stroke?
  const touches = (stroke: Stroke, pass: number): boolean => {
    for (let i = turns[pass - 1]! + 1; i <= turns[pass]!; i++) if (eraserHits(stroke, path[i - 1]!, path[i]!, 1.5)) return true;
    return false;
  };
  let crossings = 0;
  const hit: Stroke[] = [];
  for (const stroke of strokes) {
    if (stroke.tool === 'highlighter' || stroke.tool === 'tape') continue;
    const box = centerlineBox(stroke);
    if (!boxesOverlap(box, area)) continue;
    const probes = resample(stroke.points, 24);
    if (probes.filter((p) => covers(hull, p)).length < probes.length * 0.6) continue;
    let passes = 0;
    for (let pass = 1; pass < turns.length; pass++) if (touches(stroke, pass)) passes++;
    // The dot of an i or a ب may sit between two passes.
    if (passes === 0 && Math.max(boxWidth(box), boxHeight(box)) > 8) continue;
    crossings += passes;
    hit.push(stroke);
  }
  if (crossings < 3 || hit.every(isShading)) return nothing;
  return new Set(hit.map((s) => s.id));
}
