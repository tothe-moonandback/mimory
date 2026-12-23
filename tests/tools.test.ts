import { describe, expect, it } from 'vitest';
import { recognizeShape, shapeGeometry, straightHighlight } from '../src/engine/autoShape';
import { cutStroke, eraseStrokes, precisionErase } from '../src/engine/eraser';
import { PalmRejection } from '../src/engine/palmRejection';
import { cornellLayout, paperRules } from '../src/engine/paperRenderer';
import { dist, pathLength, pointInPolygon, pointsBox, segmentDistance, strokeInPolygon, strokeOutline } from '../src/engine/strokeGeometry';
import type { Vec } from '../src/types';
import { ink, rng, stroke } from './helpers';

/** Traces a polyline by hand: evenly sampled, with wobble. */
function trace(corners: Vec[], wobble: number, seed: number): Vec[] {
  const r = rng(seed);
  const out: Vec[] = [];
  for (let i = 1; i < corners.length; i++) {
    const a = corners[i - 1]!;
    const b = corners[i]!;
    const n = Math.max(2, Math.round(dist(a, b) / 4));
    for (let k = i === 1 ? 0 : 1; k <= n; k++) {
      out.push({ x: a.x + ((b.x - a.x) * k) / n + (r() - 0.5) * wobble, y: a.y + ((b.y - a.y) * k) / n + (r() - 0.5) * wobble });
    }
  }
  return out;
}
function oval(rx: number, ry: number, turns: number, tilt: number, wobble: number, seed: number): Vec[] {
  const r = rng(seed);
  const phase = r() * 6;
  return Array.from({ length: 80 }, (_, i) => {
    const a = phase + (i / 79) * Math.PI * 2 * turns;
    const k = 1 + (r() - 0.5) * wobble;
    const x = Math.cos(a) * rx * k;
    const y = Math.sin(a) * ry * k;
    return { x: 200 + x * Math.cos(tilt) - y * Math.sin(tilt), y: 200 + x * Math.sin(tilt) + y * Math.cos(tilt) };
  });
}

describe('shape recognition', () => {
  const seeds = [1, 2, 3, 4, 5, 6, 7, 8];
  const every = (name: string, type: string, make: (seed: number) => Vec[]) =>
    it(`recognises ${name}`, () => {
      expect(seeds.map((s) => recognizeShape(make(s))?.type)).toEqual(seeds.map(() => type));
    });

  every('lines', 'line', (s) => trace([{ x: 10, y: 10 }, { x: 180, y: 40 + s * 12 }], 3, s));
  every('rectangles', 'rectangle', (s) => trace([{ x: 10, y: 10 }, { x: 160, y: 14 }, { x: 158, y: 90 }, { x: 12, y: 88 }, { x: 11, y: 14 }], 4, s));
  every('small squares', 'rectangle', (s) => trace([{ x: 10, y: 10 }, { x: 60, y: 11 }, { x: 59, y: 61 }, { x: 11, y: 60 }, { x: 10, y: 13 }], 2, s));
  every('triangles', 'triangle', (s) => trace([{ x: 80, y: 10 }, { x: 150, y: 120 }, { x: 10, y: 118 }, { x: 78, y: 14 }], 4, s));
  every('circles', 'circle', (s) => oval(50, 52, 0.97, 0, 0.07, s));
  every('overlapping circles', 'circle', (s) => oval(40, 40, 1.08, 0, 0.06, s));
  every('ovals', 'ellipse', (s) => oval(80, 42, 0.98, 0, 0.06, s));
  every('tilted ovals', 'ellipse', (s) => oval(80, 40, 1, 0.6, 0.05, s));
  every('arrows', 'arrow', (s) => trace([{ x: 10, y: 60 }, { x: 160, y: 64 }, { x: 138, y: 48 }, { x: 160, y: 64 }, { x: 140, y: 82 }], 2, s));
  every('arrows whose head skips the tip', 'arrow', (s) => trace([{ x: 40, y: 200 }, { x: 60, y: 60 }, { x: 42, y: 84 }, { x: 60, y: 60 }, { x: 80, y: 82 }], 2, s));

  it('does not turn writing into shapes', () => {
    const zigzag = trace([{ x: 0, y: 0 }, { x: 12, y: 30 }, { x: 24, y: 0 }, { x: 36, y: 30 }, { x: 48, y: 0 }], 1, 1);
    const spiral = Array.from({ length: 200 }, (_, i) => ({ x: Math.cos(i / 10) * i * 0.3, y: Math.sin(i / 10) * i * 0.3 }));
    const star = Array.from({ length: 6 }, (_, i) => ({ x: 100 + Math.sin(i * 2.513) * 60, y: 100 - Math.cos(i * 2.513) * 60 }));
    expect(recognizeShape(zigzag)).toBeNull();
    expect(recognizeShape(spiral)).toBeNull();
    expect(recognizeShape(trace(star, 1, 1))).toBeNull();
  });

  it('levels nearly horizontal lines and highlights', () => {
    const line = recognizeShape([{ x: 0, y: 0 }, { x: 50, y: 2 }, { x: 100, y: 3 }]);
    expect(line).toMatchObject({ type: 'line' });
    if (line?.type === 'line') expect(line.to.y).toBeCloseTo(0);
    const bar = straightHighlight(trace([{ x: 0, y: 50 }, { x: 200, y: 60 }], 6, 2))!;
    expect(bar.from.y).toBe(bar.to.y);
  });

  it('draws ellipses at the requested size', () => {
    const { points } = shapeGeometry({ type: 'circle', center: { x: 0, y: 0 }, rx: 100, ry: 100, rotation: 0 }, 2);
    const mid = { x: (points[0]!.x + points[1]!.x) / 2, y: (points[0]!.y + points[1]!.y) / 2 };
    expect(Math.hypot(mid.x, mid.y)).toBeCloseTo(100, 0);
  });
});

describe('eraser', () => {
  const line = stroke(ink([{ x: 0, y: 0 }, { x: 100, y: 0 }]), { size: 2, tool: 'fountain' });

  it('stroke mode removes only strokes it touches, even between samples', () => {
    const far = stroke(ink([{ x: 0, y: 60 }, { x: 100, y: 60 }]));
    expect(eraseStrokes([line, far], { x: 50, y: -20 }, { x: 50, y: 20 }, 3)).toEqual([far]);
    const same = [line, far];
    expect(eraseStrokes(same, { x: 50, y: 30 }, { x: 52, y: 30 }, 3)).toBe(same);
  });

  it('precision mode splits exactly at the eraser edge', () => {
    const parts = cutStroke(line, { x: 50, y: 0 }, 9)!;
    expect(parts).toHaveLength(2);
    expect(parts[0]!.points.at(-1)!.x).toBeCloseTo(40); // radius 9 plus half the pen width
    expect(parts[1]!.points[0]!.x).toBeCloseTo(60);
    expect(parts[0]).toMatchObject({ tool: 'fountain', color: line.color, cutEnd: true });
    expect(parts[0]!.cutStart).toBeUndefined();
    expect(parts[1]!.cutEnd).toBeUndefined();
    expect(new Set([line.id, parts[0]!.id, parts[1]!.id]).size).toBe(3);
  });

  it('precision mode trims ends and removes covered strokes', () => {
    expect(cutStroke(line, { x: 0, y: 0 }, 9)!.map((s) => s.points[0]!.x)).toEqual([10]);
    expect(cutStroke(stroke(ink([{ x: 0, y: 0 }, { x: 3, y: 0 }])), { x: 1, y: 0 }, 9)).toEqual([]);
    expect(cutStroke(line, { x: 50, y: 40 }, 9)).toBeNull();
  });

  it('leaves no ink inside a swept path', () => {
    const r = rng(4);
    const scribble = stroke(ink(Array.from({ length: 200 }, () => ({ x: r() * 100, y: r() * 100 }))));
    const out = precisionErase([scribble], { x: 10, y: 50 }, { x: 90, y: 50 }, 8);
    expect(out.length).toBeGreaterThan(5);
    for (const s of out) {
      for (const p of s.points) expect(segmentDistance(p, { x: 10, y: 50 }, { x: 90, y: 50 })).toBeGreaterThan(8);
    }
  });

  it('opens a closed shape into one piece when cut once', () => {
    const square = stroke(ink([{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }]), {
      shape: { type: 'rectangle', smooth: false, closed: true },
    });
    const parts = cutStroke(square, { x: 100, y: 50 }, 9)!;
    expect(parts).toHaveLength(1);
    expect(parts[0]!.shape!.closed).toBe(false);
    expect(pathLength(parts[0]!.points)).toBeCloseTo(380);
  });
});

describe('lasso', () => {
  it('ray casting handles concave outlines', () => {
    const u = [[0, 0], [30, 0], [30, 30], [20, 30], [20, 10], [10, 10], [10, 30], [0, 30]].map(([x, y]) => ({ x: x!, y: y! }));
    expect(pointInPolygon({ x: 5, y: 20 }, u)).toBe(true);
    expect(pointInPolygon({ x: 15, y: 20 }, u)).toBe(false);
  });

  it('selects strokes mostly inside, including two-point lines', () => {
    const ring = [{ x: 0, y: 0 }, { x: 60, y: 0 }, { x: 60, y: 60 }, { x: 0, y: 60 }];
    const inside = stroke(ink([{ x: 5, y: 5 }, { x: 80, y: 5 }]));
    const outside = stroke(ink([{ x: 50, y: 5 }, { x: 200, y: 5 }]));
    expect(strokeInPolygon(inside, ring, pointsBox(ring))).toBe(true);
    expect(strokeInPolygon(outside, ring, pointsBox(ring))).toBe(false);
  });
});

describe('palm rejection', () => {
  const touch = (id: number, time: number, size = 20) => ({ id, type: 'touch', width: size, height: size, time });
  const pen = (id: number, time: number) => ({ id, type: 'pen', width: 1, height: 1, time });

  it('lets a finger draw until a pencil shows up, then only gesture', () => {
    const palm = new PalmRejection();
    expect(palm.down(touch(1, 0))).toBe('draw');
    palm.up(touch(1, 10));
    expect(palm.down(pen(2, 1000))).toBe('draw');
    expect(palm.state).toBe('pen-writing');
    expect(palm.down(touch(3, 1050))).toBe('ignore');
    palm.up(pen(2, 1100));
    expect(palm.down(touch(4, 1200))).toBe('ignore'); // hand still settling
    expect(palm.down(touch(5, 2000))).toBe('gesture');
    expect(palm.state).toBe('pen-present');
  });

  it('counts a hovering pencil, and ignores large contacts', () => {
    const palm = new PalmRejection();
    expect(palm.down(touch(1, 0, 110))).toBe('ignore');
    palm.hover(500);
    expect(palm.down(touch(2, 2000))).toBe('gesture');
  });

  it('lets fingers draw next to a pencil when switched off', () => {
    const palm = new PalmRejection();
    palm.enabled = false;
    palm.down(pen(1, 0));
    palm.up(pen(1, 10));
    expect(palm.down(touch(2, 20))).toBe('draw');
  });
});

describe('ink outlines', () => {
  const width = (o: number[][]) => Math.max(...o.map((q) => q[0]!)) - Math.min(...o.map((q) => q[0]!));

  it('draws taps and short ticks as full dots', () => {
    for (const len of [0, 0.5, 2, 4]) {
      const dot = stroke(ink([{ x: 10, y: 10 }, { x: 10 + len, y: 10 }]), { tool: 'fountain', size: 3 });
      const outline = strokeOutline(dot);
      const height = Math.max(...outline.map((q) => q[1]!)) - Math.min(...outline.map((q) => q[1]!));
      expect(height).toBeGreaterThan(2);
      expect(width(outline)).toBeGreaterThan(2);
    }
  });
});

describe('paper', () => {
  it('exposes evenly spaced rows inside the page', () => {
    for (const template of ['narrow', 'wide', 'grid', 'dots', 'cornell'] as const) {
      const { rows, spacing } = paperRules(template, 794, 1123)!;
      expect(rows.length).toBeGreaterThan(20);
      rows.slice(1).forEach((y, i) => expect(y - rows[i]!).toBeCloseTo(spacing));
      expect(rows.at(-1)!).toBeLessThanOrEqual(1123);
    }
    expect(paperRules('blank', 794, 1123)).toBeNull();
    expect(paperRules('cornell', 794, 1123)!.rows).toContain(cornellLayout(794, 1123).summaryY);
  });
});
