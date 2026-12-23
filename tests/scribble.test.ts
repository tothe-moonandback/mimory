import { describe, expect, it } from 'vitest';
import { scribbledOver } from '../src/engine/scribble';
import { dist } from '../src/engine/strokeGeometry';
import type { Stroke, Vec } from '../src/types';
import { ink, letter, rng, rotateAll, stroke } from './helpers';

/** A hand-drawn path through `corners`, sampled about every 3 units. */
function hand(corners: Vec[], wobble = 1.2, seed = 1): Vec[] {
  const r = rng(seed);
  return corners.flatMap((b, i) => {
    const a = corners[i - 1];
    if (!a) return [b];
    const n = Math.max(2, Math.round(dist(a, b) / 3));
    return Array.from({ length: n }, (_, k) => ({ x: a.x + ((b.x - a.x) * (k + 1)) / n + (r() - 0.5) * wobble, y: a.y + ((b.y - a.y) * (k + 1)) / n + (r() - 0.5) * wobble }));
  });
}
/** Back and forth from side to side, moving down. */
const sideways = (x0: number, x1: number, y0: number, y1: number, passes: number): Vec[] =>
  Array.from({ length: passes + 1 }, (_, i) => ({ x: i % 2 ? x1 : x0, y: y0 + ((y1 - y0) * i) / passes }));
/** Up and down, moving right. */
const upDown = (x0: number, x1: number, y0: number, y1: number, passes: number): Vec[] =>
  Array.from({ length: passes + 1 }, (_, i) => ({ x: x0 + ((x1 - x0) * i) / passes, y: i % 2 ? y0 : y1 }));

const word = (x: number, y = 200, n = 5): Stroke[] => Array.from({ length: n }, (_, i) => letter(x + i * 13, y));
const erased = (path: Vec[], strokes: Stroke[]): string[] => [...scribbledOver(path, strokes)].sort();
const ids = (strokes: Stroke[]): string[] => strokes.map((s) => s.id).sort();

describe('scribble to erase', () => {
  const before = word(20);
  const target = word(120);
  const after = word(220);
  const page = [...before, ...target, ...after];

  it('erases the word under a sideways scribble and leaves its neighbours', () => {
    for (let seed = 1; seed <= 20; seed++) expect(erased(hand(sideways(115, 188, 185, 200, 6), 2, seed), page)).toEqual(ids(target));
  });
  it('erases the word under an up-and-down scribble', () => {
    for (let seed = 1; seed <= 20; seed++) expect(erased(hand(upDown(115, 188, 181, 203, 12), 2, seed), page)).toEqual(ids(target));
  });
  it('works at any slant', () => {
    for (const angle of [-0.5, 0.4, 0.9, 1.57]) {
      const origin = { x: 150, y: 190 };
      const turned = rotateAll([...page, stroke(ink(hand(sideways(115, 188, 185, 200, 6))))], angle, origin);
      expect(erased(turned.pop()!.points, turned)).toEqual(ids(target));
    }
  });
  it('erases joined Arabic writing together with its dots', () => {
    const body = stroke(ink(hand([{ x: 300, y: 190 }, { x: 290, y: 200 }, { x: 275, y: 192 }, { x: 262, y: 201 }, { x: 245, y: 190 }, { x: 236, y: 200 }])));
    const dots = [stroke(ink([{ x: 285, y: 183 }])), stroke(ink([{ x: 250, y: 207 }]))];
    expect(erased(hand(sideways(232, 304, 184, 206, 7)), [body, ...dots])).toEqual(ids([body, ...dots]));
  });
  it('leaves highlighter alone', () => {
    const mark = stroke(ink(hand([{ x: 115, y: 192 }, { x: 188, y: 192 }])), { tool: 'highlighter', size: 20 });
    expect(erased(hand(sideways(115, 188, 185, 200, 6)), [mark, ...target])).toEqual(ids(target));
  });

  it('never mistakes these for a scribble', () => {
    const none = (label: string, path: Vec[], strokes: Stroke[]): void => expect(erased(path, strokes), label).toEqual([]);
    none('zigzag letters on blank paper', hand(upDown(320, 380, 184, 200, 8)), page);
    none('zigzag letters beside a word', hand(upDown(188, 216, 184, 200, 6)), page);
    none('one line through a word', hand([{ x: 115, y: 192 }, { x: 188, y: 191 }]), page);
    none('two lines through a word', hand(sideways(115, 188, 190, 196, 2)), page);
    none('a heavy underline', hand(sideways(115, 188, 205, 209, 6)), page);
    none('going over a line to thicken it', hand(sideways(100, 200, 300, 301, 7), 0.8), [stroke(ink(hand([{ x: 100, y: 300 }, { x: 200, y: 300 }])))]);
    const ring = (r: number, turns: number): Vec[] => Array.from({ length: 40 * turns + 1 }, (_, i) => ({ x: 152 + Math.cos(i / 6.366) * r * 1.5, y: 192 + Math.sin(i / 6.366) * r }));
    none('circling a word three times', ring(30, 3), page);
    none('shading inside a circle', hand(upDown(130, 175, 176, 208, 14)), [stroke(ink(ring(30, 1)))]);
    const shading = stroke(ink(hand(upDown(120, 180, 160, 220, 22))));
    none('shading a second layer over the first', hand(sideways(118, 182, 162, 218, 16), 1.2, 5), [shading]);
    none('a dot', [{ x: 150, y: 192 }], page);
  });
});
