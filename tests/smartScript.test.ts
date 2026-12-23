import { describe, expect, it } from 'vitest';
import { paperRules } from '../src/engine/paperRenderer';
import {
  beautifyStrokes,
  clusterLines,
  LiveStroke,
  measureBaseline,
  normalizePressure,
  OneEuroFilter,
  smoothStroke,
} from '../src/engine/smartScript';
import { catmullRomPoint, centerlineBox, leastSquares, median, pathLength, rdp } from '../src/engine/strokeGeometry';
import type { Stroke } from '../src/types';
import { ink, letter, rng, rotateAll, stroke } from './helpers';

const DEG = Math.PI / 180;

/** Three words of letters with some descenders. */
function writeLine(x: number, baseline: number, seed = 1, wobble = 1.2): Stroke[] {
  const r = rng(seed);
  const out: Stroke[] = [];
  let cx = x;
  for (let word = 0; word < 4; word++) {
    for (let i = 0; i < 5; i++) {
      out.push(letter(cx, baseline + (r() - 0.5) * wobble * 2, 16, r() < 0.2 ? 8 : 0));
      cx += 13;
    }
    cx += 12 + r() * 14;
  }
  return out;
}

describe('geometry', () => {
  it('RDP keeps corners and drops points on straight runs', () => {
    const path = [];
    for (let i = 0; i <= 50; i++) path.push({ x: i, y: 0 });
    for (let i = 1; i <= 50; i++) path.push({ x: 50, y: i });
    expect(rdp(path, 0.5)).toEqual([{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 50, y: 50 }]);
  });

  it('RDP does not collapse a closed loop', () => {
    const loop = Array.from({ length: 41 }, (_, i) => ({ x: Math.cos((i / 40) * 2 * Math.PI) * 30, y: Math.sin((i / 40) * 2 * Math.PI) * 30 }));
    expect(rdp(loop, 1).length).toBeGreaterThan(8);
  });

  it('Catmull-Rom passes through its control points', () => {
    const [a, b, c, d] = [{ x: 0, y: 0 }, { x: 10, y: 5 }, { x: 14, y: 20 }, { x: 40, y: 22 }] as const;
    const start = catmullRomPoint(a, b, c, d, 0);
    const end = catmullRomPoint(a, b, c, d, 1);
    expect(start.x).toBeCloseTo(b.x);
    expect(start.y).toBeCloseTo(b.y);
    expect(end.x).toBeCloseTo(c.x);
    expect(end.y).toBeCloseTo(c.y);
  });

  it('least squares recovers a known line', () => {
    const fit = leastSquares([0, 1, 2, 3, 4].map((x) => ({ x, y: 3 * x - 7 })));
    expect(fit.slope).toBeCloseTo(3);
    expect(fit.intercept).toBeCloseTo(-7);
  });
});

describe('live smoothing', () => {
  it('One-Euro filter removes tremor from a slow stroke', () => {
    const r = rng(3);
    const filter = new OneEuroFilter(1.6, 0.022);
    let rawError = 0;
    let filteredError = 0;
    for (let i = 0; i < 400; i++) {
      const noise = (r() - 0.5) * 2;
      const out = filter.filter(i * 0.1, 100 + noise, i * 4);
      if (i > 40) {
        rawError += Math.abs(noise);
        filteredError += Math.abs(out.y - 100);
      }
    }
    expect(filteredError).toBeLessThan(rawError * 0.35);
  });

  const drawWave = (strength: number, noise: number) => {
    const r = rng(9);
    const live = new LiveStroke(strength, false);
    const clean: { x: number; y: number }[] = [];
    for (let i = 0; i < 300; i++) {
      const x = i * 1.0;
      const y = 200 + Math.sin(i / 25) * 30;
      clean.push({ x, y });
      live.push({ x: x + (r() - 0.5) * noise, y: y + (r() - 0.5) * noise, p: 0.5, t: i * 4.17, tiltX: 0, tiltY: 0 });
    }
    const roughness = (pts: { x: number; y: number }[]) => pathLength(pts) / pathLength(clean);
    return { live, clean, roughness };
  };

  it('more smoothing gives a cleaner line without leaving the drawn path', () => {
    const low = drawWave(5, 2);
    const high = drawWave(90, 2);
    expect(high.roughness(high.live.finish())).toBeLessThan(low.roughness(low.live.finish()));
    expect(high.roughness(high.live.finish())).toBeLessThan(1.06);
    for (const p of high.live.finish()) {
      expect(Math.min(...high.clean.map((q) => Math.hypot(p.x - q.x, p.y - q.y)))).toBeLessThan(4);
    }
  });

  it('0% leaves the path exactly as drawn', () => {
    const live = new LiveStroke(0, false);
    const pts = [[0, 0], [5, 9], [11, 3], [20, 14]] as const;
    pts.forEach(([x, y], i) => live.push({ x, y, p: 0.5, t: i * 8, tiltX: 0, tiltY: 0 }));
    expect(live.finish().map((p) => [p.x, p.y])).toEqual(pts);
  });

  it('ends where the pen lifted, and the preview matches the committed ink', () => {
    const { live } = drawWave(100, 0);
    const done = live.finish();
    const shown = live.preview();
    expect(done.at(-1)!.x).toBeCloseTo(299, 0);
    expect(Math.abs(pathLength(shown) - pathLength(done)) / pathLength(done)).toBeLessThan(0.02);
    for (const p of shown) expect(Math.min(...done.map((q) => Math.hypot(p.x - q.x, p.y - q.y)))).toBeLessThan(2.5);
  });

  it('keeps small letters recognisable at full strength', () => {
    const e = letter(100, 100, 12);
    const smooth = smoothStroke(e.points, 100);
    const before = centerlineBox(e);
    const after = centerlineBox(stroke(smooth));
    expect(after.maxX - after.minX).toBeGreaterThan((before.maxX - before.minX) * 0.92);
    expect(after.maxY - after.minY).toBeGreaterThan((before.maxY - before.minY) * 0.92);
  });

  it('fast strokes are lighter than slow ones when pressure is synthesised', () => {
    const run = (step: number) => {
      const live = new LiveStroke(40, true);
      for (let i = 0; i < 60; i++) live.push({ x: i * step, y: 0, p: 0.5, t: i * 8, tiltX: 0, tiltY: 0 });
      return median(live.finish().map((p) => p.p));
    };
    expect(run(20)).toBeLessThan(run(1) - 0.15);
  });

  it('clamps pressure spikes', () => {
    const pts = ink(Array.from({ length: 40 }, (_, i) => ({ x: i * 2, y: 0 })), 0.4);
    pts[20]!.p = 1;
    const even = normalizePressure(pts, 50);
    expect(Math.max(...even.map((p) => p.p))).toBeLessThan(0.45);
  });

  it('stays well inside a frame on a very long stroke', () => {
    const live = new LiveStroke(60, false);
    let worst = 0;
    let total = 0;
    let frames = 0;
    for (let i = 0; i < 6000; i++) {
      live.push({ x: 300 + Math.cos(i / 40) * 200, y: 300 + Math.sin(i / 31) * 200, p: 0.5, t: i * 4, tiltX: 0, tiltY: 0 });
      if (i % 4 === 0) {
        const t = performance.now();
        live.preview();
        const took = performance.now() - t;
        total += took;
        frames++;
        worst = Math.max(worst, took);
      }
    }
    expect(total / frames).toBeLessThan(3);
  });
});

describe('line clustering', () => {
  it('separates three close lines, even with descenders', () => {
    const lines = clusterLines([...writeLine(80, 130, 1), ...writeLine(80, 166, 2), ...writeLine(80, 202, 3)]);
    expect(lines.map((l) => l.main.length)).toEqual([20, 20, 20]);
  });

  it('follows a slanted line that crosses the height of its neighbour', () => {
    const page = rotateAll([...writeLine(80, 200, 1), ...writeLine(80, 240, 2)], 9 * DEG, { x: 80, y: 200 });
    expect(clusterLines(page).map((l) => l.main.length)).toEqual([20, 20]);
  });

  it('attaches i-dots, Arabic dots and crossbars to their own line', () => {
    const one = writeLine(80, 130, 1, 0);
    const two = writeLine(80, 172, 2, 0);
    const dotAbove = stroke(ink([{ x: 85, y: 109 }, { x: 86, y: 110 }])); // over line one
    const dotBelow = stroke(ink([{ x: 98, y: 136 }, { x: 99, y: 137 }])); // under line one, as in ب
    const secondDot = stroke(ink([{ x: 85, y: 151 }, { x: 86, y: 152 }])); // over line two
    const bar = stroke(ink([{ x: 120, y: 118 }, { x: 130, y: 118 }]));
    const lines = clusterLines([...one, dotAbove, dotBelow, bar, ...two, secondDot]);
    expect(lines).toHaveLength(2);
    expect(lines[0]!.small.map((s) => s.id).sort()).toEqual([dotAbove.id, dotBelow.id, bar.id].sort());
    expect(lines[1]!.small.map((s) => s.id)).toEqual([secondDot.id]);
  });
});

describe('beautify', () => {
  const rules = paperRules('wide', 794, 1123)!;

  for (const tilt of [-12, -4, 3, 8, 15]) {
    it(`levels a line tilted by ${tilt} degrees and sets it on a rule`, () => {
      const tilted = rotateAll(writeLine(120, 300, 5), tilt * DEG, { x: 260, y: 300 });
      expect(Math.abs(measureBaseline(tilted).angle / DEG - tilt)).toBeLessThan(1.2);
      const { strokes, report } = beautifyStrokes(tilted, rules);
      expect(report).toEqual({ lines: 1, straightened: 1, snapped: 1 });
      const after = measureBaseline(strokes);
      expect(Math.abs(after.angle / DEG)).toBeLessThan(0.5);
      expect(Math.min(...rules.rows.map((y) => Math.abs(y - after.y)))).toBeLessThan(1.6);
    });
  }

  it('never puts two lines on the same rule', () => {
    const page = [...writeLine(100, 300, 1), ...writeLine(100, 326, 2)];
    const { strokes, report } = beautifyStrokes(page, rules);
    expect(report.lines).toBe(2);
    const a = measureBaseline(strokes.slice(0, 20)).y;
    const b = measureBaseline(strokes.slice(20)).y;
    expect(Math.round((b - a) / rules.spacing)).toBe(1);
  });

  it('is stable: a second pass barely moves anything', () => {
    const once = beautifyStrokes(rotateAll(writeLine(120, 300, 5), 6 * DEG, { x: 200, y: 300 }), rules).strokes;
    const twice = beautifyStrokes(once, rules).strokes;
    once.forEach((s, i) => {
      const moved = Math.hypot(twice[i]!.points[0]!.x - s.points[0]!.x, twice[i]!.points[0]!.y - s.points[0]!.y);
      expect(moved).toBeLessThan(5);
    });
  });

  it('leaves steep writing, shapes and sketches alone', () => {
    const steep = rotateAll(writeLine(120, 300, 5), 60 * DEG, { x: 200, y: 300 });
    const box = stroke(ink([{ x: 0, y: 0 }, { x: 90, y: 0 }, { x: 90, y: 90 }]), { shape: { type: 'rectangle', smooth: false, closed: true } });
    const { strokes } = beautifyStrokes([...steep, box], rules);
    expect(strokes).toEqual([...steep, box]);
  });

  it('still tidies a list of single letters', () => {
    const list = [284, 320, 356, 392].map((y, i) => letter(100, y + (i % 2 ? 5 : -4)));
    const { strokes, report } = beautifyStrokes(list, rules);
    expect(report.snapped).toBe(4);
    const feet = strokes.map((s) => centerlineBox(s).maxY);
    feet.slice(1).forEach((y, i) => expect(y - feet[i]!).toBeCloseTo(36, 0));
  });

  it('keeps ids and order, and evens stroke weight', () => {
    const line = writeLine(120, 300, 5).map((s, i) => ({ ...s, points: s.points.map((p) => ({ ...p, p: i % 2 ? 0.25 : 0.8 })) }));
    const { strokes } = beautifyStrokes(line, rules);
    expect(strokes.map((s) => s.id)).toEqual(line.map((s) => s.id));
    const spread = (list: Stroke[]) => Math.abs(list[0]!.points[0]!.p - list[1]!.points[0]!.p);
    expect(spread(strokes)).toBeLessThan(spread(line) * 0.6);
  });

  it('evens word gaps from the right edge for right-to-left writing', () => {
    const words = [600, 520, 400, 330].flatMap((x) => [letter(x + 14, 300), letter(x, 300)]);
    const { strokes } = beautifyStrokes(words, null);
    const right = (list: Stroke[]) => Math.max(...list.map((s) => centerlineBox(s).maxX));
    expect(right(strokes)).toBeCloseTo(right(words), 1);
    const gap = (list: Stroke[], a: number, b: number) => centerlineBox(list[b]!).minX - centerlineBox(list[a]!).maxX;
    // Word two to word three was the widest gap, and is now closer to the others.
    expect(gap(strokes, 4, 3)).toBeLessThan(gap(words, 4, 3));
  });
});
