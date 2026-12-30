import React from 'react';
import { MessageSquare } from 'lucide-react';
import {
  getHighlightColorOption,
  type Code,
  type Memo,
  type Quotation,
} from '../types/qda';

interface MarginAnnotationCardProps {
  quotation: Quotation;
  codes: Code[];
  memos: Memo[];
  isSelected: boolean;
  onSelect: () => void;
  onOpenMemo: (memo: Memo, quotation: Quotation) => void;
  style?: React.CSSProperties;
  measureRef?: (el: HTMLDivElement | null) => void;
  dataQuoteCardId?: string;
}

export function MarginAnnotationCard({
  quotation,
  codes,
  memos,
  isSelected,
  onSelect,
  onOpenMemo,
  style,
  measureRef,
  dataQuoteCardId,
}: MarginAnnotationCardProps) {
  const colorCfg = getHighlightColorOption(quotation.color);

  return (
    <div
      ref={measureRef}
      data-margin-quote-id={dataQuoteCardId}
      style={style}
      onClick={(e) => {
        e.stopPropagation();
        onSelect();
      }}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onSelect();
        }
      }}
      className="space-y-1.5 text-left cursor-pointer group focus:outline-none pointer-events-auto"
    >
      {/* Code bars (matching crisp "| Nombre del código" margin design) */}
      {codes.length > 0 ? (
        codes.map((code) => (
          <div
            key={code.id}
            title={code.name}
            className={`flex items-center gap-1.5 px-2 py-1 rounded-md text-[11px] sm:text-xs font-sans shadow-xs backdrop-blur-[1px] transition-colors ${
              isSelected
                ? 'bg-blue-50/95 dark:bg-blue-950/90 text-slate-900 dark:text-slate-100 ring-1 ring-blue-500/60'
                : 'bg-slate-100/95 dark:bg-slate-800/95 text-slate-700 dark:text-slate-200 ring-1 ring-slate-200/80 dark:ring-slate-700/80 group-hover:bg-slate-200/95 dark:group-hover:bg-slate-700/95'
            }`}
          >
            <span
              className="w-[3px] self-stretch min-h-[12px] sm:min-h-[14px] rounded-full shrink-0"
              style={{ backgroundColor: code.color }}
              aria-hidden="true"
            />
            <span className="truncate font-medium leading-tight">
              {code.name}
            </span>
          </div>
        ))
      ) : memos.length === 0 ? (
        <div
          className={`flex items-center gap-1.5 px-2 py-1 rounded-md text-[11px] sm:text-xs font-sans shadow-xs backdrop-blur-[1px] transition-colors ${
            isSelected
              ? 'bg-blue-50/95 dark:bg-blue-950/90 text-slate-700 dark:text-slate-200 ring-1 ring-blue-500/60'
              : 'bg-slate-100/95 dark:bg-slate-800/90 text-slate-500 dark:text-slate-400 ring-1 ring-slate-200/70 dark:ring-slate-700/70 group-hover:bg-slate-200/90 dark:group-hover:bg-slate-800'
          }`}
        >
          <span
            className="w-[3px] self-stretch min-h-[12px] sm:min-h-[14px] rounded-full shrink-0"
            style={{ backgroundColor: colorCfg.underlineHex }}
            aria-hidden="true"
          />
          <span className="truncate italic leading-tight">Sin código</span>
        </div>
      ) : null}

      {/* Attached memos (first words visible, clickable to read full & edit) */}
      {memos.map((memo) => (
        <button
          key={memo.id}
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onOpenMemo(memo, quotation);
          }}
          title="Clic para leer el memo completo o editarlo"
          className={`w-full text-left px-2 py-1.5 rounded-md border text-[11px] font-sans leading-snug shadow-xs backdrop-blur-[1px] transition-colors cursor-pointer ${
            isSelected
              ? 'bg-amber-50/95 dark:bg-slate-800/95 border-amber-400/90 dark:border-amber-500/80 text-slate-800 dark:text-slate-100 hover:border-amber-500'
              : 'bg-amber-50/95 dark:bg-slate-800/95 border-amber-200/90 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-amber-50 dark:hover:bg-slate-800 hover:border-amber-400 dark:hover:border-amber-500/70'
          }`}
        >
          <div className="flex items-center gap-1 sm:gap-1.5 text-amber-800 dark:text-amber-300 font-semibold mb-0.5">
            <MessageSquare className="w-3 h-3 shrink-0" />
            <span className="truncate">{memo.title?.trim() || 'Memo'}</span>
          </div>
          {memo.content?.trim() && (
            <p className="line-clamp-2 whitespace-normal break-words text-slate-700 dark:text-slate-300">
              {memo.content.trim()}
            </p>
          )}
        </button>
      ))}
    </div>
  );
}
