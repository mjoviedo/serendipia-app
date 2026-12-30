import type { PdfRect } from '../types/qda';

export interface TextMatchRange {
  start: number;
  end: number;
}

export interface SearchOptions {
  caseSensitive?: boolean;
}

export interface MatchSlice {
  start: number;
  end: number;
  text: string;
  matchIndex: number | null;
}

const MAX_MATCHES = 5000;

interface NormalizedTextMap {
  normalized: string;
  /** Maps each char index in `normalized` back to its UTF-16 index in the original string. */
  origStart: number[];
  /** Maps each char index in `normalized` back to its exclusive UTF-16 end index in the original string. */
  origEnd: number[];
}

function stripDiacritics(ch: string): string {
  return ch.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

function normalizeWithOffsetMap(
  text: string,
  caseSensitive: boolean
): NormalizedTextMap {
  if (caseSensitive) {
    const origStart: number[] = [];
    const origEnd: number[] = [];
    for (let i = 0; i < text.length; i++) {
      origStart.push(i);
      origEnd.push(i + 1);
    }
    return { normalized: text, origStart, origEnd };
  }

  let normalized = '';
  const origStart: number[] = [];
  const origEnd: number[] = [];

  for (let i = 0; i < text.length; ) {
    const cp = text.codePointAt(i);
    if (cp === undefined) break;
    const rawChar = String.fromCodePoint(cp);
    const charLen = rawChar.length;
    const lowered = stripDiacritics(rawChar).toLowerCase();

    for (let j = 0; j < lowered.length; j++) {
      normalized += lowered[j];
      origStart.push(i);
      origEnd.push(i + charLen);
    }
    i += charLen;
  }

  return { normalized, origStart, origEnd };
}

function normalizeQuery(query: string, caseSensitive: boolean): string {
  return caseSensitive ? query : stripDiacritics(query).toLowerCase();
}

/**
 * Finds non-overlapping matches in `text` and returns exact UTF-16 ranges in the original string.
 * By default searches case- and accent-insensitively (ideal for Spanish texts).
 */
export function findDocumentMatches(
  text: string,
  query: string,
  options: SearchOptions = {}
): TextMatchRange[] {
  const caseSensitive = Boolean(options.caseSensitive);
  if (!text || !query) return [];

  const needle = normalizeQuery(query, caseSensitive);
  if (!needle) return [];

  const { normalized, origStart, origEnd } = normalizeWithOffsetMap(
    text,
    caseSensitive
  );
  if (normalized.length < needle.length) return [];

  const matches: TextMatchRange[] = [];
  let from = 0;

  while (matches.length < MAX_MATCHES) {
    const idx = normalized.indexOf(needle, from);
    if (idx === -1) break;
    const matchStart = origStart[idx];
    const matchEnd = origEnd[idx + needle.length - 1];
    matches.push({ start: matchStart, end: matchEnd });
    from = idx + needle.length;
  }

  return matches;
}

function firstPotentialMatchIndex(
  matches: TextMatchRange[],
  rangeStart: number
): number {
  let lo = 0;
  let hi = matches.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (matches[mid].end <= rangeStart) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  return lo;
}

/**
 * Slices a text segment (`[segStart, segStart + text.length)`) against sorted match ranges,
 * preserving exact 1:1 document offsets for selection and quotation highlighting.
 */
export function sliceSegmentWithMatches(
  text: string,
  segStart: number,
  matches: TextMatchRange[]
): MatchSlice[] {
  const segEnd = segStart + text.length;
  if (!matches.length || segEnd <= segStart) {
    return [{ start: segStart, end: segEnd, text, matchIndex: null }];
  }

  const startIdx = firstPotentialMatchIndex(matches, segStart);
  if (startIdx >= matches.length || matches[startIdx].start >= segEnd) {
    return [{ start: segStart, end: segEnd, text, matchIndex: null }];
  }

  const slices: MatchSlice[] = [];
  let cursor = segStart;

  for (let i = startIdx; i < matches.length; i++) {
    const m = matches[i];
    if (m.start >= segEnd) break;
    const hitStart = Math.max(segStart, m.start);
    const hitEnd = Math.min(segEnd, m.end);
    if (hitEnd <= hitStart) continue;

    if (hitStart > cursor) {
      slices.push({
        start: cursor,
        end: hitStart,
        text: text.slice(cursor - segStart, hitStart - segStart),
        matchIndex: null,
      });
    }

    slices.push({
      start: hitStart,
      end: hitEnd,
      text: text.slice(hitStart - segStart, hitEnd - segStart),
      matchIndex: i,
    });

    cursor = hitEnd;
  }

  if (cursor < segEnd) {
    slices.push({
      start: cursor,
      end: segEnd,
      text: text.slice(cursor - segStart, segEnd - segStart),
      matchIndex: null,
    });
  }

  return slices;
}

export interface PdfCachedTextItem {
  str: string;
  /** PDF user-space transform [a, b, c, d, tx, ty] */
  transform: number[];
  width: number;
  height: number;
  hasEOL: boolean;
}

export interface PdfPageTextIndex {
  pageNumber: number;
  pageWidth: number;
  pageHeight: number;
  fullText: string;
  items: Array<{
    start: number;
    end: number;
    str: string;
    x: number; // normalized [0..1]
    y: number; // normalized [0..1] from top
    width: number; // normalized [0..1]
    height: number; // normalized [0..1]
  }>;
}

export interface PdfSearchMatch {
  matchIndex: number;
  pageNumber: number;
  rects: PdfRect[];
}

/**
 * Builds a zoom-independent normalized text index for a single PDF page.
 * `viewport` should be `page.getViewport({ scale: 1 })`.
 */
export function buildPdfPageTextIndex(
  pageNumber: number,
  rawItems: PdfCachedTextItem[],
  viewport: {
    width: number;
    height: number;
    convertToViewportPoint: (x: number, y: number) => number[];
  }
): PdfPageTextIndex {
  const parts: string[] = [];
  const indexedItems: PdfPageTextIndex['items'] = [];
  let cursor = 0;

  for (let i = 0; i < rawItems.length; i++) {
    const item = rawItems[i];
    const str = item.str || '';
    if (!str) {
      if (item.hasEOL && parts.length > 0 && !parts[parts.length - 1].endsWith(' ')) {
        parts.push(' ');
        cursor += 1;
      }
      continue;
    }

    const start = cursor;
    const end = cursor + str.length;
    parts.push(str);
    cursor = end;

    const tx = item.transform[4] ?? 0;
    const ty = item.transform[5] ?? 0;
    const scaleY = Math.hypot(item.transform[2] ?? 0, item.transform[3] ?? 0);
    const scaleX = Math.hypot(item.transform[0] ?? 0, item.transform[1] ?? 0);
    const itemHeightPdf =
      item.height > 0 ? item.height : scaleY > 0 ? scaleY : scaleX || 12;
    const itemWidthPdf = item.width > 0 ? item.width : 0;

    // Convert descender-adjusted bottom-left & ascender top-right into viewport coordinates (origin top-left)
    const p1 = viewport.convertToViewportPoint(tx, ty - itemHeightPdf * 0.18);
    const p2 = viewport.convertToViewportPoint(
      tx + itemWidthPdf,
      ty + itemHeightPdf * 0.88
    );

    const left = Math.min(p1[0], p2[0]);
    const right = Math.max(p1[0], p2[0]);
    const top = Math.min(p1[1], p2[1]);
    const bottom = Math.max(p1[1], p2[1]);

    const normX = viewport.width > 0 ? Math.max(0, Math.min(1, left / viewport.width)) : 0;
    const normY = viewport.height > 0 ? Math.max(0, Math.min(1, top / viewport.height)) : 0;
    const normW =
      viewport.width > 0
        ? Math.max(0.002, Math.min(1 - normX, (right - left) / viewport.width))
        : 0.01;
    const normH =
      viewport.height > 0
        ? Math.max(0.006, Math.min(1 - normY, (bottom - top) / viewport.height))
        : 0.015;

    indexedItems.push({
      start,
      end,
      str,
      x: normX,
      y: normY,
      width: normW,
      height: normH,
    });

    if (item.hasEOL) {
      parts.push(' ');
      cursor += 1;
    } else if (i < rawItems.length - 1) {
      const nextStr = rawItems[i + 1]?.str || '';
      if (
        nextStr &&
        !str.endsWith(' ') &&
        !nextStr.startsWith(' ') &&
        Math.abs(item.transform[5] - rawItems[i + 1].transform[5]) > itemHeightPdf * 0.45
      ) {
        parts.push(' ');
        cursor += 1;
      }
    }
  }

  return {
    pageNumber,
    pageWidth: viewport.width,
    pageHeight: viewport.height,
    fullText: parts.join(''),
    items: indexedItems,
  };
}

function mergePdfRectsOnLine(rects: PdfRect[]): PdfRect[] {
  if (rects.length <= 1) return rects;
  const sorted = [...rects].sort((a, b) =>
    Math.abs(a.y - b.y) < 0.008 ? a.x - b.x : a.y - b.y
  );
  const merged: PdfRect[] = [];
  for (const r of sorted) {
    const prev = merged[merged.length - 1];
    if (
      prev &&
      Math.abs(prev.y - r.y) < 0.01 &&
      Math.abs(prev.height - r.height) < 0.015 &&
      r.x <= prev.x + prev.width + 0.012
    ) {
      const nextRight = Math.max(prev.x + prev.width, r.x + r.width);
      const nextTop = Math.min(prev.y, r.y);
      const nextBottom = Math.max(prev.y + prev.height, r.y + r.height);
      prev.x = Math.min(prev.x, r.x);
      prev.y = nextTop;
      prev.width = nextRight - prev.x;
      prev.height = nextBottom - nextTop;
    } else {
      merged.push({ ...r });
    }
  }
  return merged;
}

/**
 * Searches across all indexed PDF pages and returns normalized match rectangles.
 */
export function findPdfMatches(
  pageIndices: PdfPageTextIndex[],
  query: string,
  options: SearchOptions = {}
): PdfSearchMatch[] {
  if (!query || pageIndices.length === 0) return [];
  const results: PdfSearchMatch[] = [];
  let runningIndex = 0;

  for (const pageIdx of pageIndices) {
    if (runningIndex >= MAX_MATCHES) break;
    const textMatches = findDocumentMatches(pageIdx.fullText, query, options);
    if (textMatches.length === 0) continue;

    for (const m of textMatches) {
      if (runningIndex >= MAX_MATCHES) break;
      const rects: PdfRect[] = [];
      for (const item of pageIdx.items) {
        if (item.end <= m.start) continue;
        if (item.start >= m.end) break;

        const overlapStart = Math.max(item.start, m.start) - item.start;
        const overlapEnd = Math.min(item.end, m.end) - item.start;
        const len = Math.max(1, item.str.length);
        const startFrac = overlapStart / len;
        const endFrac = overlapEnd / len;

        rects.push({
          x: item.x + item.width * startFrac,
          y: item.y,
          width: Math.max(0.002, item.width * (endFrac - startFrac)),
          height: item.height,
        });
      }

      if (rects.length > 0) {
        results.push({
          matchIndex: runningIndex++,
          pageNumber: pageIdx.pageNumber,
          rects: mergePdfRectsOnLine(rects),
        });
      }
    }
  }

  return results;
}

/**
 * Measures pixel-accurate normalized highlight rects directly from a rendered PDF.js textLayer
 * using DOM Range.getClientRects(), eliminating proportional-font horizontal and baseline drift.
 */
export function measurePdfTextLayerMatchRects(
  textLayerEl: HTMLElement,
  wrapperEl: HTMLElement,
  query: string,
  options: SearchOptions = {}
): PdfRect[][] {
  if (!query) return [];
  const pageBox = wrapperEl.getBoundingClientRect();
  if (pageBox.width <= 0 || pageBox.height <= 0) return [];

  const textSegments: Array<{ node: Text; start: number; end: number }> = [];
  const parts: string[] = [];
  let cursor = 0;

  const walk = (node: Node) => {
    if (node.nodeType === Node.ELEMENT_NODE) {
      const el = node as HTMLElement;
      if (el.classList.contains('endOfContent')) return;
      if (el.tagName === 'BR') {
        if (parts.length > 0 && !/\s$/.test(parts[parts.length - 1])) {
          parts.push(' ');
          cursor += 1;
        }
        return;
      }
      for (let i = 0; i < el.childNodes.length; i++) {
        walk(el.childNodes[i]);
      }
      return;
    }

    if (node.nodeType === Node.TEXT_NODE) {
      const txt = node as Text;
      const val = txt.nodeValue ?? '';
      if (!val) return;
      const start = cursor;
      const end = cursor + val.length;
      textSegments.push({ node: txt, start, end });
      parts.push(val);
      cursor = end;
    }
  };

  walk(textLayerEl);
  if (textSegments.length === 0) return [];

  const fullText = parts.join('');
  const matches = findDocumentMatches(fullText, query, options);
  if (matches.length === 0) return [];

  const findSeg = (charIdx: number) => {
    let lo = 0;
    let hi = textSegments.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const seg = textSegments[mid];
      if (charIdx < seg.start) {
        hi = mid - 1;
      } else if (charIdx >= seg.end) {
        lo = mid + 1;
      } else {
        return seg;
      }
    }
    return null;
  };

  const results: PdfRect[][] = [];
  const range = document.createRange();

  for (const m of matches) {
    const startSeg = findSeg(m.start);
    const endSeg = findSeg(m.end - 1);
    if (!startSeg || !endSeg) {
      results.push([]);
      continue;
    }

    try {
      range.setStart(startSeg.node, Math.max(0, m.start - startSeg.start));
      range.setEnd(
        endSeg.node,
        Math.min(endSeg.node.length, m.end - endSeg.start)
      );
      const rawRects = Array.from(range.getClientRects()).filter(
        (r) =>
          r.width >= 1 &&
          r.height >= 1 &&
          r.height <= pageBox.height * 0.25 &&
          r.right >= pageBox.left &&
          r.left <= pageBox.right &&
          r.bottom >= pageBox.top &&
          r.top <= pageBox.bottom
      );

      const normalized: PdfRect[] = rawRects.map((r) => {
        const clampedLeft = Math.max(pageBox.left, r.left);
        const clampedTop = Math.max(pageBox.top, r.top);
        const clampedRight = Math.min(pageBox.right, r.right);
        const clampedBottom = Math.min(pageBox.bottom, r.bottom);
        return {
          x: (clampedLeft - pageBox.left) / pageBox.width,
          y: (clampedTop - pageBox.top) / pageBox.height,
          width: Math.max(0.002, (clampedRight - clampedLeft) / pageBox.width),
          height: Math.max(0.004, (clampedBottom - clampedTop) / pageBox.height),
        };
      });

      results.push(mergePdfRectsOnLine(normalized));
    } catch {
      results.push([]);
    }
  }

  return results;
}
