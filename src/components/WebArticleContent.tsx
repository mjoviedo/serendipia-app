import React, { useState } from 'react';
import {
  getHighlightColorOption,
  isTextLocation,
  type Quotation,
  type TextLocation,
} from '../types/qda';
import type { DocumentLine } from '../utils/textOffsets';
import {
  sliceSegmentWithMatches,
  type TextMatchRange,
} from '../utils/documentSearch';

interface InlineRange {
  kind: 'text' | 'bold' | 'italic' | 'code' | 'link';
  start: number; // absolute offset in source.content
  end: number;   // absolute offset in source.content
  href?: string;
}

function isSafeHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Tokenizes inline Markdown (**bold**, *italic*, `code`, [label](https://...))
 * while preserving exact 1:1 absolute offsets inside source.content.
 */
function tokenizeInlineRanges(
  text: string,
  baseOffset: number
): InlineRange[] {
  const ranges: InlineRange[] = [];
  const tokenRe =
    /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|`([^`\n]+)`|\*\*([^*\n]+)\*\*|\*([^*\n]+)\*/g;
  let lastIdx = 0;
  let match: RegExpExecArray | null;

  while ((match = tokenRe.exec(text)) !== null) {
    if (match.index > lastIdx) {
      ranges.push({
        kind: 'text',
        start: baseOffset + lastIdx,
        end: baseOffset + match.index,
      });
    }

    if (match[1] !== undefined && match[2] !== undefined && isSafeHttpUrl(match[2])) {
      // [label](url) -> label starts at match.index + 1
      ranges.push({
        kind: 'link',
        start: baseOffset + match.index + 1,
        end: baseOffset + match.index + 1 + match[1].length,
        href: match[2],
      });
    } else if (match[3] !== undefined) {
      // `code`
      ranges.push({
        kind: 'code',
        start: baseOffset + match.index + 1,
        end: baseOffset + match.index + 1 + match[3].length,
      });
    } else if (match[4] !== undefined) {
      // **bold**
      ranges.push({
        kind: 'bold',
        start: baseOffset + match.index + 2,
        end: baseOffset + match.index + 2 + match[4].length,
      });
    } else if (match[5] !== undefined) {
      // *italic*
      ranges.push({
        kind: 'italic',
        start: baseOffset + match.index + 1,
        end: baseOffset + match.index + 1 + match[5].length,
      });
    } else {
      ranges.push({
        kind: 'text',
        start: baseOffset + match.index,
        end: baseOffset + match.index + match[0].length,
      });
    }

    lastIdx = match.index + match[0].length;
  }

  if (lastIdx < text.length) {
    ranges.push({
      kind: 'text',
      start: baseOffset + lastIdx,
      end: baseOffset + text.length,
    });
  }

  return ranges;
}

function renderMatchSlices(
  content: string,
  rangeStart: number,
  rangeEnd: number,
  searchMatches: TextMatchRange[],
  activeMatchIndex: number,
  insideMark: boolean
): React.ReactNode[] {
  const slices = sliceSegmentWithMatches(
    content.slice(rangeStart, rangeEnd),
    rangeStart,
    searchMatches
  );
  return slices.map((sl) => {
    if (sl.matchIndex === null) {
      return (
        <span
          key={`${sl.start}-${sl.end}`}
          data-seg-start={sl.start}
          data-seg-end={sl.end}
        >
          {sl.text}
        </span>
      );
    }
    const isActiveMatch = sl.matchIndex === activeMatchIndex;
    return (
      <span
        key={`${sl.start}-${sl.end}`}
        data-seg-start={sl.start}
        data-seg-end={sl.end}
        data-search-match-index={sl.matchIndex}
        className={`rounded-[2px] text-slate-950 transition-colors ${
          isActiveMatch
            ? 'bg-orange-400/95 ring-1 ring-orange-600'
            : insideMark
              ? 'bg-yellow-300/90 ring-1 ring-yellow-500/70'
              : 'bg-yellow-200/85 dark:bg-yellow-300/80'
        }`}
      >
        {sl.text}
      </span>
    );
  });
}

function renderSlicedOffsets(
  content: string,
  rangeStart: number,
  rangeEnd: number,
  textQuotations: Array<Quotation & { location: TextLocation }>,
  selectedQuotationId: string | null,
  onSelectQuotation: (id: string) => void,
  searchMatches: TextMatchRange[],
  activeMatchIndex: number
): React.ReactNode[] {
  if (rangeEnd <= rangeStart) return [];

  const intersecting = textQuotations.filter(
    (q) => q.location.endOffset > rangeStart && q.location.startOffset < rangeEnd
  );

  if (intersecting.length === 0) {
    return renderMatchSlices(
      content,
      rangeStart,
      rangeEnd,
      searchMatches,
      activeMatchIndex,
      false
    );
  }

  const boundaries = new Set<number>([rangeStart, rangeEnd]);
  for (const q of intersecting) {
    boundaries.add(Math.max(rangeStart, q.location.startOffset));
    boundaries.add(Math.min(rangeEnd, q.location.endOffset));
  }
  const sorted = Array.from(boundaries).sort((a, b) => a - b);
  const nodes: React.ReactNode[] = [];

  for (let i = 0; i < sorted.length - 1; i++) {
    const s = sorted[i];
    const e = sorted[i + 1];
    if (e <= s) continue;
    const covering = intersecting.filter(
      (q) => q.location.startOffset <= s && q.location.endOffset >= e
    );

    if (covering.length === 0) {
      nodes.push(
        ...renderMatchSlices(
          content,
          s,
          e,
          searchMatches,
          activeMatchIndex,
          false
        )
      );
      continue;
    }

    const primaryQuotation =
      covering.find((q) => q.id === selectedQuotationId) ??
      covering[covering.length - 1];
    const colorCfg = getHighlightColorOption(primaryQuotation.color);
    const isSelected = covering.some((q) => q.id === selectedQuotationId);

    nodes.push(
      <mark
        key={`${s}-${e}`}
        data-seg-start={s}
        data-seg-end={e}
        data-quotation-ids={covering.map((q) => q.id).join(' ')}
        onClick={(ev) => {
          const sel = window.getSelection();
          if (sel && !sel.isCollapsed) return;
          ev.stopPropagation();
          onSelectQuotation(primaryQuotation.id);
        }}
        title={
          covering.length > 1
            ? `${covering.length} citas superpuestas — clic para ver`
            : 'Clic para inspeccionar cita y códigos'
        }
        className={`rounded-[3px] px-0.5 py-[1px] text-slate-900 dark:text-slate-950 cursor-pointer transition-colors ${
          isSelected ? colorCfg.bgActiveClass : colorCfg.bgClass
        }`}
        style={
          covering.length > 1
            ? { borderBottom: `2px solid ${colorCfg.underlineHex}` }
            : undefined
        }
      >
        {renderMatchSlices(
          content,
          s,
          e,
          searchMatches,
          activeMatchIndex,
          true
        )}
      </mark>
    );
  }

  return nodes;
}

function SafeArticleImage({ src, alt }: { src: string; alt: string }) {
  const [failed, setFailed] = useState(false);
  if (failed || !isSafeHttpUrl(src)) return null;

  return (
    <figure className="my-6">
      <img
        src={src}
        alt={alt}
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className="max-w-full rounded-lg border border-slate-200 dark:border-slate-800 mx-auto"
      />
      {alt && (
        <figcaption className="mt-2 text-center text-xs text-slate-500 dark:text-slate-400 italic">
          {alt}
        </figcaption>
      )}
    </figure>
  );
}

interface WebArticleContentProps {
  content: string;
  documentLines: DocumentLine[];
  quotations: Quotation[];
  selectedQuotationId: string | null;
  searchMatches?: TextMatchRange[];
  activeMatchIndex?: number;
  fontMode: 'sans' | 'serif';
  fontSize: number;
  readerTextRef: React.RefObject<HTMLDivElement | null>;
  onMouseUp: () => void;
  onSelectQuotation: (id: string) => void;
}

export function WebArticleContent({
  content,
  documentLines,
  quotations,
  selectedQuotationId,
  searchMatches = [],
  activeMatchIndex = 0,
  fontMode,
  fontSize,
  readerTextRef,
  onMouseUp,
  onSelectQuotation,
}: WebArticleContentProps) {
  const textQuotations = quotations.filter(
    (q): q is Quotation & { location: TextLocation } =>
      isTextLocation(q.location)
  );

  const renderInlineContent = (sliceStart: number, sliceEnd: number) => {
    const rawSlice = content.slice(sliceStart, sliceEnd);
    const tokens = tokenizeInlineRanges(rawSlice, sliceStart);
    return tokens.map((tok, idx) => {
      const inner = renderSlicedOffsets(
        content,
        tok.start,
        tok.end,
        textQuotations,
        selectedQuotationId,
        onSelectQuotation,
        searchMatches,
        activeMatchIndex
      );
      if (tok.kind === 'bold') {
        return (
          <strong key={idx} className="font-semibold text-slate-900 dark:text-slate-50">
            {inner}
          </strong>
        );
      }
      if (tok.kind === 'italic') {
        return (
          <em key={idx} className="italic">
            {inner}
          </em>
        );
      }
      if (tok.kind === 'code') {
        return (
          <code
            key={idx}
            className="font-mono text-[0.88em] bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 px-1 py-0.5 rounded"
          >
            {inner}
          </code>
        );
      }
      if (tok.kind === 'link' && tok.href) {
        return (
          <a
            key={idx}
            href={tok.href}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => {
              const sel = window.getSelection();
              if (sel && !sel.isCollapsed) {
                e.preventDefault();
              }
            }}
            className="text-blue-600 dark:text-blue-400 underline decoration-blue-600/40 dark:decoration-blue-400/40 hover:decoration-blue-600 dark:hover:decoration-blue-400"
          >
            {inner}
          </a>
        );
      }
      return <React.Fragment key={idx}>{inner}</React.Fragment>;
    });
  };

  // Group fenced code blocks cleanly
  const renderedBlocks: React.ReactNode[] = [];
  let i = 0;

  while (i < documentLines.length) {
    const line = documentLines[i];
    const raw = line.rawLine;

    // Fenced code block
    if (raw.trim().startsWith('```')) {
      const codeLines: DocumentLine[] = [];
      i++;
      while (i < documentLines.length && !documentLines[i].rawLine.trim().startsWith('```')) {
        codeLines.push(documentLines[i]);
        i++;
      }
      // skip closing fence
      if (i < documentLines.length) i++;
      renderedBlocks.push(
        <pre
          key={`code-${line.lineIndex}`}
          className="my-4 p-4 rounded-lg bg-slate-900 dark:bg-slate-950 text-slate-100 border border-slate-800 text-[0.85em] font-mono overflow-x-auto leading-relaxed"
        >
          {codeLines.map((cl) => (
            <div
              key={cl.lineIndex}
              data-line-start={cl.lineStart}
              data-line-end={cl.lineEnd}
            >
              {renderSlicedOffsets(
                content,
                cl.lineStart,
                cl.lineEnd,
                textQuotations,
                selectedQuotationId,
                onSelectQuotation,
                searchMatches,
                activeMatchIndex
              )}
              {cl.lineEnd === cl.lineStart ? '\n' : null}
            </div>
          ))}
        </pre>
      );
      continue;
    }

    // Blank spacer
    if (raw.trim().length === 0) {
      renderedBlocks.push(
        <div
          key={line.lineIndex}
          data-line-start={line.lineStart}
          data-line-end={line.lineEnd}
          className="h-3"
          aria-hidden="true"
        />
      );
      i++;
      continue;
    }

    // Horizontal rule
    if (/^[-*_]{3,}\s*$/.test(raw.trim())) {
      renderedBlocks.push(
        <hr
          key={line.lineIndex}
          className="my-6 border-slate-200 dark:border-slate-700"
        />
      );
      i++;
      continue;
    }

    // Standalone image markdown
    const imgMatch = /^!\[([^\]]*)\]\((https?:\/\/[^\s)]+)\)\s*$/i.exec(raw.trim());
    if (imgMatch && isSafeHttpUrl(imgMatch[2])) {
      renderedBlocks.push(
        <SafeArticleImage
          key={line.lineIndex}
          alt={imgMatch[1]}
          src={imgMatch[2]}
        />
      );
      i++;
      continue;
    }

    // Headings
    const headingMatch = /^(#{1,6})\s+/.exec(raw);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const bodyStart = line.lineStart + headingMatch[0].length;
      const clsByLevel: Record<number, string> = {
        1: 'text-[1.55em] font-bold text-slate-900 dark:text-slate-50 tracking-tight mt-7 mb-2.5 leading-snug',
        2: 'text-[1.3em] font-bold text-slate-900 dark:text-slate-50 tracking-tight mt-6 mb-2 leading-snug',
        3: 'text-[1.12em] font-semibold text-slate-900 dark:text-slate-100 mt-5 mb-1.5 leading-snug',
        4: 'text-[1.02em] font-semibold text-slate-800 dark:text-slate-200 mt-4 mb-1 leading-snug',
        5: 'text-[0.95em] font-semibold text-slate-800 dark:text-slate-200 mt-3 mb-1',
        6: 'text-[0.9em] font-semibold text-slate-600 dark:text-slate-300 uppercase tracking-wide mt-3 mb-1',
      };
      renderedBlocks.push(
        <div
          key={line.lineIndex}
          role="heading"
          aria-level={level}
          data-line-start={line.lineStart}
          data-line-end={line.lineEnd}
          className={clsByLevel[level] ?? clsByLevel[3]}
        >
          {renderInlineContent(bodyStart, line.lineEnd)}
        </div>
      );
      i++;
      continue;
    }

    // Blockquotes
    const quoteMatch = /^>\s?/.exec(raw);
    if (quoteMatch) {
      const bodyStart = line.lineStart + quoteMatch[0].length;
      renderedBlocks.push(
        <blockquote
          key={line.lineIndex}
          data-line-start={line.lineStart}
          data-line-end={line.lineEnd}
          className="my-3 pl-4 pr-3 py-1.5 border-l-3 border-blue-500/70 dark:border-blue-400/70 bg-slate-50 dark:bg-slate-800/40 italic text-slate-700 dark:text-slate-300 rounded-r-md"
        >
          {renderInlineContent(bodyStart, line.lineEnd)}
        </blockquote>
      );
      i++;
      continue;
    }

    // Bullet / ordered lists (including nested indentation)
    const listMatch = /^(\s*)([-*]|\d+\.)\s+/.exec(raw);
    if (listMatch) {
      const spaces = listMatch[1].replace(/\t/g, '  ').length;
      const depth = Math.min(5, Math.floor(spaces / 2));
      const marker = listMatch[2];
      const isOrdered = /^\d+\.$/.test(marker);
      const bodyStart = line.lineStart + listMatch[0].length;

      renderedBlocks.push(
        <div
          key={line.lineIndex}
          data-line-start={line.lineStart}
          data-line-end={line.lineEnd}
          className="flex items-baseline gap-2.5 mb-1.5 text-slate-800 dark:text-slate-200"
          style={{ paddingLeft: `${depth * 1.25 + 0.4}rem` }}
        >
          <span
            aria-hidden="true"
            className="text-slate-400 dark:text-slate-500 font-medium select-none shrink-0 text-[0.9em]"
          >
            {isOrdered ? marker : depth === 0 ? '•' : depth === 1 ? '◦' : '▪'}
          </span>
          <div className="min-w-0 flex-1">
            {renderInlineContent(bodyStart, line.lineEnd)}
          </div>
        </div>
      );
      i++;
      continue;
    }

    // Simple pipe table row
    if (/^\|.*\|$/.test(raw.trim())) {
      renderedBlocks.push(
        <p
          key={line.lineIndex}
          data-line-start={line.lineStart}
          data-line-end={line.lineEnd}
          className="py-1.5 px-2 border-b border-slate-200 dark:border-slate-800 text-[0.92em] font-sans text-slate-700 dark:text-slate-300"
        >
          {renderInlineContent(line.lineStart, line.lineEnd)}
        </p>
      );
      i++;
      continue;
    }

    // Regular paragraph line
    renderedBlocks.push(
      <p
        key={line.lineIndex}
        data-line-start={line.lineStart}
        data-line-end={line.lineEnd}
        className="mb-3 text-slate-800 dark:text-slate-200 break-words"
      >
        {renderInlineContent(line.lineStart, line.lineEnd)}
      </p>
    );
    i++;
  }

  return (
    <div
      ref={readerTextRef}
      onMouseUp={onMouseUp}
      style={{ fontSize: `${fontSize}px` }}
      className={`leading-[1.78] break-words ${
        fontMode === 'serif' ? 'font-serif' : 'font-sans'
      }`}
    >
      {renderedBlocks}
    </div>
  );
}
