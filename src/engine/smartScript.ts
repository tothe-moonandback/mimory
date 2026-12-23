/**
 * Smart Script: real-time handwriting beautification.
 *
 *  1. OneEuroFilter      removes hand tremor from raw samples as they arrive
 *  2. smoothStroke       RDP simplification, then a centripetal Catmull-Rom spline
 *  3. normalizePressure  evens out pressure spikes and velocity outliers
 *  4. beautifyStrokes    levels, aligns, spaces and evens out whole handwritten lines
 */
import type { Box, InkPoint, RawSample, Stroke, Vec } from '../types';
import type { PaperRules } from './paperRenderer';
import {
  boxCenter,
  boxHeight,
  boxWidth,
  catmullRomPoint,
  centerlineBox,
  clamp,
  dist,
  emptyBox,
  inflate,
  leastSquares,
  lerp,
  median,
  pathLength,
  pointsBox,
  quantile,
  rdpIndices,
  reflect,
  rotatePoint,
  unionBox,
} from './strokeGeometry';

/* ================================================================== */
/* 1. Jitter removal                                                   */
/* ================================================================== */

/** Smoothing factor of a first-order low-pass filter with this cutoff. */
function alphaFor(cutoffHz: number, dtSeconds: number): number {
  const tau = 1 / (2 * Math.PI * cutoffHz);
  return 1 / (1 + tau / dtSeconds);
}

/**
 * One-Euro filter (Casiez et al., 2012). It filters hard while the pen is slow,
 * where tremor shows, and opens up as the pen speeds up, where lag would show.
 */
export class OneEuroFilter {
  private x = 0;
  private y = 0;
  private dx = 0;
  private dy = 0;
  private t = 0;
  private started = false;
  private readonly minCutoff: number;
  private readonly beta: number;

  constructor(minCutoff: number, beta: number) {
    this.minCutoff = minCutoff;
    this.beta = beta;
  }

  filter(x: number, y: number, t: number): Vec {
    if (!this.started) {
      this.started = true;
      this.x = x;
      this.y = y;
      this.t = t;
      return { x, y };
    }
    // Coalesced events can share a timestamp; assume a 240 Hz sample in that case.
    const dt = Math.max((t - this.t) / 1000, 1 / 480);
    this.t = Math.max(t, this.t);
    const aSpeed = alphaFor(1.2, dt);
    this.dx = lerp(this.dx, (x - this.x) / dt, aSpeed);
    this.dy = lerp(this.dy, (y - this.y) / dt, aSpeed);
    const cutoff = this.minCutoff + this.beta * Math.hypot(this.dx, this.dy);
    const a = alphaFor(cutoff, dt);
    this.x = lerp(this.x, x, a);
    this.y = lerp(this.y, y, a);
    return { x: this.x, y: this.y };
  }
}

export interface SmoothingParams {
  minCutoff: number;
  beta: number;
  /** RDP tolerance in page units. */
  epsilon: number;
}

/** Maps the 0 to 100 toolbar slider to filter settings. 0 leaves the ink as drawn. */
export function smoothingParams(strength: number): SmoothingParams {
  const s = clamp(strength, 0, 100) / 100;
  return {
    // Geometric interpolation gives the slider an even feel along its whole range.
    minCutoff: 60 * Math.pow(1.6 / 60, s),
    beta: lerp(0.2, 0.022, Math.sqrt(s)),
    epsilon: 0.04 + 1.15 * Math.pow(s, 1.4),
  };
}

/* ================================================================== */
/* 2. Simplify and re-curve                                            */
/* ================================================================== */

/**
 * RDP picks the points that carry the letter's shape; a centripetal Catmull-Rom spline
 * is then drawn back through them. Pressure is read from the original samples at the
 * matching arc length, so weight detail survives simplification.
 */
export function smoothStroke(points: readonly InkPoint[], strength: number): InkPoint[] {
  if (points.length < 3 || strength <= 0) return points.map((p) => ({ ...p }));
  const box = pointsBox(points);
  const diagonal = Math.hypot(boxWidth(box), boxHeight(box));
  // Small letters and diacritics get a tighter tolerance so they keep their form.
  const epsilon = Math.min(smoothingParams(strength).epsilon, diagonal * 0.025);
  const keys = rdpIndices(points, epsilon);

  const arc = new Float64Array(points.length);
  for (let i = 1; i < points.length; i++) arc[i] = arc[i - 1]! + dist(points[i - 1]!, points[i]!);

  const out: InkPoint[] = [{ ...points[0]! }];
  for (let k = 0; k < keys.length - 1; k++) {
    const i1 = keys[k]!;
    const i2 = keys[k + 1]!;
    const p1 = points[i1]!;
    const p2 = points[i2]!;
    const p0 = k > 0 ? points[keys[k - 1]!]! : reflect(p1, p2);
    const p3 = k + 2 < keys.length ? points[keys[k + 2]!]! : reflect(p2, p1);
    const steps = clamp(Math.ceil(dist(p1, p2) / 2.5), 1, 48);
    let cursor = i1;
    for (let s = 1; s <= steps; s++) {
      const u = s / steps;
      const at = catmullRomPoint(p0, p1, p2, p3, u);
      const target = lerp(arc[i1]!, arc[i2]!, u);
      while (cursor < i2 - 1 && arc[cursor + 1]! < target) cursor++;
      const span = arc[cursor + 1]! - arc[cursor]!;
      const w = span > 0 ? clamp((target - arc[cursor]!) / span, 0, 1) : 1;
      out.push({ x: at.x, y: at.y, p: lerp(points[cursor]!.p, points[cursor + 1]!.p, w) });
    }
  }
  return out;
}

/* ================================================================== */
/* 3. Pressure and velocity consistency                                */
/* ================================================================== */

/**
 * Turns pen speed into pressure for fingers, mice and styluses that report none:
 * slow means heavy, fast means light. `speed` is in page units per millisecond.
 */
export function velocityPressure(speed: number): number {
  return clamp(0.78 - 0.42 * (1 - Math.exp(-speed / 1.1)), 0.3, 0.8);
}

/**
 * Removes single-sample spikes with a Hampel filter, then limits how fast pressure may
 * change along the stroke, so rushed writing keeps an even, calligraphic weight.
 */
export function normalizePressure(points: readonly InkPoint[], strength: number): InkPoint[] {
  const n = points.length;
  if (n < 3) return points.map((p) => ({ ...p }));
  const s = clamp(strength, 0, 100) / 100;
  const raw = points.map((p) => p.p);
  const mid = median(raw);

  const despiked = raw.map((value, i) => {
    const near = raw.slice(Math.max(0, i - 3), Math.min(n, i + 4));
    const m = median(near);
    const spread = 1.4826 * median(near.map((v) => Math.abs(v - m)));
    return Math.abs(value - m) > Math.max(3 * spread, 0.06) ? m : value;
  });

  const maxSlope = lerp(0.12, 0.022, s);
  const limit = (values: number[], from: number, to: number, step: number): void => {
    for (let i = from; i !== to; i += step) {
      const room = maxSlope * Math.max(dist(points[i]!, points[i - step]!), 0.4);
      values[i] = clamp(values[i]!, values[i - step]! - room, values[i - step]! + room);
    }
  };
  // Forward and backward passes averaged, so the limiter adds no directional lag.
  const forward = [...despiked];
  limit(forward, 1, n, 1);
  const backward = [...despiked];
  limit(backward, n - 2, -1, -1);

  return points.map((pt, i) => ({
    x: pt.x,
    y: pt.y,
    p: clamp(lerp((forward[i]! + backward[i]!) / 2, mid, 0.25 * s), 0.05, 1),
  }));
}

/* ================================================================== */
/* Live stroke pipeline                                                */
/* ================================================================== */

const WINDOW = 120;

/** Runs the whole pipeline on a stroke while it is being drawn. */
export class LiveStroke {
  private readonly filter: OneEuroFilter;
  private readonly strength: number;
  private readonly synthesize: boolean;
  /** Tremor-filtered samples for the whole stroke. */
  private readonly filtered: InkPoint[] = [];
  /** Finished ink for samples before `frozenAt`; only the tail is recomputed per frame. */
  private frozen: InkPoint[] = [];
  private frozenAt = 0;
  private raw: RawSample | null = null;
  private speed = 0;
  private pressure = 0.6;

  /**
   * @param synthesize derive pressure from velocity (`simulatePressure`), for input
   *                   without a real pressure sensor
   */
  constructor(strength: number, synthesize: boolean) {
    const { minCutoff, beta } = smoothingParams(strength);
    this.filter = new OneEuroFilter(minCutoff, beta);
    this.strength = strength;
    this.synthesize = synthesize;
  }

  get length(): number {
    return this.filtered.length;
  }

  push(sample: RawSample): void {
    const prev = this.raw;
    let { x, y } = sample;
    if (prev) {
      const moved = dist(prev, sample);
      if (moved < 0.02) return;
      const speed = moved / Math.max(sample.t - prev.t, 1);
      // A lone jump far beyond the running speed is a digitizer glitch: pull it in.
      const ceiling = Math.max(this.speed * 6, 12);
      if (this.filtered.length > 4 && speed > ceiling) {
        const k = ceiling / speed;
        x = prev.x + (x - prev.x) * k;
        y = prev.y + (y - prev.y) * k;
      }
      this.speed = lerp(this.speed, Math.min(speed, ceiling), 0.3);
    }
    const target = this.synthesize ? velocityPressure(this.speed) : clamp(sample.p, 0.05, 1);
    this.pressure = prev ? lerp(this.pressure, target, this.synthesize ? 0.22 : 0.6) : target;
    this.raw = { ...sample, x, y };
    const at = this.strength > 0 ? this.filter.filter(x, y, sample.t) : { x, y };
    this.filtered.push({ x: at.x, y: at.y, p: this.pressure });
  }

  /** The filter trails the pen slightly; ending on the true tip removes any visible lag. */
  private withTip(points: InkPoint[]): InkPoint[] {
    const tip = this.raw;
    const last = points[points.length - 1];
    if (!tip || !last || dist(tip, last) < 0.3) return points;
    return [...points, { x: tip.x, y: tip.y, p: last.p }];
  }

  private refine(points: InkPoint[]): InkPoint[] {
    return smoothStroke(normalizePressure(points, this.strength), this.strength);
  }

  /** Ink to show right now. Work per call is bounded by the sliding window. */
  preview(): InkPoint[] {
    while (this.filtered.length - this.frozenAt > WINDOW) {
      const next = this.frozenAt + WINDOW / 2;
      const done = this.refine(this.filtered.slice(this.frozenAt, next + 1));
      this.frozen.push(...(this.frozen.length > 0 ? done.slice(1) : done));
      this.frozenAt = next;
    }
    const tail = this.refine(this.withTip(this.filtered.slice(this.frozenAt)));
    return this.frozen.length > 0 ? this.frozen.concat(tail.slice(1)) : tail;
  }

  /** Final ink, computed over the whole stroke in one pass. */
  finish(): InkPoint[] {
    return this.refine(this.withTip(this.filtered));
  }

  /** Lightly filtered path for shape recognition. */
  path(): InkPoint[] {
    return this.withTip(this.filtered);
  }
}

/* ================================================================== */
/* 4. Beautify                                                         */
/* ================================================================== */

/** Lines steeper than this are taken as deliberate and left alone. */
const MAX_TILT = (24 * Math.PI) / 180;

interface Mark {
  stroke: Stroke;
  /** Position in writing order. */
  order: number;
  box: Box;
  center: Vec;
}

export interface HandwrittenLine {
  /** Letters and connected words. */
  main: Stroke[];
  /** Dots, diacritics, crossbars and hyphens. */
  small: Stroke[];
  box: Box;
}

export interface BeautifyReport {
  /** Handwritten lines that were found and tidied. */
  lines: number;
  /** Lines that were visibly tilted and are now level. */
  straightened: number;
  /** Lines moved onto a paper rule. */
  snapped: number;
}

export interface BeautifyResult {
  strokes: Stroke[];
  report: BeautifyReport;
}

const isHandwriting = (s: Stroke): boolean => !s.shape && s.tool !== 'highlighter' && s.tool !== 'tape' && s.points.length > 0;

/** Typical letter height. Every other threshold is relative to this. */
export function letterHeight(boxes: readonly Box[]): number {
  if (boxes.length === 0) return 0;
  const sizes = boxes.map((b) => Math.max(boxHeight(b), boxWidth(b) * 0.3));
  // Dots pull a plain median down, so measure only the more substantial strokes.
  const cutoff = quantile(sizes, 0.75) * 0.4;
  return Math.max(median(sizes.filter((v) => v >= cutoff)), 4);
}

/**
 * Writing that runs steeply up or down the page falls apart into one- or two-letter rows,
 * each too short to show its tilt. Such rows sit letter-close to the next one, unlike the
 * lines of a list, so chains of three or more are recognised here and left alone.
 */
function steepChains(rows: readonly { items: readonly Mark[]; box: Box }[], H: number): Set<number> {
  const short = rows.map((r, i) => ({ ...r, i })).filter((r) => r.items.length <= 2 && boxWidth(r.box) < H * 2.2);
  const steep = new Set<number>();
  const seen = new Set<number>();
  for (const start of short) {
    if (seen.has(start.i)) continue;
    const chain = [start];
    seen.add(start.i);
    for (const row of chain) {
      for (const other of short) {
        if (seen.has(other.i) || Math.hypot(gapX(row.box, other.box), gapY(row.box, other.box)) > H * 0.35) continue;
        seen.add(other.i);
        chain.push(other);
      }
    }
    if (chain.length >= 3) for (const row of chain) steep.add(row.i);
  }
  return steep;
}

const gapX = (a: Box, b: Box): number => Math.max(0, Math.max(a.minX, b.minX) - Math.min(a.maxX, b.maxX));
const gapY = (a: Box, b: Box): number => Math.max(0, Math.max(a.minY, b.minY) - Math.min(a.maxY, b.maxY));

/** Groups strokes into handwritten lines, each with its dots and crossbars attached. */
export function clusterLines(strokes: readonly Stroke[]): HandwrittenLine[] {
  const marks: Mark[] = strokes.filter(isHandwriting).map((stroke, order) => {
    const box = centerlineBox(stroke);
    return { stroke, order, box, center: boxCenter(box) };
  });
  if (marks.length === 0) return [];
  const H = letterHeight(marks.map((m) => m.box));

  const isSmall = (m: Mark): boolean => {
    const w = boxWidth(m.box);
    const h = boxHeight(m.box);
    return (h < H * 0.42 && w < H * 0.6) || (h < H * 0.25 && w < H * 1.6);
  };
  // Sketches and long rules are far taller than the writing around them.
  const isDrawing = (m: Mark): boolean => boxHeight(m.box) > Math.max(H * 4.5, 60);

  const main = marks.filter((m) => !isSmall(m) && !isDrawing(m)).sort((a, b) => a.box.minX - b.box.minX);
  const small = marks.filter((m) => isSmall(m) && !isDrawing(m));
  if (main.length === 0) return [];

  // Union-find over neighbouring letters. Comparing each letter only with those beside it
  // follows a slanted line along its slope, where one global row test would split it.
  const parent = main.map((_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]!]!;
      i = parent[i]!;
    }
    return i;
  };
  for (let i = 0; i < main.length; i++) {
    for (let j = i + 1; j < main.length; j++) {
      const a = main[i]!;
      const b = main[j]!;
      if (b.box.minX - a.box.maxX > H * 2.6) continue;
      const shared = Math.min(a.box.maxY, b.box.maxY) - Math.max(a.box.minY, b.box.minY);
      const shorter = Math.max(Math.min(boxHeight(a.box), boxHeight(b.box)), 1);
      const offset = Math.abs(a.center.y - b.center.y);
      const sameRow = shared / shorter > 0.45 && offset < H * 0.75;
      if (sameRow) parent[find(i)] = find(j);
    }
  }
  const groups = new Map<number, Mark[]>();
  main.forEach((m, i) => {
    const root = find(i);
    const group = groups.get(root);
    if (group) group.push(m);
    else groups.set(root, [m]);
  });

  // Join pieces of one line separated by a wide gap when their baselines agree there.
  const pieces = [...groups.values()].map((items) => ({ items, fit: fitBaseline(items, H) }));
  pieces.sort((a, b) => a.fit.box.minX - b.fit.box.minX);
  const lines: { items: Mark[]; fit: BaselineFit }[] = [];
  for (const piece of pieces) {
    const match = lines
      .filter((line) => piece.fit.box.minX - line.fit.box.maxX > -H * 0.5)
      .map((line) => {
        const seamX = (line.fit.box.maxX + piece.fit.box.minX) / 2;
        // Extrapolate only from pieces long enough to have a trustworthy slope.
        const longer = boxWidth(line.fit.box) >= boxWidth(piece.fit.box) ? line.fit : piece.fit;
        const slope = longer.reliable ? longer.slope : 0;
        const left = line.fit.centerY + slope * (seamX - line.fit.centerX);
        const right = piece.fit.centerY + slope * (seamX - piece.fit.centerX);
        return { line, off: Math.abs(left - right), gap: piece.fit.box.minX - line.fit.box.maxX };
      })
      .filter((c) => c.off < H * 0.55 && c.gap < H * 14)
      .sort((a, b) => a.off - b.off)[0];
    if (match) {
      match.line.items.push(...piece.items);
      match.line.fit = fitBaseline(match.line.items, H);
    } else {
      lines.push(piece);
    }
  }

  const steep = steepChains(lines.map((l) => ({ items: l.items, box: l.fit.box })), H);
  if (steep.size > 0) lines.splice(0, lines.length, ...lines.filter((_, i) => !steep.has(i)));

  // Dots and crossbars join the nearest letter. Writing order settles ties between a dot
  // under one line and the letters of the next: people dot a word right after writing it.
  const extras = lines.map((): Mark[] => []);
  for (const dot of small) {
    let best = -1;
    let bestCost = Infinity;
    lines.forEach((line, index) => {
      for (const letter of line.items) {
        const dx = gapX(dot.box, letter.box);
        const dy = gapY(dot.box, letter.box);
        if (dx > H * 2.2 || dy > H * 1.4) continue;
        const recency = Math.min(Math.abs(dot.order - letter.order), 12) * H * 0.045;
        const cost = Math.hypot(dx, dy) + recency;
        if (cost < bestCost) {
          bestCost = cost;
          best = index;
        }
      }
    });
    if (best >= 0) extras[best]!.push(dot);
  }

  return lines
    .map((line, i) => {
      const byOrder = (a: Mark, b: Mark): number => a.order - b.order;
      const all = [...line.items, ...extras[i]!];
      return {
        main: line.items.sort(byOrder).map((m) => m.stroke),
        small: extras[i]!.sort(byOrder).map((m) => m.stroke),
        box: all.reduce((b, m) => unionBox(b, m.box), emptyBox()),
      };
    })
    .sort((a, b) => boxCenter(a.box).y - boxCenter(b.box).y);
}

interface BaselineFit {
  slope: number;
  /** Baseline height at `centerX`. */
  centerY: number;
  centerX: number;
  /** False when the text is too short to say anything about its tilt. */
  reliable: boolean;
  box: Box;
}

/**
 * Baseline of a line of writing: OLS over the points in the bottom quartile of each
 * letter-wide column, refitted after dropping descenders and floating letters.
 */
function fitBaseline(items: readonly { box: Box; stroke: Stroke }[], H: number): BaselineFit {
  const box = items.reduce((b, m) => unionBox(b, m.box), emptyBox());
  const centerX = (box.minX + box.maxX) / 2;
  const column = Math.max(H * 0.8, 3);
  const columns = new Map<number, Vec[]>();
  for (const { stroke } of items) {
    for (const p of stroke.points) {
      const key = Math.floor((p.x - box.minX) / column);
      const list = columns.get(key);
      if (list) list.push(p);
      else columns.set(key, [p]);
    }
  }
  // One support point per column, so a dense scribble weighs no more than a clean stem.
  const support: Vec[] = [];
  for (const pts of columns.values()) {
    const cutoff = quantile(pts.map((p) => p.y), 0.75);
    const low = pts.filter((p) => p.y >= cutoff);
    support.push({
      x: low.reduce((sum, p) => sum + p.x, 0) / low.length,
      y: low.reduce((max, p) => Math.max(max, p.y), -Infinity),
    });
  }

  const reliable = boxWidth(box) > H * 2.2 && support.length >= 3;
  if (!reliable) {
    const y = median(support.map((p) => p.y));
    return { slope: 0, centerY: y, centerX, reliable, box };
  }
  let kept = support;
  let fit = leastSquares(kept);
  for (let pass = 0; pass < 4; pass++) {
    const residuals = kept.map((p) => p.y - (fit.slope * p.x + fit.intercept));
    const mid = median(residuals);
    // Tighter below the line (descenders of g, y, ج, ع) than above it.
    const next = kept.filter((_, i) => residuals[i]! - mid < H * 0.22 && residuals[i]! - mid > -H * 0.4);
    if (next.length < 3 || next.length === kept.length) break;
    kept = next;
    fit = leastSquares(kept);
  }
  return { slope: fit.slope, centerY: fit.slope * centerX + fit.intercept, centerX, reliable, box };
}

/** Baseline of a finished line, measured the way Beautify measures it. */
export function measureBaseline(strokes: readonly Stroke[]): { angle: number; y: number } {
  const items = strokes.map((stroke) => ({ stroke, box: centerlineBox(stroke) }));
  const fit = fitBaseline(items, letterHeight(items.map((i) => i.box)));
  return { angle: Math.atan(fit.slope), y: fit.centerY };
}

type Move = (p: Vec) => Vec;
const apply = (stroke: Stroke, move: Move): Stroke => ({
  ...stroke,
  points: stroke.points.map((pt) => ({ ...move(pt), p: pt.p })),
});

/** Nearest free paper rule. Two lines of writing never end up on the same rule. */
function chooseRule(rules: readonly number[], y: number, box: Box, taken: { y: number; box: Box }[]): number | null {
  const free = rules.filter((r) => !taken.some((t) => Math.abs(t.y - r) < 1 && gapX(t.box, box) === 0));
  let best: number | null = null;
  for (const r of free) if (best === null || Math.abs(r - y) < Math.abs(best - y)) best = r;
  return best;
}

/** Evens out the gaps between words, keeping deliberate wide gaps and the writing direction. */
function spaceWords(line: { stroke: Stroke; box: Box }[], H: number): Map<Stroke, number> {
  const shift = new Map<Stroke, number>();
  const sorted = [...line].sort((a, b) => a.box.minX - b.box.minX);
  const words: { items: typeof sorted; box: Box }[] = [];
  for (const item of sorted) {
    const word = words[words.length - 1];
    if (word && item.box.minX - word.box.maxX < H * 0.55) {
      word.items.push(item);
      word.box = unionBox(word.box, item.box);
    } else {
      words.push({ items: [item], box: item.box });
    }
  }
  const gaps = words.slice(1).map((w, i) => w.box.minX - words[i]!.box.maxX);
  const usual = gaps.filter((g) => g < H * 4);
  if (usual.length < 2) return shift;
  const ideal = clamp(median(usual), H * 0.6, H * 1.6);
  const offsets = [0];
  gaps.forEach((gap, i) => {
    const wanted = gap < H * 4 ? lerp(gap, ideal, 0.6) : gap;
    offsets.push(offsets[i]! + (wanted - gap));
  });
  // Arabic starts at the right margin, so that is the edge that must stay put.
  const firstWord = words.findIndex((w) => w.items.some((i) => i.stroke === line[0]!.stroke));
  const rtl = firstWord > (words.length - 1) / 2;
  const anchor = rtl ? offsets[offsets.length - 1]! : 0;
  words.forEach((word, i) => {
    for (const item of word.items) shift.set(item.stroke, offsets[i]! - anchor);
  });
  return shift;
}

/**
 * Tidies handwriting: finds each line, levels it, evens word gaps, sets it on the nearest
 * paper rule and evens stroke weight. Ids and order are kept, and shapes, sketches and
 * highlights that belong to no line come back untouched.
 */
export function beautifyStrokes(strokes: readonly Stroke[], rules: PaperRules | null): BeautifyResult {
  const lines = clusterLines(strokes);
  const report: BeautifyReport = { lines: lines.length, straightened: 0, snapped: 0 };
  const replaced = new Map<Stroke, Stroke>();
  const taken: { y: number; box: Box }[] = [];
  const highlights = strokes.filter((s) => s.tool === 'highlighter');

  for (const line of lines) {
    const mainItems = line.main.map((stroke) => ({ stroke, box: centerlineBox(stroke) }));
    const H = letterHeight(mainItems.map((i) => i.box));
    const members = [...line.main, ...line.small];
    const fit = fitBaseline(mainItems, H);
    const angle = Math.atan(fit.slope);
    if (Math.abs(angle) > MAX_TILT) continue;

    // Level the line around its centroid.
    const centroid = boxCenter(line.box);
    const level: Move = (p) => rotatePoint(p, centroid, -angle);
    if (Math.abs(angle) > (0.6 * Math.PI) / 180) report.straightened++;
    const levelled = new Map(members.map((s) => [s, apply(s, level)]));

    // Even out the gaps. Dots travel with the letter they sit on.
    const levelledMain = line.main.map((s) => {
      const stroke = levelled.get(s)!;
      return { stroke, box: centerlineBox(stroke) };
    });
    const wordShift = spaceWords(levelledMain, H);
    const shiftOf = (original: Stroke): number => {
      const stroke = levelled.get(original)!;
      const own = wordShift.get(stroke);
      if (own !== undefined) return own;
      const box = centerlineBox(stroke);
      let nearest = levelledMain[0]!;
      let bestGap = Infinity;
      for (const item of levelledMain) {
        const gap = Math.hypot(gapX(box, item.box), gapY(box, item.box) * 0.5);
        if (gap < bestGap) {
          bestGap = gap;
          nearest = item;
        }
      }
      return wordShift.get(nearest.stroke) ?? 0;
    };

    // Set the baseline on the closest rule.
    const flat = fitBaseline(levelledMain, H);
    const levelBox = levelledMain.reduce((b, i) => unionBox(b, i.box), emptyBox());
    let dy = 0;
    if (rules && rules.rows.length > 0) {
      const rule = chooseRule(rules.rows, flat.centerY, levelBox, taken);
      if (rule !== null && Math.abs(rule - flat.centerY) <= rules.spacing) {
        dy = rule - 0.8 - flat.centerY;
        taken.push({ y: rule, box: levelBox });
        report.snapped++;
      }
    }

    // Pull each stroke's weight toward the line's own median.
    const weight = median(members.flatMap((s) => s.points.map((p) => p.p)));
    for (const original of members) {
      const dx = shiftOf(original);
      replaced.set(original, {
        ...original,
        points: levelled.get(original)!.points.map((pt) => ({
          x: pt.x + dx,
          y: pt.y + dy,
          p: clamp(lerp(pt.p, weight, 0.45), 0.05, 1),
        })),
      });
    }

    // Highlighting that covers the line follows it.
    const reach = inflate(line.box, H * 0.35);
    for (const mark of highlights) {
      const c = boxCenter(centerlineBox(mark));
      const covers = c.x > reach.minX && c.x < reach.maxX && c.y > reach.minY && c.y < reach.maxY;
      if (!covers || replaced.has(mark)) continue;
      // A straight highlight is already level: only one that followed the tilt is rotated.
      const first = mark.points[0]!;
      const last = mark.points[mark.points.length - 1]!;
      const tilt = pathLength(mark.points) > H ? Math.atan((last.y - first.y) / (last.x - first.x || 1)) : 0;
      const follows = Math.abs(tilt - angle) < Math.abs(tilt);
      replaced.set(mark, apply(mark, (p) => {
        const q = follows ? level(p) : p;
        return { x: q.x, y: q.y + dy };
      }));
    }
  }
  return { strokes: strokes.map((s) => replaced.get(s) ?? s), report };
}
