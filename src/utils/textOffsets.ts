import { isTextLocation, type Quotation, type TextLocation } from '../types/qda';

export interface TextSegment {
  start: number;
  end: number;
  text: string;
  quotations: Quotation[];
}

export interface DocumentLine {
  lineIndex: number;
  lineStart: number;
  lineEnd: number;
  rawLine: string;
  segments: TextSegment[];
}

/**
 * Splits a plain/markdown document into lines while keeping exact 1:1 character offsets
 * and slicing each line cleanly at all quotation highlight boundaries.
 */
export function buildDocumentLines(
  content: string,
  quotations: Quotation[]
): DocumentLine[] {
  const textQuotations = quotations.filter(
    (q): q is Quotation & { location: TextLocation } =>
      isTextLocation(q.location)
  );
  const lines = content.split('\n');
  const result: DocumentLine[] = [];
  let cursor = 0;

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    const lineStart = cursor;
    const lineEnd = cursor + rawLine.length;

    if (rawLine.length === 0) {
      result.push({
        lineIndex: i,
        lineStart,
        lineEnd,
        rawLine,
        segments: [],
      });
      cursor = lineEnd + 1;
      continue;
    }

    const intersecting = textQuotations.filter(
      (q) => q.location.endOffset > lineStart && q.location.startOffset < lineEnd
    );

    if (intersecting.length === 0) {
      result.push({
        lineIndex: i,
        lineStart,
        lineEnd,
        rawLine,
        segments: [
          {
            start: lineStart,
            end: lineEnd,
            text: rawLine,
            quotations: [],
          },
        ],
      });
      cursor = lineEnd + 1;
      continue;
    }

    const boundaries = new Set<number>([lineStart, lineEnd]);
    for (const q of intersecting) {
      boundaries.add(Math.max(lineStart, q.location.startOffset));
      boundaries.add(Math.min(lineEnd, q.location.endOffset));
    }

    const sorted = Array.from(boundaries).sort((a, b) => a - b);
    const segments: TextSegment[] = [];

    for (let j = 0; j < sorted.length - 1; j++) {
      const segStart = sorted[j];
      const segEnd = sorted[j + 1];
      if (segEnd <= segStart) continue;

      const covering = intersecting.filter(
        (q) => q.location.startOffset <= segStart && q.location.endOffset >= segEnd
      );

      segments.push({
        start: segStart,
        end: segEnd,
        text: content.slice(segStart, segEnd),
        quotations: covering,
      });
    }

    result.push({
      lineIndex: i,
      lineStart,
      lineEnd,
      rawLine,
      segments,
    });

    cursor = lineEnd + 1;
  }

  return result;
}

function resolveBoundaryOffset(node: Node, localOffset: number, rootEl: HTMLElement): number | null {
  if (!rootEl.contains(node)) return null;

  if (node.nodeType === Node.TEXT_NODE) {
    const parentEl = node.parentElement?.closest('[data-seg-start]');
    if (!parentEl || !rootEl.contains(parentEl)) return null;
    const segStart = Number(parentEl.getAttribute('data-seg-start'));
    if (Number.isNaN(segStart)) return null;
    return segStart + localOffset;
  }

  if (node.nodeType === Node.ELEMENT_NODE) {
    const el = node as HTMLElement;
    const segEl = el.closest('[data-seg-start]');
    if (segEl && rootEl.contains(segEl)) {
      const segStart = Number(segEl.getAttribute('data-seg-start'));
      const segEnd = Number(segEl.getAttribute('data-seg-end'));
      if (!Number.isNaN(segStart) && !Number.isNaN(segEnd)) {
        return localOffset === 0 ? segStart : segEnd;
      }
    }

    const lineEl = el.closest('[data-line-start]');
    if (lineEl && rootEl.contains(lineEl)) {
      const children = Array.from(lineEl.children);
      if (localOffset < children.length) {
        const targetChild = children[localOffset];
        const segStart = targetChild.getAttribute('data-seg-start');
        if (segStart !== null) return Number(segStart);
      }
      const lineEnd = lineEl.getAttribute('data-line-end');
      const lineStart = lineEl.getAttribute('data-line-start');
      if (localOffset === 0 && lineStart !== null) return Number(lineStart);
      if (lineEnd !== null) return Number(lineEnd);
    }

    // Fallback when selection starts/ends on rootEl itself
    const lineChildren = Array.from(rootEl.querySelectorAll('[data-line-start]'));
    if (lineChildren.length === 0) return null;
    if (localOffset === 0) {
      return Number(lineChildren[0].getAttribute('data-line-start'));
    }
    const lastLine = lineChildren[lineChildren.length - 1];
    return Number(lastLine.getAttribute('data-line-end'));
  }

  return null;
}

export function extractSelectionFromReader(
  rootEl: HTMLElement | null,
  content: string
): { startOffset: number; endOffset: number; text: string; rect: DOMRect } | null {
  if (!rootEl) return null;
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0 || selection.isCollapsed) {
    return null;
  }

  const range = selection.getRangeAt(0);
  if (
    !rootEl.contains(range.startContainer) ||
    !rootEl.contains(range.endContainer)
  ) {
    return null;
  }

  const rawStart = resolveBoundaryOffset(
    range.startContainer,
    range.startOffset,
    rootEl
  );
  const rawEnd = resolveBoundaryOffset(
    range.endContainer,
    range.endOffset,
    rootEl
  );

  if (rawStart === null || rawEnd === null) return null;

  let startOffset = Math.min(rawStart, rawEnd);
  let endOffset = Math.max(rawStart, rawEnd);

  // Trim leading/trailing pure spaces/newlines if selection overshot slightly
  while (startOffset < endOffset && /\s/.test(content[startOffset])) {
    startOffset++;
  }
  while (endOffset > startOffset && /\s/.test(content[endOffset - 1])) {
    endOffset--;
  }

  if (endOffset <= startOffset) return null;

  const text = content.slice(startOffset, endOffset);
  if (!text.trim()) return null;

  const rect = range.getBoundingClientRect();
  return { startOffset, endOffset, text, rect };
}
