/** Core data model for Digital Notes. Everything stored locally in IndexedDB is plain JSON. */

export type PenStyle = 'ballpoint' | 'fountain' | 'pencil' | 'brush' | 'wavy' | 'dotted';
export type ToolId =
  | 'pen' | 'highlighter' | 'eraser' | 'lasso' | 'text' | 'sticky' | 'image'
  | 'line' | 'arrow' | 'rect' | 'ellipse' | 'triangle' | 'diamond'
  | 'measure' | 'laser' | 'hand';
export type EraserMode = 'stroke' | 'partial';
export type PaperType =
  | 'blank' | 'ruled' | 'grid' | 'dots' | 'cornell' | 'planner' | 'music' | 'isometric' | 'checklist';
export type PageSizeId = 'a4' | 'a5' | 'letter' | 'square';
export type Orientation = 'portrait' | 'landscape';
export type TextFont = 'sans' | 'serif' | 'hand' | 'mono' | 'arabic';
export type TextAlign = 'left' | 'center' | 'right';

/** [x, y, pressure(0..1)] */
export type Pt = [number, number, number];

export interface BaseEl {
  id: string;
  opacity?: number; // 0..1
  locked?: boolean;
  rotation?: number; // degrees, clockwise, around element center
}

export interface StrokeEl extends BaseEl {
  kind: 'stroke';
  tool: PenStyle | 'highlighter';
  color: string;
  size: number;
  points: Pt[];
  pressure: boolean;
  smoothing?: number;
}

export type ShapeKind = 'line' | 'arrow' | 'rect' | 'ellipse' | 'triangle' | 'diamond';

export interface ShapeEl extends BaseEl {
  kind: 'shape';
  shape: ShapeKind;
  color: string;
  size: number;
  fill: string | null;
  x1: number; y1: number; x2: number; y2: number;
}

export interface TextEl extends BaseEl {
  kind: 'text';
  x: number; y: number; w: number;
  text: string;
  color: string;
  fontSize: number;
  font: TextFont;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  align: TextAlign;
}

export interface ImageEl extends BaseEl {
  kind: 'image';
  /** Preferred: binary asset in IndexedDB. */
  assetId?: string;
  /** Legacy imports may carry a data URL. */
  src?: string;
  x: number; y: number; w: number; h: number;
  rotation: number;
  radius?: number;
}

export interface StickyEl extends BaseEl {
  kind: 'sticky';
  x: number; y: number; w: number; h: number;
  text: string;
  fill: string;
  color: string;
  fontSize: number;
  rotation?: number;
}

export interface MeasureEl extends BaseEl {
  kind: 'measure';
  x1: number; y1: number; x2: number; y2: number;
  color: string;
  size: number;
  unit: 'cm' | 'in';
}

export interface LinkEl extends BaseEl {
  kind: 'link';
  x: number; y: number; w: number; h: number;
  title: string;
  url: string;
  rotation?: number;
}

export type El = StrokeEl | ShapeEl | TextEl | ImageEl | StickyEl | MeasureEl | LinkEl;

export interface PdfRef {
  assetId: string;
  pageIndex: number; // zero based
  pageCount?: number;
}

export interface AudioNote {
  id: string;
  name: string;
  assetId?: string;
  /** Legacy data URLs. */
  src?: string;
  duration: number; // seconds
  createdAt: number;
}

export interface Page {
  id: string;
  paper: PaperType;
  w: number;
  h: number;
  /** Legacy raster background (data URL). */
  bg?: string;
  /** Binary background asset (image import). */
  bgAsset?: string;
  pdf?: PdfRef;
  pdfText?: string;
  elements: El[];
  audio: AudioNote[];
  createdAt: number;
}

export interface Attachment {
  id: string;
  kind: 'link' | 'note';
  title: string;
  url?: string;
  text?: string;
  createdAt: number;
}

export interface Flashcard {
  id: string;
  front: string;
  back: string;
  known?: boolean;
  createdAt: number;
}

export interface CloudMeta {
  rev: number; // last known server revision
  baseUpdatedAt: number; // notebook.updatedAt at last sync
  syncedAt: number;
  ownerId?: string;
  role?: 'owner' | 'editor' | 'viewer';
  conflict?: boolean;
  shared?: boolean;
}

export interface Notebook {
  id: string;
  name: string;
  color: string;
  coverPattern?: CoverPattern;
  cover?: string; // legacy data URL
  coverAsset?: string;
  folderId: string | null;
  favorite: boolean;
  deletedAt: number | null;
  pages: Page[];
  defaultPaper: PaperType;
  defaultSize: PageSizeId;
  attachments: Attachment[];
  cards: Flashcard[];
  createdAt: number;
  updatedAt: number;
  openedAt: number;
  cloud?: CloudMeta;
  /** True while local-only edits have not been pushed. */
  dirty?: boolean;
}

export type CoverPattern = 'plain' | 'dots' | 'lines' | 'grid' | 'waves' | 'diagonal';

export interface Folder {
  id: string;
  name: string;
  createdAt: number;
}

export interface AssetRecord {
  id: string;
  blob: Blob;
  mime: string;
  name: string;
  size: number;
  createdAt: number;
  /** Notebook id this asset has been uploaded under in cloud storage, if any. */
  remoteNotebook?: string;
}

export type Language = 'en' | 'ar';
export type ThemeMode = 'system' | 'light' | 'dark';
export type LibraryView = 'all' | 'recent' | 'favorites' | 'trash' | 'shared' | `folder:${string}`;

export interface Settings {
  language: Language;
  theme: ThemeMode;
  viewMode: 'grid' | 'list';
  sort: 'recent' | 'name' | 'created';
  defaultPaper: PaperType;
  defaultSize: PageSizeId;
  autoSync: boolean;
}

export interface RuntimeConfig {
  supabaseUrl: string;
  supabaseAnonKey: string;
  aiEnabled: boolean;
  appVersion: string;
}

export interface SearchHit {
  notebookId: string;
  pageIndex: number;
  kind: 'text' | 'sticky' | 'pdf' | 'link' | 'card' | 'attachment' | 'audio' | 'title';
  snippet: string;
}

export interface ToastMessage {
  id: string;
  kind: 'info' | 'success' | 'error';
  text: string;
}
