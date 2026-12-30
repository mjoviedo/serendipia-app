import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { MessageSquare, PanelRightOpen, X } from 'lucide-react';
import {
  getHighlightColorOption,
  isPdfLocation,
  type Code,
  type Memo,
  type Quotation,
} from '../types/qda';

interface MobileCitationModalProps {
  quotation: Quotation | null;
  codes: Code[];
  memos: Memo[];
  onClose: () => void;
  onOpenMemo: (memo: Memo, quotation: Quotation) => void;
  onOpenInPanel: (quotationId: string) => void;
}

export function MobileCitationModal({
  quotation,
  codes,
  memos,
  onClose,
  onOpenMemo,
  onOpenInPanel,
}: MobileCitationModalProps) {
  useEffect(() => {
    if (!quotation) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [quotation, onClose]);

  if (!quotation) return null;

  const colorCfg = getHighlightColorOption(quotation.color);
  const pageNumber = isPdfLocation(quotation.location)
    ? quotation.location.page
    : null;

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/40 dark:bg-slate-950/70 backdrop-blur-[1px] p-3 sm:p-4"
      onClick={(e) => {
        e.stopPropagation();
        onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Códigos y memos de la cita"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-xl overflow-hidden flex flex-col max-h-[80vh]"
      >
        {/* Header */}
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <span
              className="w-2.5 h-2.5 rounded-full shrink-0 border"
              style={{
                backgroundColor: colorCfg.swatchHex,
                borderColor: colorCfg.underlineHex,
              }}
              aria-hidden="true"
            />
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
              Cita resaltada
            </h3>
            {pageNumber !== null && (
              <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                Pág. {pageNumber}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar detalle de cita"
            className="p-1 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Content */}
        <div className="p-4 space-y-4 overflow-y-auto flex-1 min-h-0">
          {/* Excerpt */}
          <div className="flex items-start gap-2.5 bg-slate-50 dark:bg-slate-800/60 rounded-lg px-3 py-2.5">
            <span
              className="w-[3px] self-stretch rounded-full shrink-0"
              style={{ backgroundColor: colorCfg.underlineHex }}
              aria-hidden="true"
            />
            <p className="text-xs italic text-slate-700 dark:text-slate-300 line-clamp-3 leading-relaxed">
              «{quotation.selectedText}»
            </p>
          </div>

          {/* Codes */}
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400 mb-2">
              Códigos ({codes.length})
            </p>
            {codes.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {codes.map((code) => (
                  <span
                    key={code.id}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-100 text-xs font-medium"
                  >
                    <span
                      className="w-[3px] h-3.5 rounded-full shrink-0"
                      style={{ backgroundColor: code.color }}
                      aria-hidden="true"
                    />
                    <span>{code.name}</span>
                  </span>
                ))}
              </div>
            ) : (
              <p className="text-xs italic text-slate-400 dark:text-slate-500">
                Sin códigos asignados
              </p>
            )}
          </div>

          {/* Memos */}
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400 mb-2">
              Memos ({memos.length})
            </p>
            {memos.length > 0 ? (
              <div className="space-y-2">
                {memos.map((memo) => (
                  <button
                    key={memo.id}
                    type="button"
                    onClick={() => onOpenMemo(memo, quotation)}
                    className="w-full text-left px-3 py-2.5 rounded-lg border border-amber-200/90 dark:border-slate-700 bg-amber-50/80 dark:bg-slate-800/80 hover:border-amber-400 dark:hover:border-amber-500/60 transition-colors cursor-pointer"
                  >
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-800 dark:text-amber-300 truncate">
                        <MessageSquare className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">
                          {memo.title?.trim() || 'Memo'}
                        </span>
                      </span>
                      <span className="text-[10px] font-medium text-amber-700/80 dark:text-amber-300/80 shrink-0">
                        Ver / editar
                      </span>
                    </div>
                    {memo.content?.trim() && (
                      <p className="text-xs text-slate-700 dark:text-slate-300 line-clamp-3 whitespace-pre-wrap break-words leading-relaxed">
                        {memo.content.trim()}
                      </p>
                    )}
                  </button>
                ))}
              </div>
            ) : (
              <p className="text-xs italic text-slate-400 dark:text-slate-500">
                Sin memos asociados
              </p>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900 flex items-center justify-between gap-2 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-slate-800 rounded-lg transition-colors"
          >
            Cerrar
          </button>
          <button
            type="button"
            onClick={() => onOpenInPanel(quotation.id)}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors"
          >
            <PanelRightOpen className="w-3.5 h-3.5" />
            Editar en panel
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
