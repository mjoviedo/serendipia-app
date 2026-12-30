import React, { useEffect, useRef } from 'react';
import { ChevronDown, ChevronUp, Loader2, Search, X } from 'lucide-react';

interface DocumentSearchBarProps {
  query: string;
  onQueryChange: (value: string) => void;
  totalMatches: number;
  activeMatchIndex: number;
  onPrev: () => void;
  onNext: () => void;
  caseSensitive: boolean;
  onToggleCaseSensitive: () => void;
  onClose: () => void;
  focusTrigger: number;
  isSearching?: boolean;
  placeholder?: string;
}

export function DocumentSearchBar({
  query,
  onQueryChange,
  totalMatches,
  activeMatchIndex,
  onPrev,
  onNext,
  caseSensitive,
  onToggleCaseSensitive,
  onClose,
  focusTrigger,
  isSearching = false,
  placeholder = 'Buscar en este documento...',
}: DocumentSearchBarProps) {
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.focus();
    input.select();
  }, [focusTrigger]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (totalMatches > 0) {
        if (e.shiftKey) {
          onPrev();
        } else {
          onNext();
        }
      }
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onClose();
    }
  };

  const countLabel = !query
    ? ''
    : isSearching
      ? 'Buscando...'
      : totalMatches === 0
        ? 'Sin resultados'
        : `${Math.min(activeMatchIndex + 1, totalMatches)} / ${totalMatches}`;

  return (
    <div
      role="search"
      aria-label="Buscar en el documento abierto"
      className="bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-4 sm:px-5 py-2 flex items-center gap-2 shrink-0"
    >
      <div className="relative flex-1 max-w-md min-w-0 flex items-center">
        {isSearching ? (
          <Loader2 className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 animate-spin absolute left-2.5 pointer-events-none" />
        ) : (
          <Search className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 absolute left-2.5 pointer-events-none" />
        )}
        <input
          ref={inputRef}
          type="text"
          value={query}
          onChange={(e) => onQueryChange(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={placeholder}
          aria-label="Texto a buscar"
          className="w-full pl-8 pr-7 py-1.5 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
        />
        {query && (
          <button
            type="button"
            onClick={() => {
              onQueryChange('');
              inputRef.current?.focus();
            }}
            aria-label="Limpiar búsqueda"
            className="absolute right-1.5 p-0.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded"
          >
            <X className="w-3 h-3" />
          </button>
        )}
      </div>

      {/* Match counter */}
      {countLabel && (
        <span
          className={`text-[11px] font-mono tabular-nums whitespace-nowrap px-1 ${
            query && !isSearching && totalMatches === 0
              ? 'text-red-600 dark:text-red-400'
              : 'text-slate-500 dark:text-slate-400'
          }`}
        >
          {countLabel}
        </span>
      )}

      {/* Case & accent sensitivity toggle */}
      <button
        type="button"
        onClick={onToggleCaseSensitive}
        aria-pressed={caseSensitive}
        title={
          caseSensitive
            ? 'Coincidencia exacta activa (mayúsculas y tildes)'
            : 'Ignorando mayúsculas y tildes — clic para coincidencia exacta'
        }
        className={`px-2 py-1 text-[11px] font-mono font-semibold rounded-md border transition-colors whitespace-nowrap shrink-0 ${
          caseSensitive
            ? 'bg-blue-50 dark:bg-blue-950/60 border-blue-300 dark:border-blue-700 text-blue-700 dark:text-blue-300'
            : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700'
        }`}
      >
        Aa
      </button>

      {/* Previous / Next navigation */}
      <div className="flex items-center border border-slate-200 dark:border-slate-700 rounded-md bg-white dark:bg-slate-800 shrink-0">
        <button
          type="button"
          onClick={onPrev}
          disabled={totalMatches === 0}
          aria-label="Coincidencia anterior"
          title="Anterior (Shift+Enter)"
          className="p-1.5 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-50 dark:hover:bg-slate-700 rounded-l-md disabled:opacity-35"
        >
          <ChevronUp className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={onNext}
          disabled={totalMatches === 0}
          aria-label="Siguiente coincidencia"
          title="Siguiente (Enter)"
          className="p-1.5 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-50 dark:hover:bg-slate-700 rounded-r-md disabled:opacity-35 border-l border-slate-200 dark:border-slate-700"
        >
          <ChevronDown className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Close search bar */}
      <button
        type="button"
        onClick={onClose}
        aria-label="Cerrar buscador"
        title="Cerrar (Esc)"
        className="p-1.5 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md shrink-0"
      >
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
  );
}
