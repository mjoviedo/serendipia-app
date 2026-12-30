import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, MessageSquare, Pencil, Trash2, X } from 'lucide-react';
import { createOrUpdateMemo, deleteMemo } from '../db/database';
import {
  getHighlightColorOption,
  isPdfLocation,
  type Memo,
  type Quotation,
} from '../types/qda';
import { useToast } from './ToastProvider';

interface MemoQuickModalProps {
  memo: Memo | null;
  quotation: Quotation | null;
  projectId: string;
  onClose: () => void;
}

export function MemoQuickModal({
  memo,
  quotation,
  projectId,
  onClose,
}: MemoQuickModalProps) {
  const { showToast } = useToast();
  const [isEditing, setIsEditing] = useState(false);
  const [titleDraft, setTitleDraft] = useState('');
  const [contentDraft, setContentDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [liveTitle, setLiveTitle] = useState('');
  const [liveContent, setLiveContent] = useState('');
  const [liveUpdatedAt, setLiveUpdatedAt] = useState('');
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!memo) return;
    setIsEditing(false);
    setConfirmDelete(false);
    setLiveTitle(memo.title ?? '');
    setLiveContent(memo.content ?? '');
    setLiveUpdatedAt(memo.updatedAt);
    setTitleDraft(memo.title ?? '');
    setContentDraft(memo.content ?? '');
  }, [memo]);

  useEffect(() => {
    if (isEditing) {
      window.requestAnimationFrame(() => {
        const el = textareaRef.current;
        if (el) {
          el.focus();
          el.setSelectionRange(el.value.length, el.value.length);
        }
      });
    }
  }, [isEditing]);

  useEffect(() => {
    if (!memo) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        if (isEditing) {
          setIsEditing(false);
          setTitleDraft(liveTitle);
          setContentDraft(liveContent);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [memo, isEditing, liveTitle, liveContent, onClose]);

  if (!memo) return null;

  const trimmedContent = contentDraft.trim();
  const colorCfg = quotation ? getHighlightColorOption(quotation.color) : null;
  const pageNumber =
    quotation && isPdfLocation(quotation.location)
      ? quotation.location.page
      : null;

  const formattedDate = (() => {
    if (!liveUpdatedAt) return '';
    try {
      return new Intl.DateTimeFormat('es-AR', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      }).format(new Date(liveUpdatedAt));
    } catch {
      return '';
    }
  })();

  const handleStartEdit = () => {
    setTitleDraft(liveTitle);
    setContentDraft(liveContent);
    setConfirmDelete(false);
    setIsEditing(true);
  };

  const handleCancelEdit = () => {
    setTitleDraft(liveTitle);
    setContentDraft(liveContent);
    setIsEditing(false);
  };

  const handleSave = async () => {
    if (!trimmedContent || saving) return;
    setSaving(true);
    try {
      const updated = await createOrUpdateMemo({
        id: memo.id,
        projectId,
        targetType: memo.targetType,
        targetId: memo.targetId,
        title: titleDraft.trim(),
        content: trimmedContent,
      });
      setLiveTitle(updated.title ?? '');
      setLiveContent(updated.content ?? '');
      setLiveUpdatedAt(updated.updatedAt);
      setIsEditing(false);
      showToast('Memo actualizado', { variant: 'success' });
    } catch {
      showToast('No se pudo actualizar el memo', { variant: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (saving) return;
    setSaving(true);
    try {
      await deleteMemo(memo.id);
      showToast('Memo eliminado', { variant: 'info' });
      onClose();
    } catch {
      showToast('No se pudo eliminar el memo', { variant: 'error' });
    } finally {
      setSaving(false);
    }
  };

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 dark:bg-slate-950/70 backdrop-blur-[1px] p-4"
      onClick={(e) => {
        e.stopPropagation();
        onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={liveTitle.trim() || 'Memo de la cita'}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-xl overflow-hidden flex flex-col max-h-[85vh]"
      >
        {/* Header */}
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-amber-50/70 dark:bg-slate-800/70 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <MessageSquare className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0" />
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
              {liveTitle.trim() || 'Memo'}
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
            aria-label="Cerrar memo"
            className="p-1 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 rounded-md hover:bg-amber-100/70 dark:hover:bg-slate-700 transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Quotation context snippet */}
        {quotation && (
          <div className="px-4 py-2.5 border-b border-slate-100 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/60 shrink-0">
            <div className="flex items-start gap-2">
              {colorCfg && (
                <span
                  className="w-[3px] self-stretch rounded-full shrink-0 mt-0.5"
                  style={{ backgroundColor: colorCfg.underlineHex }}
                  aria-hidden="true"
                />
              )}
              <p className="text-[11px] italic text-slate-600 dark:text-slate-400 line-clamp-2 leading-relaxed">
                «{quotation.selectedText}»
              </p>
            </div>
          </div>
        )}

        {/* Body */}
        <div className="p-4 overflow-y-auto flex-1 min-h-0">
          {isEditing ? (
            <div className="space-y-3">
              <div>
                <label
                  htmlFor="memo-quick-title"
                  className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1"
                >
                  Título (opcional)
                </label>
                <input
                  id="memo-quick-title"
                  type="text"
                  value={titleDraft}
                  onChange={(e) => setTitleDraft(e.target.value)}
                  placeholder="Memo"
                  className="w-full px-2.5 py-1.5 text-sm bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/40 focus:border-blue-500"
                />
              </div>
              <div>
                <label
                  htmlFor="memo-quick-content"
                  className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1"
                >
                  Contenido del memo
                </label>
                <textarea
                  id="memo-quick-content"
                  ref={textareaRef}
                  rows={6}
                  value={contentDraft}
                  onChange={(e) => setContentDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                      e.preventDefault();
                      void handleSave();
                    }
                  }}
                  placeholder="Escribí tus notas analíticas..."
                  className="w-full px-2.5 py-2 text-sm bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-slate-900 dark:text-slate-100 leading-relaxed focus:outline-none focus:ring-2 focus:ring-blue-500/40 focus:border-blue-500 resize-y min-h-[120px]"
                />
                <p className="text-[11px] text-slate-400 dark:text-slate-500 mt-1">
                  Ctrl+Enter para guardar · Esc para cancelar
                </p>
              </div>
            </div>
          ) : (
            <div>
              <p className="text-sm text-slate-800 dark:text-slate-200 whitespace-pre-wrap break-words leading-relaxed">
                {liveContent.trim() || (
                  <span className="italic text-slate-400">Memo sin texto</span>
                )}
              </p>
              {formattedDate && (
                <p className="text-[11px] text-slate-400 dark:text-slate-500 mt-4 tabular-nums">
                  Actualizado: {formattedDate}
                </p>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900 flex items-center justify-between gap-2 shrink-0">
          {isEditing ? (
            <>
              <button
                type="button"
                onClick={handleCancelEdit}
                disabled={saving}
                className="px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-slate-800 rounded-lg transition-colors"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => void handleSave()}
                disabled={!trimmedContent || saving}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-45 disabled:pointer-events-none rounded-lg transition-colors"
              >
                <Check className="w-3.5 h-3.5" />
                {saving ? 'Guardando...' : 'Guardar cambios'}
              </button>
            </>
          ) : confirmDelete ? (
            <div className="flex items-center justify-between w-full gap-2">
              <span className="text-xs text-red-700 dark:text-red-400 font-medium">
                ¿Eliminar este memo?
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setConfirmDelete(false)}
                  disabled={saving}
                  className="px-2.5 py-1 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 rounded-md"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  onClick={() => void handleDelete()}
                  disabled={saving}
                  className="px-2.5 py-1 text-xs font-medium text-white bg-red-600 hover:bg-red-700 rounded-md"
                >
                  Eliminar
                </button>
              </div>
            </div>
          ) : (
            <>
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                aria-label="Eliminar memo"
                title="Eliminar memo"
                className="inline-flex items-center gap-1.5 px-2 py-1.5 text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 rounded-lg transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Eliminar</span>
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-slate-800 rounded-lg transition-colors"
                >
                  Cerrar
                </button>
                <button
                  type="button"
                  onClick={handleStartEdit}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors"
                >
                  <Pencil className="w-3.5 h-3.5" />
                  Editar
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
