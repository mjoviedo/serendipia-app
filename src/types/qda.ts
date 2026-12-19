export type SyncStatus = 'synced' | 'modified' | 'deleted';

export type SourceType =
  | 'txt'
  | 'md'
  | 'pdf'
  | 'docx'
  | 'web'
  | 'audio'
  | 'video'
  | 'youtube'
  | 'image';

export type MemoTargetType = 'project' | 'source' | 'quotation' | 'code';

export interface BaseEntity {
  id: string;
  createdAt: string;
  updatedAt: string;
  syncStatus: SyncStatus;
}

export interface Project extends BaseEntity {
  name: string;
  description: string;
  githubPath?: string;
  lastSyncSha?: string;
}

export interface SourceFolder extends BaseEntity {
  projectId: string;
  name: string;
  parentId?: string;
  order?: number;
}

export interface WebSourceMetadata {
  canonicalUrl?: string;
  siteName?: string;
  author?: string;
  publishedAt?: string;
  capturedAt?: string;
  excerpt?: string;
  imageUrl?: string;
}

export interface Source extends BaseEntity {
  projectId: string;
  title: string;
  type: SourceType;
  content: string;
  url?: string;
  webMeta?: WebSourceMetadata;
  fileSize: number;
  syncable: boolean;
  folderId?: string;
  order?: number;
}

export interface TextLocation {
  startOffset: number;
  endOffset: number;
}

export interface PdfRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PdfLocation {
  page: number;
  rects: PdfRect[];
}

export interface MediaLocation {
  startTime: number;
  endTime: number;
}

export interface ImageLocation {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type QuotationLocation =
  | TextLocation
  | PdfLocation
  | MediaLocation
  | ImageLocation;

export function isPdfLocation(loc: QuotationLocation): loc is PdfLocation {
  return (
    typeof loc === 'object' &&
    loc !== null &&
    'page' in loc &&
    typeof (loc as PdfLocation).page === 'number' &&
    'rects' in loc &&
    Array.isArray((loc as PdfLocation).rects)
  );
}

export function isTextLocation(loc: QuotationLocation): loc is TextLocation {
  return (
    typeof loc === 'object' &&
    loc !== null &&
    'startOffset' in loc &&
    'endOffset' in loc
  );
}

export function isMediaLocation(loc: QuotationLocation): loc is MediaLocation {
  return (
    typeof loc === 'object' &&
    loc !== null &&
    'startTime' in loc &&
    typeof (loc as MediaLocation).startTime === 'number' &&
    'endTime' in loc &&
    typeof (loc as MediaLocation).endTime === 'number'
  );
}

export function isImageLocation(loc: QuotationLocation): loc is ImageLocation {
  return (
    typeof loc === 'object' &&
    loc !== null &&
    'x' in loc &&
    typeof (loc as ImageLocation).x === 'number' &&
    'y' in loc &&
    typeof (loc as ImageLocation).y === 'number' &&
    'width' in loc &&
    typeof (loc as ImageLocation).width === 'number' &&
    'height' in loc &&
    typeof (loc as ImageLocation).height === 'number' &&
    !('page' in loc)
  );
}

export interface Quotation extends BaseEntity {
  projectId: string;
  sourceId: string;
  selectedText: string;
  color: HighlightColorId;
  location: QuotationLocation;
}

export interface Code extends BaseEntity {
  projectId: string;
  name: string;
  color: string;
  description: string;
  parentId?: string;
}

export interface QuotationCode extends BaseEntity {
  projectId: string;
  quotationId: string;
  codeId: string;
}

export interface Memo extends BaseEntity {
  projectId: string;
  targetType: MemoTargetType;
  targetId: string;
  title?: string;
  content: string;
}

export interface GraphNode extends BaseEntity {
  projectId: string;
  referenceType: 'code' | 'quotation' | 'memo';
  referenceId: string;
  label: string;
  x: number;
  y: number;
  color: string;
}

export interface GraphEdge extends BaseEntity {
  projectId: string;
  sourceNodeId: string;
  targetNodeId: string;
  sourceHandle?: string;
  targetHandle?: string;
  relationLabel: string;
}

export interface DraftFolder extends BaseEntity {
  projectId: string;
  name: string;
  parentId?: string;
  order?: number;
}

export interface Draft extends BaseEntity {
  projectId: string;
  title: string;
  markdownContent: string;
  folderId?: string;
  order?: number;
}

export type HighlightColorId =
  | 'amber'
  | 'emerald'
  | 'sky'
  | 'rose'
  | 'violet'
  | 'orange';

export interface HighlightColorOption {
  id: HighlightColorId;
  label: string;
  bgClass: string;
  bgActiveClass: string;
  swatchHex: string;
  underlineHex: string;
}

export const HIGHLIGHT_COLORS: HighlightColorOption[] = [
  {
    id: 'amber',
    label: 'Ámbar',
    bgClass: 'bg-amber-200/75 hover:bg-amber-200 dark:bg-amber-300/90 dark:hover:bg-amber-300',
    bgActiveClass: 'bg-amber-300/90 dark:bg-amber-300 ring-2 ring-amber-600/60 dark:ring-amber-400',
    swatchHex: '#FDE68A',
    underlineHex: '#D97706',
  },
  {
    id: 'emerald',
    label: 'Esmeralda',
    bgClass: 'bg-emerald-200/75 hover:bg-emerald-200 dark:bg-emerald-300/90 dark:hover:bg-emerald-300',
    bgActiveClass: 'bg-emerald-300/90 dark:bg-emerald-300 ring-2 ring-emerald-600/60 dark:ring-emerald-400',
    swatchHex: '#A7F3D0',
    underlineHex: '#059669',
  },
  {
    id: 'sky',
    label: 'Cielo',
    bgClass: 'bg-sky-200/75 hover:bg-sky-200 dark:bg-sky-300/90 dark:hover:bg-sky-300',
    bgActiveClass: 'bg-sky-300/90 dark:bg-sky-300 ring-2 ring-sky-600/60 dark:ring-sky-400',
    swatchHex: '#BAE6FD',
    underlineHex: '#0284C7',
  },
  {
    id: 'rose',
    label: 'Rosa',
    bgClass: 'bg-rose-200/75 hover:bg-rose-200 dark:bg-rose-300/90 dark:hover:bg-rose-300',
    bgActiveClass: 'bg-rose-300/90 dark:bg-rose-300 ring-2 ring-rose-600/60 dark:ring-rose-400',
    swatchHex: '#FECDD3',
    underlineHex: '#E11D48',
  },
  {
    id: 'violet',
    label: 'Lavanda',
    bgClass: 'bg-violet-200/75 hover:bg-violet-200 dark:bg-violet-300/90 dark:hover:bg-violet-300',
    bgActiveClass: 'bg-violet-300/90 dark:bg-violet-300 ring-2 ring-violet-600/60 dark:ring-violet-400',
    swatchHex: '#DDD6FE',
    underlineHex: '#7C3AED',
  },
  {
    id: 'orange',
    label: 'Naranja',
    bgClass: 'bg-orange-200/75 hover:bg-orange-200 dark:bg-orange-300/90 dark:hover:bg-orange-300',
    bgActiveClass: 'bg-orange-300/90 dark:bg-orange-300 ring-2 ring-orange-600/60 dark:ring-orange-400',
    swatchHex: '#FED7AA',
    underlineHex: '#EA580C',
  },
];

export const CODE_SWATCH_COLORS: string[] = [
  '#2563EB', // Azul
  '#059669', // Esmeralda
  '#D97706', // Ámbar
  '#DC2626', // Rojo
  '#7C3AED', // Violeta
  '#0891B2', // Cian
  '#DB2777', // Magenta
  '#475569', // Pizarra
];

export function getHighlightColorOption(colorId: string): HighlightColorOption {
  return (
    HIGHLIGHT_COLORS.find((c) => c.id === colorId) ?? HIGHLIGHT_COLORS[0]
  );
}
