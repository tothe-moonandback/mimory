export type ID = string;

/** One ink sample in page units. `p` is pressure from 0 to 1. */
export interface InkPoint {
  x: number;
  y: number;
  p: number;
}

/** A raw digitizer sample, before any smoothing. */
export interface RawSample extends InkPoint {
  /** High-resolution timestamp in milliseconds. */
  t: number;
  tiltX: number;
  tiltY: number;
}

export interface Vec {
  x: number;
  y: number;
}

export interface Box {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export type InkTool = 'fountain' | 'ballpoint' | 'highlighter';
export type ToolId = InkTool | 'eraser' | 'shape' | 'tape' | 'lasso' | 'text' | 'laser' | 'hand';
export type ShapeType = 'line' | 'arrow' | 'circle' | 'ellipse' | 'rectangle' | 'triangle';
export type HighlighterTip = 'chisel' | 'round';

/** Set on strokes that hold exact geometry rather than freehand ink. */
export interface ShapeInfo {
  type: ShapeType;
  /** Curved outline (circle or ellipse) rather than straight edges. */
  smooth: boolean;
  closed: boolean;
}

export interface Stroke {
  id: ID;
  tool: InkTool | 'tape';
  color: string;
  /** Nominal width in page units. */
  size: number;
  points: InkPoint[];
  /** Broad-nib feel, 0 (round tip) to 1 (flat calligraphy tip). Fountain pen only. */
  flatness?: number;
  tip?: HighlighterTip;
  shape?: ShapeInfo;
  /** True where the precision eraser cut the stroke, so that end is not tapered. */
  cutStart?: boolean;
  cutEnd?: boolean;
  /** Tape only: lifted, so what it covers can be read. */
  peeled?: boolean;
}

export type TextAlign = 'start' | 'center' | 'end';

export interface TextBox {
  id: ID;
  x: number;
  y: number;
  width: number;
  text: string;
  font: string;
  size: number;
  color: string;
  align: TextAlign;
  rotation: number;
}

export interface Sticker {
  id: ID;
  /** Built-in artwork id, or `asset:<id>` for an uploaded image. */
  source: string;
  /** Centre of the sticker, in page units. */
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
}

export type PaperTemplate = 'blank' | 'narrow' | 'wide' | 'grid' | 'dots' | 'cornell' | 'checklist' | 'planner' | 'music';
export type PaperTint = '#FFFFFF' | '#FFFDF7' | '#FFF5F7';

/** Everything on a page that undo and redo cover. Treated as immutable. */
export interface PageContent {
  strokes: Stroke[];
  texts: TextBox[];
  stickers: Sticker[];
}

export interface Page {
  id: ID;
  notebookId: ID;
  width: number;
  height: number;
  template: PaperTemplate;
  tint: PaperTint;
  /** Imported PDF page shown behind the ink. */
  pdf?: { assetId: ID; pageIndex: number };
  /** Set while the page is bookmarked. Holds the bookmark's name, which may be empty. */
  bookmark?: string;
  content: PageContent;
  updatedAt: number;
}

export type CoverId = 'ribbon' | 'sun' | 'gingham' | 'florals' | 'lavender' | 'cream' | 'lantern' | 'hearts';

export interface Flashcard {
  id: ID;
  front: string;
  back: string;
  /** How many times in a row it was known, which sets the wait before it is asked again. */
  level: number;
  due: number;
}

export interface Notebook {
  id: ID;
  title: string;
  folderId: ID | null;
  cover: CoverId;
  /** Accent colour for the spine and label. */
  color: string;
  favorite: boolean;
  pageIds: ID[];
  lastPage: number;
  template: PaperTemplate;
  tint: PaperTint;
  cards?: Flashcard[];
  /** When it was put in the trash. It stays there until it is restored or deleted for good. */
  trashedAt?: number;
  createdAt: number;
  updatedAt: number;
}

export interface Folder {
  id: ID;
  title: string;
  color: string;
  favorite: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface Asset {
  id: ID;
  kind: 'image' | 'pdf';
  name: string;
  mime: string;
  data: ArrayBuffer;
  width?: number;
  height?: number;
  createdAt: number;
}

export type RecordKind = 'folders' | 'notebooks' | 'pages' | 'assets';

/** Remembers a deletion so another device can apply it when it syncs. */
export interface Tombstone {
  id: ID;
  kind: RecordKind;
  deletedAt: number;
}

export interface Selection {
  strokeIds: ID[];
  textIds: ID[];
  stickerIds: ID[];
}

export interface PenSettings {
  color: string;
  size: number;
}

export interface ToolSettings {
  fountain: PenSettings & { flatness: number };
  ballpoint: PenSettings;
  highlighter: PenSettings & { tip: HighlighterTip };
  shape: PenSettings;
  tape: PenSettings;
  laser: { color: string };
  eraser: { mode: 'stroke' | 'precision'; size: number };
  text: { font: string; size: number; color: string; align: TextAlign };
  /** Smart Script smoothing strength, 0 to 100. */
  smoothing: number;
  palmRejection: boolean;
  holdToSnap: boolean;
  scribbleToErase: boolean;
}

export type AiProvider = 'gemini' | 'openai';

export interface AiSettings {
  provider: AiProvider;
  geminiKey: string;
  geminiModel: string;
  openaiKey: string;
  openaiModel: string;
}
