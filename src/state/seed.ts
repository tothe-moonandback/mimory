/** The welcome notebook Mariam sees the first time she opens the app. */
import { smoothStroke } from '../engine/smartScript';
import { recognizeShape, shapeStroke } from '../engine/autoShape';
import { PAGE_HEIGHT, PAGE_WIDTH } from '../engine/paperRenderer';
import { rotatePoint } from '../engine/strokeGeometry';
import { newId } from '../lib/id';
import { putNotebook, putPages } from '../storage/db';
import type { ID, Notebook, Page, PageContent, Sticker, Stroke, TextBox, Vec } from '../types';

/**
 * Pen paths for the few letters the welcome note uses. The baseline is y = 0 and small
 * letters are 1 unit tall; the smoothing engine turns these key points into real ink.
 */
const GLYPHS: Record<string, { advance: number; paths: [number, number][][] }> = {
  M: { advance: 1.4, paths: [[[0.05, 0], [0.1, -0.9], [0.16, -1.75], [0.36, -1.15], [0.58, -0.5], [0.8, -1.15], [1.02, -1.78], [1.08, -0.9], [1.16, 0]]] },
  h: { advance: 0.98, paths: [[[0.12, -1.9], [0.11, -1], [0.1, 0], [0.16, -0.55], [0.4, -0.95], [0.66, -0.8], [0.7, -0.4], [0.76, 0]]] },
  e: { advance: 0.86, paths: [[[0.05, -0.48], [0.4, -0.52], [0.66, -0.66], [0.52, -0.96], [0.26, -0.96], [0.06, -0.62], [0.1, -0.22], [0.34, 0], [0.7, -0.18]]] },
  l: { advance: 0.48, paths: [[[0.15, -1.9], [0.13, -1], [0.15, -0.2], [0.32, 0]]] },
  o: { advance: 0.92, paths: [[[0.42, -0.98], [0.14, -0.8], [0.05, -0.42], [0.24, -0.02], [0.54, -0.06], [0.7, -0.46], [0.58, -0.88], [0.36, -0.98]]] },
  m: { advance: 1.24, paths: [[[0.08, -0.95], [0.1, -0.45], [0.1, 0], [0.15, -0.55], [0.32, -0.94], [0.49, -0.8], [0.52, -0.4], [0.53, 0], [0.58, -0.55], [0.76, -0.94], [0.94, -0.8], [0.97, -0.4], [1.03, 0]]] },
  a: { advance: 0.98, paths: [[[0.66, -0.82], [0.4, -0.98], [0.12, -0.72], [0.07, -0.28], [0.28, 0], [0.54, -0.24], [0.66, -0.8], [0.66, -0.28], [0.82, 0]]] },
  r: { advance: 0.7, paths: [[[0.1, -0.95], [0.12, -0.45], [0.12, 0], [0.17, -0.55], [0.34, -0.88], [0.58, -0.9]]] },
  i: { advance: 0.42, paths: [[[0.12, -0.95], [0.11, -0.35], [0.24, 0]], [[0.13, -1.42], [0.16, -1.4]]] },
  k: { advance: 0.8, paths: [[[0.12, -1.9], [0.11, -1], [0.1, 0]], [[0.6, -0.95], [0.36, -0.66], [0.14, -0.42], [0.38, -0.24], [0.68, 0]]] },
  n: { advance: 0.92, paths: [[[0.08, -0.95], [0.1, -0.45], [0.1, 0], [0.15, -0.55], [0.36, -0.95], [0.6, -0.8], [0.64, -0.38], [0.72, 0]]] },
  t: { advance: 0.66, paths: [[[0.26, -1.55], [0.23, -0.7], [0.27, -0.14], [0.5, -0.02]], [[0.0, -1.02], [0.26, -1.04], [0.52, -1.06]]] },
};

interface Writing {
  text: string;
  x: number;
  baseline: number;
  size: number;
  color: string;
  width: number;
  /** Overall tilt in degrees and per-letter bounce in units of letter height. */
  tilt?: number;
  bounce?: number;
}

function handwrite({ text, x, baseline, size, color, width, tilt = 0, bounce = 0 }: Writing): Stroke[] {
  const out: Stroke[] = [];
  const origin = { x, y: baseline };
  let pen = x;
  [...text].forEach((char, index) => {
    const glyph = GLYPHS[char];
    if (!glyph) {
      pen += size * 0.75;
      return;
    }
    const hop = Math.sin(index * 2.4) * bounce * size;
    for (const path of glyph.paths) {
      const keys = path.map(([gx, gy], i) => {
        const at = rotatePoint({ x: pen + gx * size, y: baseline + gy * size + hop }, origin, (tilt * Math.PI) / 180);
        // Press harder on downstrokes, as a hand does.
        const down = i > 0 && gy > path[i - 1]![1];
        return { x: at.x, y: at.y, p: down ? 0.68 : 0.42 };
      });
      out.push({ id: newId(), tool: 'fountain', color, size: width, flatness: 0.2, points: smoothStroke(keys, 20) });
    }
    pen += glyph.advance * size;
  });
  return out;
}

function shape(points: Vec[], color: string, size: number): Stroke[] {
  const found = recognizeShape(points);
  return found ? [shapeStroke(found, { id: newId(), tool: 'ballpoint', color, size })] : [];
}

const ellipse = (cx: number, cy: number, rx: number, ry: number): Vec[] =>
  Array.from({ length: 40 }, (_, i) => ({ x: cx + Math.cos((i / 39) * 2 * Math.PI) * rx, y: cy + Math.sin((i / 39) * 2 * Math.PI) * ry }));

const text = (t: Pick<TextBox, 'x' | 'y' | 'width' | 'text'> & Partial<TextBox>): TextBox => ({
  id: newId(),
  font: 'patrick',
  size: 21,
  color: '#332B30',
  align: 'start',
  rotation: 0,
  ...t,
});

const sticker = (source: string, x: number, y: number, width: number, height: number, degrees = 0): Sticker => ({
  id: newId(),
  source,
  x,
  y,
  width,
  height,
  rotation: (degrees * Math.PI) / 180,
});

function firstPage(): PageContent {
  const highlight: Stroke = {
    id: newId(),
    tool: 'highlighter',
    color: '#FFD84D',
    size: 20,
    tip: 'chisel',
    points: [{ x: 92, y: 413, p: 0.5 }, { x: 344, y: 413, p: 0.5 }],
    shape: { type: 'line', smooth: false, closed: false },
  };
  return {
    stickers: [
      sticker('washi-gingham', 397, 60, 520, 40, -1),
      sticker('sun-crest', 652, 178, 132, 132, 8),
      sticker('bow-pink', 122, 158, 104, 78, -10),
      sticker('badge-ashtar', 610, 1010, 210, 84, -4),
      sticker('blossom-branch', 128, 1010, 128, 128, 0),
    ],
    strokes: [
      ...handwrite({ text: 'hello Mariam', x: 192, baseline: 211, size: 32, color: '#D9577E', width: 4, bounce: 0.03 }),
      highlight,
      ...handwrite({ text: 'make me neat', x: 118, baseline: 548, size: 23, color: '#332B30', width: 3.2, tilt: 5, bounce: 0.16 }),
      ...shape(ellipse(180, 780, 52, 52), '#B794F4', 2.6),
      ...shape([{ x: 292, y: 730 }, { x: 402, y: 730 }, { x: 402, y: 826 }, { x: 292, y: 826 }, { x: 292, y: 733 }], '#F0A92E', 2.6),
      ...shape([{ x: 508, y: 728 }, { x: 566, y: 828 }, { x: 450, y: 828 }, { x: 506, y: 731 }], '#D9577E', 2.6),
      ...shape([{ x: 612, y: 800 }, { x: 700, y: 756 }, { x: 676, y: 752 }, { x: 700, y: 756 }, { x: 688, y: 780 }], '#332B30', 2.6),
    ],
    texts: [
      text({ x: 196, y: 246, width: 520, text: 'This notebook is yours. Write, doodle, and make it messy.', size: 23, color: '#7A5B69' }),
      text({ x: 92, y: 396, width: 330, text: '1. Make messy writing neat', size: 25 }),
      text({ x: 92, y: 436, width: 600, text: 'Tap Beautify in the toolbar and watch this crooked line straighten up:' }),
      text({ x: 92, y: 640, width: 600, text: '2. Draw perfect shapes', size: 25 }),
      text({ x: 92, y: 676, width: 610, text: 'Draw a shape and keep the pencil still for half a second. It snaps into place.' }),
      text({ x: 92, y: 872, width: 610, text: '3. Circle anything with the lasso to move, recolour or tidy just that part.', size: 21 }),
    ],
  };
}

/** Adds the sample notebook and returns its id. */
export async function seedWelcome(): Promise<ID> {
  const now = Date.now();
  const id = newId();
  const base = { notebookId: id, width: PAGE_WIDTH, height: PAGE_HEIGHT, updatedAt: now };
  const pages: Page[] = [
    { ...base, id: newId(), template: 'wide', tint: '#FFFDF7', content: firstPage() },
    { ...base, id: newId(), template: 'cornell', tint: '#FFF5F7', content: { strokes: [], texts: [], stickers: [sticker('badge-tip', 118, 56, 118, 56, -5)] } },
    { ...base, id: newId(), template: 'dots', tint: '#FFFFFF', content: { strokes: [], texts: [], stickers: [] } },
  ];
  const notebook: Notebook = {
    id,
    title: 'Welcome Mariam ✨',
    folderId: null,
    cover: 'sun',
    color: '#F9A8C4',
    favorite: true,
    pageIds: pages.map((p) => p.id),
    lastPage: 0,
    template: 'wide',
    tint: '#FFFDF7',
    createdAt: now,
    updatedAt: now,
  };
  await putPages(pages);
  await putNotebook(notebook);
  return id;
}
