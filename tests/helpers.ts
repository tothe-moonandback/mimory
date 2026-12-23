import type { InkPoint, Stroke, Vec } from '../src/types';

/** Small deterministic generator, so failures repeat. */
export function rng(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

let counter = 0;
export const ink = (points: Vec[], p = 0.5): InkPoint[] => points.map(({ x, y }) => ({ x, y, p }));
export const stroke = (points: InkPoint[], extra: Partial<Stroke> = {}): Stroke => ({
  id: `s${counter++}`,
  tool: 'ballpoint',
  color: '#332B30',
  size: 2,
  points,
  ...extra,
});

/** A round lowercase letter sitting on `baseline`. */
export function letter(x: number, baseline: number, h = 16, descender = 0): Stroke {
  const pts: Vec[] = [];
  for (let i = 0; i <= 20; i++) {
    const a = (i / 20) * Math.PI * 2;
    pts.push({ x: x + 5 + Math.cos(a) * 5, y: baseline - h / 2 + (Math.sin(a) * h) / 2 });
  }
  if (descender) for (let i = 1; i <= 6; i++) pts.push({ x: x + 10, y: baseline - h / 2 + (i / 6) * (h / 2 + descender) });
  return stroke(ink(pts));
}

export function rotateAll(strokes: Stroke[], angle: number, origin: Vec): Stroke[] {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return strokes.map((k) => ({
    ...k,
    points: k.points.map((q) => ({
      x: origin.x + (q.x - origin.x) * c - (q.y - origin.y) * s,
      y: origin.y + (q.x - origin.x) * s + (q.y - origin.y) * c,
      p: q.p,
    })),
  }));
}
