import type { TextBox, Vec } from '../types';

export interface FontChoice {
  id: string;
  label: string;
  /** CSS family stack. The second family covers the other script. */
  stack: string;
  lineHeight: number;
  script: 'latin' | 'arabic';
  sample: string;
}

export const FONTS: FontChoice[] = [
  { id: 'caveat', label: 'Caveat', stack: "'Caveat', 'Aref Ruqaa', cursive", lineHeight: 1.25, script: 'latin', sample: 'Lovely notes' },
  { id: 'patrick', label: 'Patrick Hand', stack: "'Patrick Hand', 'Tajawal', cursive", lineHeight: 1.35, script: 'latin', sample: 'Neat and clear' },
  { id: 'nunito', label: 'Nunito', stack: "'Nunito', 'Cairo', sans-serif", lineHeight: 1.4, script: 'latin', sample: 'Clean and round' },
  { id: 'quicksand', label: 'Quicksand', stack: "'Quicksand', 'Tajawal', sans-serif", lineHeight: 1.4, script: 'latin', sample: 'Light and airy' },
  { id: 'ruqaa', label: 'Aref Ruqaa', stack: "'Aref Ruqaa', 'Caveat', serif", lineHeight: 1.6, script: 'arabic', sample: 'خط الرقعة' },
  { id: 'amiri', label: 'Amiri', stack: "'Amiri', 'Patrick Hand', serif", lineHeight: 1.7, script: 'arabic', sample: 'خط أميري' },
  { id: 'cairo', label: 'Cairo', stack: "'Cairo', 'Nunito', sans-serif", lineHeight: 1.6, script: 'arabic', sample: 'خط القاهرة' },
  { id: 'tajawal', label: 'Tajawal', stack: "'Tajawal', 'Nunito', sans-serif", lineHeight: 1.5, script: 'arabic', sample: 'خط تجوال' },
];

export const fontFor = (id: string): FontChoice => FONTS.find((f) => f.id === id) ?? FONTS[0]!;

/** Direction of the first strongly directional character, as the Unicode bidi rules define it. */
export function detectDirection(text: string): 'rtl' | 'ltr' {
  const strong = /[A-Za-z\u00C0-\u024F\u0370-\u052F]|([\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF])/.exec(text);
  return strong?.[1] ? 'rtl' : 'ltr';
}

let measuring: CanvasRenderingContext2D | null = null;
function measureContext(): CanvasRenderingContext2D {
  measuring ??= document.createElement('canvas').getContext('2d')!;
  return measuring;
}

export const cssFont = (box: Pick<TextBox, 'font' | 'size'>): string => `${box.size}px ${fontFor(box.font).stack}`;

/** Breaks text to the box width: at spaces first, and inside a word only when it cannot fit. */
export function wrapText(text: string, width: number, measure: (s: string) => number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split('\n')) {
    let line = '';
    for (const token of paragraph.split(/(\s+)/)) {
      if (measure(line + token) <= width || token.trim() === '') {
        line += token;
        continue;
      }
      if (line.trim() !== '') {
        lines.push(line.trimEnd());
        line = '';
      }
      let word = token;
      while (measure(word) > width && word.length > 1) {
        let cut = word.length - 1;
        while (cut > 1 && measure(word.slice(0, cut)) > width) cut--;
        lines.push(word.slice(0, cut));
        word = word.slice(cut);
      }
      line = word;
    }
    lines.push(line.trimEnd());
  }
  return lines;
}

export interface TextLayout {
  lines: string[];
  lineHeight: number;
  height: number;
  direction: 'rtl' | 'ltr';
}

let layouts = new WeakMap<TextBox, TextLayout>();

export function layoutText(box: TextBox): TextLayout {
  const cached = layouts.get(box);
  if (cached) return cached;
  const ctx = measureContext();
  ctx.font = cssFont(box);
  const lines = wrapText(box.text, box.width, (s) => ctx.measureText(s).width);
  const lineHeight = box.size * fontFor(box.font).lineHeight;
  const layout: TextLayout = {
    lines,
    lineHeight,
    height: Math.max(1, lines.length) * lineHeight,
    direction: detectDirection(box.text),
  };
  layouts.set(box, layout);
  return layout;
}

export function textCenter(box: TextBox): Vec {
  return { x: box.x + box.width / 2, y: box.y + layoutText(box).height / 2 };
}

export function drawTextBox(ctx: CanvasRenderingContext2D, box: TextBox): void {
  if (!box.text) return;
  const { lines, lineHeight, height, direction } = layoutText(box);
  ctx.save();
  ctx.translate(box.x + box.width / 2, box.y + height / 2);
  ctx.rotate(box.rotation);
  ctx.translate(-box.width / 2, -height / 2);
  ctx.font = cssFont(box);
  ctx.fillStyle = box.color;
  ctx.direction = direction;
  ctx.textAlign = box.align;
  ctx.textBaseline = 'alphabetic';
  const metrics = ctx.measureText('Hg');
  const ascent = metrics.fontBoundingBoxAscent;
  const descent = metrics.fontBoundingBoxDescent;
  // Same baseline a browser uses for a line box, so editing and resting text line up.
  const baseline = (lineHeight - ascent - descent) / 2 + ascent;
  const atStart = direction === 'rtl' ? box.width : 0;
  const x = box.align === 'center' ? box.width / 2 : box.align === 'start' ? atStart : box.width - atStart;
  lines.forEach((line, i) => ctx.fillText(line, x, i * lineHeight + baseline));
  ctx.restore();
}

const requested = new Set<string>();

/**
 * Loads the web fonts a set of text boxes needs. Safari never fetches a font just because a
 * canvas asks for it, so this has to be explicit. Resolves to true when new fonts arrived and
 * the page needs repainting. Never rejects: offline falls back to system fonts.
 */
export async function loadFontsFor(boxes: readonly TextBox[]): Promise<boolean> {
  const jobs = boxes.flatMap((box) => {
    const key = `${box.font}/${detectDirection(box.text)}`;
    if (requested.has(key)) return [];
    requested.add(key);
    return [document.fonts.load(cssFont({ font: box.font, size: 20 }), box.text || 'a').catch(() => {
      requested.delete(key);
      return [];
    })];
  });
  const loaded = (await Promise.all(jobs)).some((faces) => faces.length > 0);
  // Anything measured with a fallback font has to be measured again.
  if (loaded) layouts = new WeakMap();
  return loaded;
}
