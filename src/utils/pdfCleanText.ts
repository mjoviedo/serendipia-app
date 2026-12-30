export interface PdfExtractedLine {
  text: string;
  /** Normalized horizontal start [0..1] */
  x: number;
  /** Normalized vertical top [0..1] */
  y: number;
  /** Dominant weighted font height in PDF user-space units */
  fontSize: number;
}

export interface PdfRawPageLines {
  pageNumber: number;
  lines: PdfExtractedLine[];
}

export interface PdfCleanBlock {
  id: string;
  kind: 'heading' | 'paragraph' | 'list-item';
  level?: 2 | 3;
  text: string;
}

export interface PdfCleanPage {
  pageNumber: number;
  blocks: PdfCleanBlock[];
  removedMarginLines: number;
}

export interface PdfCleanDocument {
  pages: PdfCleanPage[];
  bodyFontSize: number;
  detectedMarginLines: number;
  totalWords: number;
  hasExtractableText: boolean;
}

export interface PdfRawTextItem {
  str: string;
  transform: number[];
  width: number;
  height: number;
  hasEOL: boolean;
}

const LIGATURE_MAP: Record<string, string> = {
  '\uFB00': 'ff',
  '\uFB01': 'fi',
  '\uFB02': 'fl',
  '\uFB03': 'ffi',
  '\uFB04': 'ffl',
  '\uFB05': 'ft',
  '\uFB06': 'st',
};

export function normalizePdfGlyphText(raw: string): string {
  return raw
    .replace(/[\uFB00-\uFB06]/g, (ch) => LIGATURE_MAP[ch] ?? ch)
    .replace(/\u00AD/g, '') // soft hyphen
    .replace(/[\u200B-\u200D\uFEFF]/g, '') // zero-width characters
    .replace(/\u00A0/g, ' '); // NBSP
}

function collapseSpaces(text: string): string {
  return text.replace(/[ \t\f\v]+/g, ' ').trim();
}

function getItemFontSize(item: PdfRawTextItem): number {
  const scaleY = Math.hypot(item.transform[2] ?? 0, item.transform[3] ?? 0);
  const scaleX = Math.hypot(item.transform[0] ?? 0, item.transform[1] ?? 0);
  if (item.height > 0) return item.height;
  if (scaleY > 0) return scaleY;
  if (scaleX > 0) return scaleX;
  return 11;
}

/**
 * Groups PDF.js text items from a single page into visual reading lines with
 * normalized coordinates and weighted dominant font size.
 */
export function extractStructuredLinesFromPdfItems(
  rawItems: PdfRawTextItem[],
  viewport: {
    width: number;
    height: number;
    convertToViewportPoint: (x: number, y: number) => number[];
  }
): PdfExtractedLine[] {
  interface PositionedPiece {
    text: string;
    x: number; // px in scale=1 viewport
    y: number; // px from top in scale=1 viewport
    right: number;
    fontSize: number;
    hasEOL: boolean;
  }

  const pieces: PositionedPiece[] = [];
  for (const item of rawItems) {
    const cleaned = normalizePdfGlyphText(item.str || '');
    if (!cleaned.trim() && !item.hasEOL) continue;

    const fontSize = getItemFontSize(item);
    const tx = item.transform[4] ?? 0;
    const ty = item.transform[5] ?? 0;
    const p1 = viewport.convertToViewportPoint(tx, ty);
    const p2 = viewport.convertToViewportPoint(tx + Math.max(0, item.width || 0), ty);
    const left = Math.min(p1[0], p2[0]);
    const right = Math.max(p1[0], p2[0]);

    pieces.push({
      text: cleaned,
      x: left,
      y: p1[1],
      right,
      fontSize,
      hasEOL: Boolean(item.hasEOL),
    });
  }

  if (pieces.length === 0) return [];

  // Group pieces into visual lines by baseline Y proximity
  const linesRaw: PositionedPiece[][] = [];
  let currentLine: PositionedPiece[] = [];

  const flushLine = () => {
    if (currentLine.length > 0) {
      linesRaw.push(currentLine);
      currentLine = [];
    }
  };

  for (const piece of pieces) {
    if (!piece.text.trim()) {
      if (piece.hasEOL) flushLine();
      continue;
    }
    if (currentLine.length === 0) {
      currentLine.push(piece);
    } else {
      const ref = currentLine[currentLine.length - 1];
      const tol = Math.max(3, Math.min(ref.fontSize, piece.fontSize) * 0.45);
      if (Math.abs(piece.y - ref.y) <= tol) {
        currentLine.push(piece);
      } else {
        flushLine();
        currentLine.push(piece);
      }
    }
    if (piece.hasEOL) {
      flushLine();
    }
  }
  flushLine();

  const result: PdfExtractedLine[] = [];
  const vpW = Math.max(1, viewport.width);
  const vpH = Math.max(1, viewport.height);

  for (const group of linesRaw) {
    // Keep horizontal reading order within the same line
    group.sort((a, b) => a.x - b.x);

    let text = '';
    const fontWeightMap = new Map<number, number>();
    let totalWeight = 0;
    let avgY = 0;

    for (let i = 0; i < group.length; i++) {
      const p = group[i];
      if (i > 0) {
        const prev = group[i - 1];
        const gap = p.x - prev.right;
        const minSpaceGap = Math.max(1.5, Math.min(prev.fontSize, p.fontSize) * 0.16);
        if (
          gap > minSpaceGap &&
          !/\s$/.test(text) &&
          !/^\s/.test(p.text)
        ) {
          text += ' ';
        }
      }
      text += p.text;

      const weight = p.text.replace(/\s+/g, '').length;
      if (weight > 0) {
        const roundedSize = Math.round(p.fontSize * 2) / 2;
        fontWeightMap.set(roundedSize, (fontWeightMap.get(roundedSize) ?? 0) + weight);
        avgY += p.y * weight;
        totalWeight += weight;
      }
    }

    const collapsed = collapseSpaces(text);
    if (!collapsed) continue;

    let dominantFontSize = group[0].fontSize;
    let bestWeight = -1;
    for (const [size, w] of fontWeightMap.entries()) {
      if (w > bestWeight) {
        bestWeight = w;
        dominantFontSize = size;
      }
    }

    result.push({
      text: collapsed,
      x: Math.max(0, Math.min(1, group[0].x / vpW)),
      y: Math.max(0, Math.min(1, (totalWeight > 0 ? avgY / totalWeight : group[0].y) / vpH)),
      fontSize: dominantFontSize,
    });
  }

  return result;
}

const PAGE_NUMBER_RE =
  /^(?:[-–—·•|]\s*)?\d{1,5}(?:\s*[-–—·•|])?$|^(?:pág\.?|pag\.?|página|pagina|page|p\.)\s*\d{1,5}(?:\s*(?:de|\/|of)\s*\d{1,5})?$/i;

const LIST_ITEM_RE =
  /^(?:[•◦▪■●‣⁃◦–—\-*]\s+|\d{1,3}[.)]\s+|[a-zA-Z][.)]\s+)/;

function normalizeMarginTemplate(text: string): string {
  return text
    .toLowerCase()
    .replace(/\d+/g, '#')
    .replace(/\s+/g, ' ')
    .trim();
}

function computeBodyFontSize(pages: PdfRawPageLines[]): number {
  const weights = new Map<number, number>();
  for (const page of pages) {
    for (const line of page.lines) {
      if (line.text.length < 15) continue;
      const bucket = Math.round(line.fontSize * 2) / 2;
      weights.set(bucket, (weights.get(bucket) ?? 0) + line.text.length);
    }
  }
  let bestSize = 11;
  let bestWeight = -1;
  for (const [size, w] of weights.entries()) {
    if (w > bestWeight) {
      bestWeight = w;
      bestSize = size;
    }
  }
  return bestSize;
}

function computeMedianLineStep(pages: PdfRawPageLines[]): number {
  const steps: number[] = [];
  for (const page of pages) {
    for (let i = 1; i < page.lines.length; i++) {
      const dy = page.lines[i].y - page.lines[i - 1].y;
      if (dy > 0.008 && dy < 0.08) {
        steps.push(dy);
      }
    }
  }
  if (steps.length === 0) return 0.022;
  steps.sort((a, b) => a - b);
  return steps[Math.floor(steps.length * 0.5)];
}

function computeBodyLeftMargin(pages: PdfRawPageLines[]): number {
  const lefts: number[] = [];
  for (const page of pages) {
    for (const line of page.lines) {
      if (line.text.length >= 25 && line.y > 0.12 && line.y < 0.88) {
        lefts.push(Math.round(line.x * 200) / 200);
      }
    }
  }
  if (lefts.length === 0) return 0.08;
  lefts.sort((a, b) => a - b);
  // 25th percentile represents body left margin reliably even with indents
  return lefts[Math.floor(lefts.length * 0.25)];
}

function joinWrappedLineText(prev: string, next: string): string {
  // Smart de-hyphenation across PDF line breaks (e.g. "inves-" + "tigación" -> "investigación")
  if (
    /[a-záéíóúüñA-ZÁÉÍÓÚÜÑ]-$/.test(prev) &&
    !/\s-$/.test(prev) &&
    /^[a-záéíóúüñ]/.test(next)
  ) {
    return `${prev.slice(0, -1)}${next}`;
  }
  return `${prev} ${next}`;
}

function isHeadingCandidate(line: PdfExtractedLine, bodyFontSize: number): boolean {
  if (line.text.length === 0 || line.text.length > 210) return false;
  if (LIST_ITEM_RE.test(line.text)) return false;
  if (line.fontSize < bodyFontSize * 1.18) return false;
  // Avoid treating prose fragments ending in commas or semicolons as headings
  if (/[,;]$/.test(line.text)) return false;
  return true;
}

function countTextWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

/**
 * Reconstructs clean, flowing prose from raw PDF page lines:
 * joins wrapped lines, de-hyphenates split words, detects headings and lists,
 * and optionally removes repeated running headers/footers and standalone page numbers.
 */
export function buildCleanPdfDocument(
  rawPages: PdfRawPageLines[],
  options: { stripHeadersFooters?: boolean } = {}
): PdfCleanDocument {
  const stripHeadersFooters = options.stripHeadersFooters ?? true;
  const bodyFontSize = computeBodyFontSize(rawPages);
  const medianLineStep = computeMedianLineStep(rawPages);
  const bodyLeftMargin = computeBodyLeftMargin(rawPages);

  // Detect repeating header/footer templates in top/bottom margins
  const repeatedTemplates = new Set<string>();
  if (rawPages.length >= 4) {
    const counts = new Map<string, number>();
    for (const page of rawPages) {
      const seenOnPage = new Set<string>();
      const candidateLines = [
        ...page.lines.slice(0, 2).filter((l) => l.y < 0.14),
        ...page.lines.slice(-2).filter((l) => l.y > 0.86),
      ];
      for (const l of candidateLines) {
        if (l.text.length > 140) continue;
        const tpl = normalizeMarginTemplate(l.text);
        if (tpl && !seenOnPage.has(tpl)) {
          seenOnPage.add(tpl);
          counts.set(tpl, (counts.get(tpl) ?? 0) + 1);
        }
      }
    }
    const minPages = Math.max(3, Math.floor(rawPages.length * 0.2));
    for (const [tpl, count] of counts.entries()) {
      if (count >= minPages) {
        repeatedTemplates.add(tpl);
      }
    }
  }

  let detectedMarginLines = 0;
  let totalWords = 0;
  const cleanPages: PdfCleanPage[] = [];

  for (const page of rawPages) {
    const keptLines: PdfExtractedLine[] = [];
    let removedOnPage = 0;

    for (let i = 0; i < page.lines.length; i++) {
      const line = page.lines[i];
      const inTopMargin = i < 2 && line.y < 0.14;
      const inBottomMargin = i >= page.lines.length - 2 && line.y > 0.86;
      const isMarginNoise =
        (inTopMargin || inBottomMargin) &&
        (PAGE_NUMBER_RE.test(line.text) ||
          (line.text.length <= 140 &&
            repeatedTemplates.has(normalizeMarginTemplate(line.text))));

      if (isMarginNoise) {
        detectedMarginLines += 1;
        if (stripHeadersFooters) {
          removedOnPage += 1;
          continue;
        }
      }
      keptLines.push(line);
    }

    const blocks: PdfCleanBlock[] = [];
    let currentKind: PdfCleanBlock['kind'] | null = null;
    let currentLevel: 2 | 3 | undefined = undefined;
    let currentText = '';
    let prevLine: PdfExtractedLine | null = null;

    const flushBlock = () => {
      const trimmed = collapseSpaces(currentText);
      if (trimmed && currentKind) {
        blocks.push({
          id: `p${page.pageNumber}-b${blocks.length}`,
          kind: currentKind,
          level: currentKind === 'heading' ? currentLevel : undefined,
          text: trimmed,
        });
        totalWords += countTextWords(trimmed);
      }
      currentKind = null;
      currentLevel = undefined;
      currentText = '';
    };

    for (const line of keptLines) {
      const heading = isHeadingCandidate(line, bodyFontSize);
      const listItem = !heading && LIST_ITEM_RE.test(line.text);
      const dy = prevLine ? line.y - prevLine.y : 0;
      const hasParagraphGap =
        prevLine !== null &&
        dy > Math.max(medianLineStep * 1.42, (prevLine.fontSize / 792) * 1.85);
      const endsSentence =
        prevLine !== null && /[.!?:»"”]$/.test(prevLine.text);
      const isIndentedStart =
        prevLine !== null &&
        line.x - bodyLeftMargin > 0.018 &&
        prevLine.text.length > 0;
      const backStepColumn = prevLine !== null && dy < -0.15;

      if (heading) {
        const level: 2 | 3 = line.fontSize >= bodyFontSize * 1.4 ? 2 : 3;
        if (
          currentKind === 'heading' &&
          currentLevel === level &&
          !hasParagraphGap &&
          !backStepColumn &&
          prevLine &&
          Math.abs(line.fontSize - prevLine.fontSize) <= 1.5
        ) {
          currentText = joinWrappedLineText(currentText, line.text);
        } else {
          flushBlock();
          currentKind = 'heading';
          currentLevel = level;
          currentText = line.text;
        }
        prevLine = line;
        continue;
      }

      if (listItem) {
        flushBlock();
        currentKind = 'list-item';
        currentText = line.text;
        prevLine = line;
        continue;
      }

      if (
        currentKind === 'paragraph' &&
        !hasParagraphGap &&
        !backStepColumn &&
        !(endsSentence && isIndentedStart)
      ) {
        currentText = joinWrappedLineText(currentText, line.text);
      } else if (
        currentKind === 'list-item' &&
        !hasParagraphGap &&
        !backStepColumn &&
        !(endsSentence && isIndentedStart)
      ) {
        currentText = joinWrappedLineText(currentText, line.text);
      } else {
        flushBlock();
        currentKind = 'paragraph';
        currentText = line.text;
      }

      prevLine = line;
    }

    flushBlock();
    cleanPages.push({
      pageNumber: page.pageNumber,
      blocks,
      removedMarginLines: removedOnPage,
    });
  }

  return {
    pages: cleanPages,
    bodyFontSize,
    detectedMarginLines,
    totalWords,
    hasExtractableText: totalWords > 0,
  };
}

/**
 * Formats extracted clean PDF pages as readable plain text for copy or .txt export.
 */
export function formatCleanPdfAsText(
  doc: PdfCleanDocument,
  title?: string
): string {
  const parts: string[] = [];
  if (title?.trim()) {
    parts.push(title.trim());
    parts.push('='.repeat(Math.min(60, title.trim().length)));
    parts.push('');
  }
  for (const page of doc.pages) {
    if (page.blocks.length === 0) continue;
    parts.push(`--- Página ${page.pageNumber} ---`);
    parts.push('');
    for (const block of page.blocks) {
      parts.push(block.text);
      parts.push('');
    }
  }
  return parts.join('\n').trim();
}

export interface BlockQuotationSpan {
  blockId: string;
  start: number;
  end: number;
  quotationId: string;
}

function normalizeForPdfQuoteMatch(ch: string): string {
  return ch.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

function buildCompactCharMap(text: string): {
  compact: string;
  origStart: number[];
  origEnd: number[];
} {
  let compact = '';
  const origStart: number[] = [];
  const origEnd: number[] = [];

  for (let i = 0; i < text.length; ) {
    const cp = text.codePointAt(i);
    if (cp === undefined) break;
    const rawChar = String.fromCodePoint(cp);
    const charLen = rawChar.length;

    // Skip whitespace, soft hyphens, zero-width chars, and line-break hyphens when building compact stream
    if (/[\s\u00AD\u200B-\u200D\uFEFF]/.test(rawChar)) {
      i += charLen;
      continue;
    }

    const norm = normalizeForPdfQuoteMatch(rawChar);
    for (let j = 0; j < norm.length; j++) {
      compact += norm[j];
      origStart.push(i);
      origEnd.push(i + charLen);
    }
    i += charLen;
  }

  return { compact, origStart, origEnd };
}

/**
 * Matches PDF page quotations against reconstructed clean blocks on that page,
 * resilient to PDF line-wrap differences, hyphenation, ligatures, and whitespace drift.
 * Returns per-block highlight spans and the set of quotationIds matched inline.
 */
export function matchPageQuotationsToBlocks(
  blocks: PdfCleanBlock[],
  pageQuotations: Array<{ id: string; selectedText: string }>
): {
  spansByBlockId: Map<string, BlockQuotationSpan[]>;
  matchedQuotationIds: Set<string>;
} {
  const spansByBlockId = new Map<string, BlockQuotationSpan[]>();
  const matchedQuotationIds = new Set<string>();
  if (blocks.length === 0 || pageQuotations.length === 0) {
    return { spansByBlockId, matchedQuotationIds };
  }

  const blockRanges: Array<{
    block: PdfCleanBlock;
    start: number;
    end: number;
  }> = [];
  let joined = '';
  for (let i = 0; i < blocks.length; i++) {
    if (i > 0) joined += '\n';
    const start = joined.length;
    joined += blocks[i].text;
    blockRanges.push({ block: blocks[i], start, end: joined.length });
  }

  const compactPage = buildCompactCharMap(joined);
  const compactPageNoHyphens = (() => {
    let s = '';
    const os: number[] = [];
    const oe: number[] = [];
    for (let i = 0; i < compactPage.compact.length; i++) {
      const ch = compactPage.compact[i];
      if (ch === '-' || ch === '\u2010' || ch === '\u2011') continue;
      s += ch;
      os.push(compactPage.origStart[i]);
      oe.push(compactPage.origEnd[i]);
    }
    return { compact: s, origStart: os, origEnd: oe };
  })();

  const usedExactOffsets = new Map<string, number>();

  for (const q of pageQuotations) {
    const rawQuote = q.selectedText.trim();
    if (!rawQuote) continue;

    let matchStart = -1;
    let matchEnd = -1;

    // 1. Try direct case-insensitive normalized substring search first (handles exact & short quotes accurately)
    const lowerJoined = joined.toLowerCase();
    const lowerQuote = rawQuote.toLowerCase();
    const prevPos = usedExactOffsets.get(lowerQuote) ?? 0;
    const directIdx = lowerJoined.indexOf(lowerQuote, prevPos);
    if (directIdx !== -1) {
      matchStart = directIdx;
      matchEnd = directIdx + rawQuote.length;
      usedExactOffsets.set(lowerQuote, matchStart + 1);
    } else {
      // 2. Fallback: whitespace-agnostic match (handles PDF line wraps & spacing differences)
      const qCompact = buildCompactCharMap(normalizePdfGlyphText(rawQuote)).compact;
      if (qCompact.length >= 2) {
        const idx = compactPage.compact.indexOf(qCompact);
        if (idx !== -1) {
          matchStart = compactPage.origStart[idx];
          matchEnd = compactPage.origEnd[idx + qCompact.length - 1];
        } else {
          // 3. Fallback: also ignore intra-word hyphens broken across PDF lines
          const qNoHyphen = qCompact.replace(/[-\u2010\u2011]/g, '');
          if (qNoHyphen.length >= 4) {
            const idx2 = compactPageNoHyphens.compact.indexOf(qNoHyphen);
            if (idx2 !== -1) {
              matchStart = compactPageNoHyphens.origStart[idx2];
              matchEnd = compactPageNoHyphens.origEnd[idx2 + qNoHyphen.length - 1];
            }
          }
        }
      }
    }

    if (matchStart === -1 || matchEnd <= matchStart) continue;

    let addedAny = false;
    for (const br of blockRanges) {
      if (br.end <= matchStart) continue;
      if (br.start >= matchEnd) break;
      const localStart = Math.max(0, matchStart - br.start);
      const localEnd = Math.min(br.block.text.length, matchEnd - br.start);
      if (localEnd <= localStart) continue;

      const list = spansByBlockId.get(br.block.id) ?? [];
      list.push({
        blockId: br.block.id,
        start: localStart,
        end: localEnd,
        quotationId: q.id,
      });
      spansByBlockId.set(br.block.id, list);
      addedAny = true;
    }

    if (addedAny) {
      matchedQuotationIds.add(q.id);
    }
  }

  return { spansByBlockId, matchedQuotationIds };
}
