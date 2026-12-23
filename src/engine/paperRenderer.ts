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
  { id: 'checklist', label: 'Checklist' },
  { id: 'planner', label: 'Weekly planner' },
  { id: 'music', label: 'Music staves' },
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

const DAYS = ['Saturday', 'Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Notes'];
const PLANNER = { top: 84, side: 36, gap: 16, head: 34, line: 28 };

/** Eight boxes in two columns: the week from Saturday, then notes. */
export function plannerBoxes(width: number, height: number): { label: string; x: number; y: number; width: number; height: number }[] {
  const { top, side, gap } = PLANNER;
  const w = (width - side * 2 - gap) / 2;
  const h = (height - top - side - gap * 3) / 4;
  return DAYS.map((label, i) => ({ label, x: side + (i % 2) * (w + gap), y: top + Math.floor(i / 2) * (h + gap), width: w, height: h }));
}

const steps = (from: number, to: number, spacing: number): number[] => {
  const out: number[] = [];
  for (let v = from; v <= to + 0.01; v += spacing) out.push(v);
  return out;
};

export function paperRules(template: PaperTemplate, width: number, height: number): PaperRules | null {
  switch (template) {
    case 'blank':
    case 'music':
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
    case 'checklist':
      return { rows: steps(116, height - 28, 40), columns: [], spacing: 40 };
    case 'planner': {
      const { head, line } = PLANNER;
      const boxes = plannerBoxes(width, height).filter((_, i) => i % 2 === 0);
      return { rows: boxes.flatMap((b) => steps(b.y + head + line, b.y + b.height - 8, line)), columns: [], spacing: line };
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
  const hairline = Math.max(0.8, 1 / scale);
  ctx.lineWidth = hairline;
  if (template === 'music') {
    ctx.strokeStyle = ruleColor(tint, false);
    ctx.beginPath();
    for (let top = 90; top + 40 <= height - 36; top += 96) {
      for (let i = 0; i < 5; i++) {
        ctx.moveTo(44, top + i * 10);
        ctx.lineTo(width - 44, top + i * 10);
      }
    }
    ctx.stroke();
  }
  if (!rules) {
    ctx.restore();
    return;
  }

  if (template === 'checklist') {
    ctx.strokeStyle = ruleColor(tint, false);
    ctx.beginPath();
    for (const y of rules.rows) {
      ctx.moveTo(84, y);
      ctx.lineTo(width - 40, y);
    }
    ctx.stroke();
    ctx.strokeStyle = '#E79CB3';
    ctx.lineWidth = Math.max(1.6, hairline);
    ctx.beginPath();
    for (const y of rules.rows) ctx.roundRect(44, y - 23, 20, 20, 5);
    ctx.stroke();
    ctx.restore();
    return;
  }

  if (template === 'planner') {
    const boxes = plannerBoxes(width, height);
    ctx.strokeStyle = ruleColor(tint, true);
    ctx.beginPath();
    for (const y of rules.rows) {
      for (const b of boxes.slice(0, 2)) {
        ctx.moveTo(b.x + 14, y);
        ctx.lineTo(b.x + b.width - 14, y);
      }
    }
    ctx.stroke();
    ctx.strokeStyle = MARGIN;
    ctx.lineWidth = hairline * 1.6;
    ctx.beginPath();
    for (const b of boxes) ctx.roundRect(b.x, b.y, b.width, b.height, 12);
    ctx.stroke();
    ctx.fillStyle = '#A8647E';
    ctx.font = '700 14px Nunito, sans-serif';
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
    ctx.direction = 'ltr';
    for (const b of boxes) ctx.fillText(b.label, b.x + 14, b.y + 24);
    ctx.restore();
    return;
  }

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
