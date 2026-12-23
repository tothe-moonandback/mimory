import { describe, expect, it } from 'vitest';
import { scribbledOver } from '../src/engine/scribble';
import { clusterLines } from '../src/engine/smartScript';
import { hasTape, setPeeled, tapeAt } from '../src/engine/tape';
import { findIn, fold } from '../src/engine/textSearch';
import type { PageContent } from '../src/types';
import { ink, stroke } from './helpers';

describe('search matching', () => {
  it('ignores case, accents and extra spaces', () => {
    expect(fold('  Café   NOIR ')).toBe('cafe noir');
    expect(findIn('The Mitochondria\nmake ATP', 'mitochondria make')?.match).toBe('Mitochondria make');
  });
  it('ignores Arabic vowel marks and spelling variants', () => {
    for (const [text, query] of [
      ['الخَلِيَّة الحيوانية', 'الخليه'],
      ['أحمد وإسراء', 'احمد'],
      ['مستشفى', 'مستشفي'],
      ['كتـــاب', 'كتاب'],
      ['صفحة ١٢', '12'],
    ] as const) {
      expect(findIn(text, query), `${query} in ${text}`).not.toBeNull();
    }
  });
  it('reads the joined letter forms some PDFs use', () => {
    expect(findIn('\uFEB3\uFEFC\uFEE1', 'سلام')?.match).toBe('\uFEB3\uFEFC\uFEE1');
  });
  it('needs every word, in any order', () => {
    expect(findIn('cell wall and nucleus', 'nucleus cell')?.match).toBe('nucleus');
    expect(findIn('cell wall and nucleus', 'nucleus ribosome')).toBeNull();
    expect(findIn('anything', '   ')).toBeNull();
  });
  it('keeps the original text in the excerpt', () => {
    const long = `${'before '.repeat(30)}Énergie ${'after '.repeat(30)}`;
    const hit = findIn(long, 'energie')!;
    expect(hit.match).toBe('Énergie');
    expect(hit.before.startsWith('…before')).toBe(true);
    expect(hit.after.endsWith('after…')).toBe(true);
    expect(hit.before.length + hit.after.length).toBeLessThan(110);
  });
});

describe('study tape', () => {
  const tape = stroke(ink([{ x: 100, y: 100 }, { x: 300, y: 100 }]), { id: 'tape', tool: 'tape', size: 30 });
  const pen = stroke(ink([{ x: 120, y: 100 }, { x: 200, y: 104 }]), { id: 'pen' });
  const content: PageContent = { strokes: [pen, tape], texts: [], stickers: [] };

  it('is found by a tap on it, and only on it', () => {
    expect(tapeAt(content, { x: 200, y: 112 })?.id).toBe('tape');
    expect(tapeAt(content, { x: 200, y: 118 })).toBeUndefined();
    expect(tapeAt({ ...content, strokes: [pen] }, { x: 150, y: 101 })).toBeUndefined();
  });
  it('peels and goes back without touching other ink', () => {
    const open = setPeeled(content, true, 'tape');
    expect(open.strokes[0]).toBe(pen);
    expect(hasTape(open, false)).toBe(false);
    expect(setPeeled(open, true)).toBe(open);
    expect(hasTape(setPeeled(open, false), false)).toBe(true);
  });
  it('is not handwriting: Beautify and scribbling leave it alone', () => {
    const cut = { ...tape };
    delete cut.shape;
    expect(clusterLines([cut])).toEqual([]);
    const zigzag = Array.from({ length: 120 }, (_, i) => ({ x: 100 + (i / 119) * 200, y: 100 + (Math.floor(i / 6) % 2 ? 1 : -1) * ((i % 6) * 5 - 12) }));
    expect(scribbledOver(zigzag, [tape]).size).toBe(0);
  });
});
