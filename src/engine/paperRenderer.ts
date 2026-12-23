import type { PaperTemplate, PaperTint } from '../types';

export const PAGE_WIDTH = 794;
export const PAGE_HEIGHT = 1123;

export const TEMPLATES: { id: PaperTemplate; label: string }[] = [
  { id: 'blank', label: 'Blank' },
  { id: 'narrow', label: 'Narrow ruled' },
  { id: 'wide', label: 'Wide ruled' },
  { id: 'grid', label: 'Square grid' },
  { id: 'dots', label: 'Dot grid' },
  { id: 'cornell', label: 'Cornell notes' },
];

export const TINTS: { id: PaperTint; label: string }[] = [
  { id: '#FFFFFF', label: 'Pure white' },
  { id: '#FFFDF7', label: 'Warm cream' },
  { id: '#FFF5F7', label: 'Blush pink' },
];

/** Where the printed rules sit, in page units. The Smart Script snapper reads this too. */
export interface PaperRules {
  /** Y of every line that writing can sit on. */
  rows: number[];
  /** X of every vertical grid line or dot column. */
  columns: number[];
  spacing: number;
}

export interface CornellLayout {
  headerY: number;
  cueX: number;
  summaryY: number;
}

/** Cornell regions, aligned to the ruling so the dividers fall on a line. */
export function cornellLayout(width: number, height: number): CornellLayout {
  const spacing = 30;
  const headerY = 96;
  const rowsBelow = Math.floor((height - headerY - 40) / spacing);
  return {
    headerY,
    cueX: Math.round(width * 0.27),
    summaryY: headerY + (rowsBelow - 5) * spacing,
  };
}

const steps = (from: number, to: number, spacing: number): number[] => {
  const out: number[] = [];
  for (let v = from; v <= to + 0.01; v += spacing) out.push(v);
  return out;
};

export function paperRules(template: PaperTemplate, width: number, height: number): PaperRules | null {
  switch (template) {
    case 'blank':
      return null;
    case 'narrow':
      return { rows: steps(96, height - 28, 26), columns: [], spacing: 26 };
    case 'wide':
      return { rows: steps(104, height - 28, 36), columns: [], spacing: 36 };
    case 'grid':
    case 'dots': {
      const spacing = 26;
      const startX = (width % spacing) / 2;
      const startY = (height % spacing) / 2;
      return { rows: steps(startY, height, spacing), columns: steps(startX, width, spacing), spacing };
    }
    case 'cornell': {
      const { headerY } = cornellLayout(width, height);
      return { rows: steps(headerY + 30, height - 40, 30), columns: [], spacing: 30 };
    }
  }
}

const RULE = '#D9C7DC';
const RULE_SOFT = '#E8DBEA';
const MARGIN = '#F3B6C6';

/** Line colour that stays visible, but quiet, on each paper tint. */
const ruleColor = (tint: PaperTint, soft: boolean): string =>
  tint === '#FFFDF7' ? (soft ? '#ECE2D3' : '#DFD2C0') : soft ? RULE_SOFT : RULE;

export interface PaperSpec {
  width: number;
  height: number;
  template: PaperTemplate;
  tint: PaperTint;
}

/**
 * Draws the paper in page units under the context's current transform. `scale` is device
 * pixels per page unit; hairlines use it to stay at least one device pixel wide.
 */
export function drawPaper(ctx: CanvasRenderingContext2D, page: PaperSpec, scale: number): void {
  const { width, height, template, tint } = page;
  ctx.save();
  ctx.fillStyle = tint;
  ctx.fillRect(0, 0, width, height);
  const rules = paperRules(template, width, height);
  if (!rules) {
    ctx.restore();
    return;
  }
  const hairline = Math.max(0.8, 1 / scale);
  ctx.lineWidth = hairline;

  if (template === 'dots') {
    ctx.fillStyle = tint === '#FFFDF7' ? '#CDBDA6' : '#C6B0CC';
    const r = Math.max(1.15, 0.75 / scale);
    ctx.beginPath();
    for (const y of rules.rows) {
      for (const x of rules.columns) {
        ctx.moveTo(x + r, y);
        ctx.arc(x, y, r, 0, Math.PI * 2);
      }
    }
    ctx.fill();
    ctx.restore();
    return;
  }

  ctx.strokeStyle = ruleColor(tint, template === 'grid');
  ctx.beginPath();
  if (template === 'cornell') {
    const { headerY, cueX, summaryY } = cornellLayout(width, height);
    for (const y of rules.rows) {
      if (Math.abs(y - summaryY) < 1) continue;
      ctx.moveTo(y < summaryY ? cueX + 14 : 36, y);
      ctx.lineTo(width - 36, y);
    }
    ctx.stroke();
    ctx.beginPath();
    ctx.strokeStyle = MARGIN;
    ctx.lineWidth = hairline * 1.8;
    ctx.moveTo(36, headerY);
    ctx.lineTo(width - 36, headerY);
    ctx.moveTo(cueX, headerY);
    ctx.lineTo(cueX, summaryY);
    ctx.moveTo(36, summaryY);
    ctx.lineTo(width - 36, summaryY);
    ctx.stroke();
    ctx.fillStyle = '#C08FA3';
    ctx.font = '600 11px Nunito, sans-serif';
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
    ctx.direction = 'ltr';
    ctx.fillText('Topic', 38, headerY - 12);
    ctx.fillText('Cues', 38, headerY + 18);
    ctx.fillText('Summary', 38, summaryY + 18);
    ctx.restore();
    return;
  }

  for (const y of rules.rows) {
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
  }
  for (const x of rules.columns) {
    ctx.moveTo(x, 0);
    ctx.lineTo(x, height);
  }
  ctx.stroke();
  if (template === 'narrow' || template === 'wide') {
    ctx.beginPath();
    ctx.strokeStyle = MARGIN;
    ctx.lineWidth = hairline * 1.4;
    ctx.moveTo(72, 0);
    ctx.lineTo(72, height);
    ctx.stroke();
  }
  ctx.restore();
}
