import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  Bold,
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  Columns2,
  Copy,
  Download,
  Eye,
  FileCode2,
  FileDown,
  FilePlus2,
  FileText,
  FileType,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPlus,
  GitBranch,
  GripVertical,
  Heading1,
  Heading2,
  Heading3,
  Image as ImageIcon,
  ImagePlus,
  IndentDecrease,
  IndentIncrease,
  Italic,
  Link2,
  List,
  ListOrdered,
  Minus,
  MoreVertical,
  Network,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  PenLine,
  Pencil,
  Plus,
  Quote,
  Search,
  Sparkles,
  StickyNote,
  Table2,
  Tag,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  createDraft,
  createDraftFolder,
  createSource,
  db,
  deleteDraft,
  deleteDraftFolder,
  getMediaBlob,
  moveDraftFolderStep,
  moveDraftStep,
  moveDraftToPosition,
  updateDraft,
  updateDraftFolder,
} from '../db/database';
import type {
  Code,
  Draft,
  DraftFolder,
  GraphEdge,
  GraphNode,
  Memo,
  Quotation,
  QuotationCode,
  Source,
} from '../types/qda';
import { flattenCodeTree } from '../utils/codeHierarchy';
import {
  MAX_DRAFT_FOLDER_DEPTH,
  buildDraftFolderMaps,
  canCreateDraftSubfolder,
  canMoveDraftFolderToParent,
  countRecursiveDraftsInFolder,
  flattenDraftFolderOptions,
  getDraftFolderAncestorIds,
  getDraftFolderDepth,
} from '../utils/draftTree';
import { countWords, formatRelativeDateEs } from '../utils/formatters';
import {
  buildStandaloneHtmlReport,
  downloadMarkdownAsPdf,
  downloadTextFile,
  extractMarkdownHeadings,
  formatCodeSectionMarkdown,
  formatCodesSummaryTableMarkdown,
  formatGraphRelationsMarkdown,
  formatMemoMarkdown,
  formatQuotationLocationLabel,
  formatQuotationMarkdown,
  generateProjectReportTemplate,
  parseMarkdownBlocks,
  slugifyFilename,
  type MarkdownBlock,
  type ResolvedReportImage,
} from '../utils/markdownReport';
import {
  downloadMarkdownAsDoc,
  downloadMarkdownAsOdt,
} from '../utils/documentExport';
import { inferImageMimeType, isImageFileName } from '../utils/mediaUtils';
import { ConfirmDialog } from './ConfirmDialog';
import {
  RichMarkdownPreviewEditor,
  type RichMarkdownPreviewEditorHandle,
} from './RichMarkdownPreviewEditor';
import { useToast } from './ToastProvider';

type ViewMode = 'edit' | 'split' | 'preview';
type EvidenceTab = 'quotations' | 'codes' | 'memos' | 'images';
type MobileWriterTab = 'drafts' | 'editor' | 'evidence';

type DraggedDraftItem =
  | { kind: 'draft'; id: string }
  | { kind: 'folder'; id: string };

type DraftDropIndicator =
  | { kind: 'draft'; id: string; position: 'before' | 'after' }
  | { kind: 'folder'; id: string }
  | { kind: 'root' };

interface MarkdownWriterViewProps {
  projectId: string;
  projectName: string;
  projectDescription: string;
  sources: Source[];
  codes: Code[];
  quotations: Quotation[];
  quotationCodes: QuotationCode[];
  memos: Memo[];
  graphNodes: GraphNode[];
  graphEdges: GraphEdge[];
  drafts: Draft[];
  draftFolders: DraftFolder[];
  onNavigateToQuotation: (sourceId: string, quotationId: string) => void;
  onNavigateToSource: (sourceId: string) => void;
}


async function blobOrUrlToReportImage(
  input: Blob | string
): Promise<ResolvedReportImage | null> {
  return new Promise((resolve) => {
    let tempUrl: string | null = null;
    const img = new Image();

    const cleanup = () => {
      if (tempUrl) {
        URL.revokeObjectURL(tempUrl);
        tempUrl = null;
      }
    };

    img.onload = () => {
      try {
        const natW = img.naturalWidth || 800;
        const natH = img.naturalHeight || 600;
        const maxSide = 1600;
        const scale = Math.min(1, maxSide / Math.max(natW, natH));
        const targetW = Math.max(1, Math.round(natW * scale));
        const targetH = Math.max(1, Math.round(natH * scale));

        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          cleanup();
          resolve(null);
          return;
        }
        ctx.drawImage(img, 0, 0, targetW, targetH);

        const isJpeg =
          input instanceof Blob
            ? /jpe?g/i.test(input.type)
            : /^data:image\/jpe?g/i.test(input);
        const format: 'PNG' | 'JPEG' = isJpeg ? 'JPEG' : 'PNG';
        const dataUrl = canvas.toDataURL(
          format === 'JPEG' ? 'image/jpeg' : 'image/png',
          0.9
        );
        cleanup();
        resolve({ dataUrl, width: natW, height: natH, format });
      } catch {
        cleanup();
        resolve(null);
      }
    };

    img.onerror = () => {
      cleanup();
      resolve(null);
    };

    if (input instanceof Blob) {
      tempUrl = URL.createObjectURL(input);
      img.src = tempUrl;
    } else {
      if (/^https?:\/\//i.test(input)) {
        img.crossOrigin = 'anonymous';
      }
      img.src = input;
    }
  });
}

export function MarkdownWriterView({
  projectId,
  projectName,
  projectDescription,
  sources,
  codes,
  quotations,
  quotationCodes,
  memos,
  graphNodes,
  graphEdges,
  drafts,
  draftFolders,
  onNavigateToQuotation,
  onNavigateToSource,
}: MarkdownWriterViewProps) {
  const { showToast } = useToast();

  const [activeDraftId, setActiveDraftId] = useState<string | null>(null);
  const [titleValue, setTitleValue] = useState('');
  const [contentValue, setContentValue] = useState('');
  const [saveState, setSaveState] = useState<'saved' | 'saving'>('saved');

  const [viewMode, setViewMode] = useState<ViewMode>('preview');
  const [evidenceTab, setEvidenceTab] = useState<EvidenceTab>('quotations');
  const [mobileTab, setMobileTab] = useState<MobileWriterTab>('editor');
  const [leftOpen, setLeftOpen] = useState(true);
  const [rightOpen, setRightOpen] = useState(true);

  const [evidenceSearch, setEvidenceSearch] = useState('');
  const [filterSourceId, setFilterSourceId] = useState<string>('all');
  const [filterCodeId, setFilterCodeId] = useState<string>('all');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);

  // Project images state & insert-image modal
  const [imageUrlBySourceId, setImageUrlBySourceId] = useState<
    Record<string, string>
  >({});
  const [insertImageModalOpen, setInsertImageModalOpen] = useState(false);
  const [imageAltDraft, setImageAltDraft] = useState('');
  const [externalImageUrlDraft, setExternalImageUrlDraft] = useState('');
  const [uploadingImage, setUploadingImage] = useState(false);
  const imageUploadInputRef = useRef<HTMLInputElement | null>(null);
  const sidebarImageInputRef = useRef<HTMLInputElement | null>(null);

  // Insert / edit link modal state
  const [insertLinkModalOpen, setInsertLinkModalOpen] = useState(false);
  const [linkUrlDraft, setLinkUrlDraft] = useState('');
  const [linkTextDraft, setLinkTextDraft] = useState('');
  const [linkError, setLinkError] = useState<string | null>(null);
  const [isEditingExistingLink, setIsEditingExistingLink] = useState(false);
  const linkSelectionRef = useRef<{ start: number; end: number }>({
    start: 0,
    end: 0,
  });

  // Draft folders & drag-and-drop state
  const [draftSearchQuery, setDraftSearchQuery] = useState('');
  const [collapsedFolderIds, setCollapsedFolderIds] = useState<Set<string>>(
    () => new Set()
  );
  const [showNewFolderForm, setShowNewFolderForm] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [newFolderParentId, setNewFolderParentId] = useState('');
  const [savingFolder, setSavingFolder] = useState(false);

  const [openMenuKey, setOpenMenuKey] = useState<string | null>(null);
  const [draggedItem, setDraggedItem] = useState<DraggedDraftItem | null>(null);
  const draggedItemRef = useRef<DraggedDraftItem | null>(null);
  const [dropIndicator, setDropIndicator] = useState<DraftDropIndicator | null>(
    null
  );

  const [movingTarget, setMovingTarget] = useState<
    | { kind: 'draft'; item: Draft }
    | { kind: 'folder'; item: DraftFolder }
    | null
  >(null);
  const [renamingDraft, setRenamingDraft] = useState<Draft | null>(null);
  const [renameDraftTitle, setRenameDraftTitle] = useState('');
  const [renamingFolder, setRenamingFolder] = useState<DraftFolder | null>(
    null
  );
  const [renameFolderName, setRenameFolderName] = useState('');
  const [draftToDelete, setDraftToDelete] = useState<Draft | null>(null);
  const [folderToDelete, setFolderToDelete] = useState<DraftFolder | null>(
    null
  );

  const exportMenuRef = useRef<HTMLDivElement | null>(null);
  const itemMenuRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const previewScrollRef = useRef<HTMLDivElement | null>(null);
  const richEditorRef = useRef<RichMarkdownPreviewEditorHandle | null>(null);
  const pendingDraftFocusRef = useRef<{
    draftId: string;
    position: 'start' | 'after-title';
  } | null>(null);
  const lastSelectionRef = useRef<{ start: number; end: number }>({
    start: 0,
    end: 0,
  });
  const saveTimerRef = useRef<number | null>(null);
  const pendingSaveRef = useRef<{
    draftId: string;
    title: string;
    markdownContent: string;
  } | null>(null);

  const flushPendingSave = useCallback(async () => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const pending = pendingSaveRef.current;
    if (!pending) return;
    pendingSaveRef.current = null;
    try {
      await updateDraft(pending.draftId, {
        title: pending.title,
        markdownContent: pending.markdownContent,
      });
    } finally {
      setSaveState('saved');
    }
  }, []);

  useEffect(() => {
    return () => {
      void flushPendingSave();
    };
  }, [flushPendingSave]);

  useEffect(() => {
    if (!exportMenuOpen) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (
        exportMenuRef.current &&
        !exportMenuRef.current.contains(e.target as Node)
      ) {
        setExportMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setExportMenuOpen(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [exportMenuOpen]);

  useEffect(() => {
    if (!openMenuKey) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (
        itemMenuRef.current &&
        !itemMenuRef.current.contains(e.target as Node)
      ) {
        setOpenMenuKey(null);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenMenuKey(null);
    };
    document.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [openMenuKey]);

  // Keep activeDraftId in sync with drafts list
  useEffect(() => {
    if (drafts.length === 0) {
      setActiveDraftId(null);
      setTitleValue('');
      setContentValue('');
      return;
    }
    const found = drafts.find((d) => d.id === activeDraftId);
    if (!found) {
      const next = drafts[0];
      setActiveDraftId(next.id);
      setTitleValue(next.title);
      setContentValue(next.markdownContent);
      setSaveState('saved');
    }
  }, [drafts, activeDraftId]);

  const activeDraft = useMemo(
    () => drafts.find((d) => d.id === activeDraftId) ?? null,
    [drafts, activeDraftId]
  );

  // Sync incoming external changes (e.g. from GitHub pull) when there are no local unsaved edits
  useEffect(() => {
    if (!activeDraft) return;
    if (
      pendingSaveRef.current &&
      pendingSaveRef.current.draftId === activeDraft.id
    ) {
      return;
    }
    setTitleValue(activeDraft.title);
    setContentValue(activeDraft.markdownContent);
  }, [activeDraft?.id, activeDraft?.title, activeDraft?.markdownContent]);

  const scheduleSave = useCallback(
    (draftId: string, nextTitle: string, nextContent: string) => {
      pendingSaveRef.current = {
        draftId,
        title: nextTitle,
        markdownContent: nextContent,
      };
      setSaveState('saving');
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
      }
      saveTimerRef.current = window.setTimeout(() => {
        void flushPendingSave();
      }, 450);
    },
    [flushPendingSave]
  );

  // Focus and scroll the viewer into newly created drafts once mounted and hydrated
  useEffect(() => {
    const pending = pendingDraftFocusRef.current;
    if (!pending || activeDraft?.id !== pending.draftId) return;
    pendingDraftFocusRef.current = null;

    const rafId = window.requestAnimationFrame(() => {
      if (previewScrollRef.current) {
        previewScrollRef.current.scrollTop = 0;
      }
      if (viewMode === 'preview') {
        richEditorRef.current?.focusDocument(pending.position);
      } else if (textareaRef.current) {
        const ta = textareaRef.current;
        ta.focus();
        const pos = pending.position === 'start' ? 0 : ta.value.length;
        ta.setSelectionRange(pos, pos);
        ta.scrollTop = 0;
        lastSelectionRef.current = { start: pos, end: pos };
      }
    });

    return () => window.cancelAnimationFrame(rafId);
  }, [activeDraft?.id, contentValue, viewMode]);

  const handleSelectDraft = async (draft: Draft) => {
    if (draft.id === activeDraftId) {
      setMobileTab('editor');
      return;
    }
    await flushPendingSave();
    setActiveDraftId(draft.id);
    setTitleValue(draft.title);
    setContentValue(draft.markdownContent);
    setSaveState('saved');
    setMobileTab('editor');
    window.requestAnimationFrame(() => {
      if (previewScrollRef.current) previewScrollRef.current.scrollTop = 0;
      if (textareaRef.current) textareaRef.current.scrollTop = 0;
    });
  };

  const sourceById = useMemo(
    () => new Map(sources.map((s) => [s.id, s])),
    [sources]
  );
  const codeById = useMemo(
    () => new Map(codes.map((c) => [c.id, c])),
    [codes]
  );
  const quotationById = useMemo(
    () => new Map(quotations.map((q) => [q.id, q])),
    [quotations]
  );

  const codeIdsByQuotation = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const link of quotationCodes) {
      const arr = map.get(link.quotationId) ?? [];
      arr.push(link.codeId);
      map.set(link.quotationId, arr);
    }
    return map;
  }, [quotationCodes]);

  const quotationIdsByCode = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const link of quotationCodes) {
      const arr = map.get(link.codeId) ?? [];
      arr.push(link.quotationId);
      map.set(link.codeId, arr);
    }
    return map;
  }, [quotationCodes]);

  const flatCodes = useMemo(() => flattenCodeTree(codes), [codes]);

  const imageSources = useMemo(
    () => sources.filter((s) => s.type === 'image'),
    [sources]
  );

  const imageSourcesKey = useMemo(
    () => imageSources.map((s) => `${s.id}:${s.updatedAt}`).join('|'),
    [imageSources]
  );

  useEffect(() => {
    let cancelled = false;
    const createdUrls: string[] = [];

    const loadImages = async () => {
      if (imageSources.length === 0) {
        setImageUrlBySourceId({});
        return;
      }
      const records = await db.mediaBlobs.bulkGet(
        imageSources.map((s) => s.id)
      );
      if (cancelled) return;
      const nextMap: Record<string, string> = {};
      records.forEach((rec, idx) => {
        const src = imageSources[idx];
        if (!src) return;
        if (rec?.blob) {
          const url = URL.createObjectURL(rec.blob);
          createdUrls.push(url);
          nextMap[src.id] = url;
        } else if (src.url) {
          nextMap[src.id] = src.url;
        }
      });
      setImageUrlBySourceId(nextMap);
    };

    void loadImages();

    return () => {
      cancelled = true;
      createdUrls.forEach((url) => URL.revokeObjectURL(url));
    };
  }, [imageSourcesKey]);

  const quotationCountBySource = useMemo(() => {
    const map = new Map<string, number>();
    for (const q of quotations) {
      map.set(q.sourceId, (map.get(q.sourceId) ?? 0) + 1);
    }
    return map;
  }, [quotations]);

  const draftFolderMaps = useMemo(
    () => buildDraftFolderMaps(draftFolders, drafts),
    [draftFolders, drafts]
  );

  const flatDraftFolderOptions = useMemo(
    () => flattenDraftFolderOptions(draftFolders),
    [draftFolders]
  );

  const validParentFolderOptions = useMemo(
    () =>
      flatDraftFolderOptions.filter(
        (opt) => opt.depthIndex + 1 < MAX_DRAFT_FOLDER_DEPTH
      ),
    [flatDraftFolderOptions]
  );

  const draftSearchVisibility = useMemo(() => {
    const q = draftSearchQuery.trim().toLowerCase();
    if (!q) return null;

    const visibleDraftIds = new Set<string>();
    const visibleFolderIds = new Set<string>();

    for (const d of drafts) {
      if (d.title.toLowerCase().includes(q)) {
        visibleDraftIds.add(d.id);
        if (d.folderId && draftFolderMaps.folderById.has(d.folderId)) {
          visibleFolderIds.add(d.folderId);
          for (const anc of getDraftFolderAncestorIds(
            d.folderId,
            draftFolderMaps.folderById
          )) {
            visibleFolderIds.add(anc);
          }
        }
      }
    }

    for (const f of draftFolders) {
      if (f.name.toLowerCase().includes(q)) {
        visibleFolderIds.add(f.id);
        for (const anc of getDraftFolderAncestorIds(
          f.id,
          draftFolderMaps.folderById
        )) {
          visibleFolderIds.add(anc);
        }
      }
    }

    return { visibleDraftIds, visibleFolderIds };
  }, [draftSearchQuery, drafts, draftFolders, draftFolderMaps.folderById]);

  const DRAFT_DRAG_MIME = 'application/x-serendipia-draft-drag';

  const startInternalDrag = (
    e: React.DragEvent,
    item: DraggedDraftItem
  ) => {
    e.stopPropagation();
    draggedItemRef.current = item;
    setDraggedItem(item);
    e.dataTransfer.effectAllowed = 'move';
    try {
      e.dataTransfer.setData(DRAFT_DRAG_MIME, JSON.stringify(item));
      e.dataTransfer.setData('text/plain', item.id);
    } catch {
      // Ref fallback handles restricted environments
    }
  };

  const endInternalDrag = () => {
    draggedItemRef.current = null;
    setDraggedItem(null);
    setDropIndicator(null);
  };

  const resolveDraggedItem = (e?: React.DragEvent): DraggedDraftItem | null => {
    if (draggedItemRef.current) return draggedItemRef.current;
    if (draggedItem) return draggedItem;
    if (e) {
      try {
        const raw = e.dataTransfer.getData(DRAFT_DRAG_MIME);
        if (raw) {
          const parsed = JSON.parse(raw) as DraggedDraftItem;
          if (
            parsed &&
            (parsed.kind === 'draft' || parsed.kind === 'folder') &&
            typeof parsed.id === 'string'
          ) {
            return parsed;
          }
        }
      } catch {
        // Ignore malformed payload
      }
    }
    return null;
  };

  const handleCreateBlankDraft = async (targetFolderId?: string) => {
    await flushPendingSave();
    const index = drafts.length + 1;
    const created = await createDraft({
      projectId,
      title: `Informe ${index}`,
      markdownContent: `# Informe ${index}\n\n`,
      folderId: targetFolderId,
    });
    if (targetFolderId) {
      setCollapsedFolderIds((prev) => {
        const next = new Set(prev);
        next.delete(targetFolderId);
        return next;
      });
    }
    pendingDraftFocusRef.current = {
      draftId: created.id,
      position: 'after-title',
    };
    setActiveDraftId(created.id);
    setTitleValue(created.title);
    setContentValue(created.markdownContent);
    setSaveState('saved');
    setMobileTab('editor');
    showToast('Borrador creado', { variant: 'success' });
  };

  const handleGenerateTemplateDraft = async () => {
    await flushPendingSave();
    const generated = generateProjectReportTemplate({
      projectName,
      projectDescription,
      sources,
      codes,
      quotations,
      codeIdsByQuotation,
      quotationIdsByCode,
      memos,
      graphNodes,
      graphEdges,
    });
    const created = await createDraft({
      projectId,
      title: `Informe — ${projectName}`,
      markdownContent: generated,
    });
    pendingDraftFocusRef.current = {
      draftId: created.id,
      position: 'start',
    };
    setActiveDraftId(created.id);
    setTitleValue(created.title);
    setContentValue(created.markdownContent);
    setSaveState('saved');
    setMobileTab('editor');
    showToast('Informe base generado desde tu análisis', {
      description: 'Podés editar libremente e insertar más citas y códigos.',
      variant: 'success',
    });
  };

  const handleCreateFolderSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFolderName.trim() || savingFolder) return;
    setSavingFolder(true);
    try {
      const created = await createDraftFolder({
        projectId,
        name: newFolderName,
        parentId: newFolderParentId || undefined,
      });
      if (newFolderParentId) {
        setCollapsedFolderIds((prev) => {
          const next = new Set(prev);
          next.delete(newFolderParentId);
          return next;
        });
      }
      setNewFolderName('');
      setNewFolderParentId('');
      setShowNewFolderForm(false);
      showToast(`Carpeta «${created.name}» creada`, { variant: 'success' });
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'No se pudo crear la carpeta',
        { variant: 'error' }
      );
    } finally {
      setSavingFolder(false);
    }
  };

  const handleRenameDraftSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renamingDraft || !renameDraftTitle.trim()) return;
    try {
      await flushPendingSave();
      await updateDraft(renamingDraft.id, { title: renameDraftTitle });
      if (renamingDraft.id === activeDraftId) {
        setTitleValue(renameDraftTitle.trim());
      }
      setRenamingDraft(null);
      showToast('Nombre actualizado', { variant: 'success' });
    } catch {
      showToast('Error al renombrar el borrador', { variant: 'error' });
    }
  };

  const handleRenameFolderSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renamingFolder || !renameFolderName.trim()) return;
    try {
      await updateDraftFolder(renamingFolder.id, { name: renameFolderName });
      setRenamingFolder(null);
      showToast('Carpeta renombrada', { variant: 'success' });
    } catch {
      showToast('No se pudo renombrar la carpeta', { variant: 'error' });
    }
  };

  const handleConfirmDeleteDraft = async () => {
    if (!draftToDelete) return;
    const deletingId = draftToDelete.id;
    if (pendingSaveRef.current?.draftId === deletingId) {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      pendingSaveRef.current = null;
    }
    await deleteDraft(deletingId);
    setDraftToDelete(null);
    if (activeDraftId === deletingId) {
      setActiveDraftId(null);
    }
    showToast('Borrador eliminado', { variant: 'info' });
  };

  const handleConfirmDeleteFolder = async () => {
    if (!folderToDelete) return;
    try {
      await deleteDraftFolder(folderToDelete.id);
      showToast(`Carpeta «${folderToDelete.name}» eliminada`, {
        variant: 'info',
      });
    } catch {
      showToast('No se pudo eliminar la carpeta', { variant: 'error' });
    } finally {
      setFolderToDelete(null);
    }
  };

  const toggleFolderCollapsed = (folderId: string) => {
    setCollapsedFolderIds((prev) => {
      const next = new Set(prev);
      if (next.has(folderId)) next.delete(folderId);
      else next.add(folderId);
      return next;
    });
  };

  const handleDropOnDraft = async (
    item: DraggedDraftItem | null,
    targetDraft: Draft,
    siblings: Draft[],
    targetIdxInSiblings: number,
    position: 'before' | 'after'
  ) => {
    if (!item || item.kind !== 'draft') return;
    if (item.id === targetDraft.id) return;

    const targetFolderId =
      targetDraft.folderId && draftFolderMaps.folderById.has(targetDraft.folderId)
        ? targetDraft.folderId
        : undefined;

    const filteredSiblings = siblings.filter((d) => d.id !== item.id);
    const adjustedTargetIdx = filteredSiblings.findIndex(
      (d) => d.id === targetDraft.id
    );
    const baseIdx =
      adjustedTargetIdx >= 0 ? adjustedTargetIdx : targetIdxInSiblings;
    const insertIndex = position === 'before' ? baseIdx : baseIdx + 1;

    endInternalDrag();

    try {
      await moveDraftToPosition({
        projectId,
        draftId: item.id,
        targetFolderId,
        targetIndex: insertIndex,
      });
    } catch {
      showToast('No se pudo reordenar el borrador', { variant: 'error' });
    }
  };

  const handleDropOnFolder = async (
    item: DraggedDraftItem | null,
    folder: DraftFolder
  ) => {
    if (!item) return;
    endInternalDrag();

    try {
      if (item.kind === 'draft') {
        await moveDraftToPosition({
          projectId,
          draftId: item.id,
          targetFolderId: folder.id,
        });
        setCollapsedFolderIds((prev) => {
          const next = new Set(prev);
          next.delete(folder.id);
          return next;
        });
        showToast(`Borrador movido a «${folder.name}»`, { variant: 'success' });
      } else if (item.kind === 'folder' && item.id !== folder.id) {
        const check = canMoveDraftFolderToParent(
          item.id,
          folder.id,
          draftFolders
        );
        if (!check.allowed) {
          showToast(check.reason || 'No se pudo mover la carpeta', {
            variant: 'error',
          });
          return;
        }
        await updateDraftFolder(item.id, { parentId: folder.id });
        setCollapsedFolderIds((prev) => {
          const next = new Set(prev);
          next.delete(folder.id);
          return next;
        });
        showToast(`Carpeta movida a «${folder.name}»`, { variant: 'success' });
      }
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'No se pudo mover el elemento',
        { variant: 'error' }
      );
    }
  };

  const handleDropOnRoot = async (item: DraggedDraftItem | null) => {
    if (!item) return;
    endInternalDrag();

    try {
      if (item.kind === 'draft') {
        await moveDraftToPosition({
          projectId,
          draftId: item.id,
          targetFolderId: undefined,
        });
        showToast('Borrador movido al nivel raíz', { variant: 'success' });
      } else if (item.kind === 'folder') {
        await updateDraftFolder(item.id, { parentId: null });
        showToast('Carpeta movida al nivel raíz', { variant: 'success' });
      }
    } catch {
      showToast('No se pudo mover al nivel raíz', { variant: 'error' });
    }
  };

  const handleMoveToDestination = async (destinationFolderId: string | null) => {
    if (!movingTarget) return;
    try {
      if (movingTarget.kind === 'draft') {
        await moveDraftToPosition({
          projectId,
          draftId: movingTarget.item.id,
          targetFolderId: destinationFolderId ?? undefined,
        });
        if (destinationFolderId) {
          setCollapsedFolderIds((prev) => {
            const next = new Set(prev);
            next.delete(destinationFolderId);
            return next;
          });
        }
        showToast('Borrador movido', { variant: 'success' });
      } else {
        await updateDraftFolder(movingTarget.item.id, {
          parentId: destinationFolderId,
        });
        if (destinationFolderId) {
          setCollapsedFolderIds((prev) => {
            const next = new Set(prev);
            next.delete(destinationFolderId);
            return next;
          });
        }
        showToast('Carpeta movida', { variant: 'success' });
      }
      setMovingTarget(null);
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'No se pudo mover el elemento',
        { variant: 'error' }
      );
    }
  };

  const handleTitleChange = (next: string) => {
    setTitleValue(next);
    if (activeDraftId) {
      scheduleSave(activeDraftId, next, contentValue);
    }
  };

  const handleContentChange = (next: string) => {
    setContentValue(next);
    if (activeDraftId) {
      scheduleSave(activeDraftId, titleValue, next);
    }
  };

  const updateTextareaSelection = () => {
    const el = textareaRef.current;
    if (!el) return;
    lastSelectionRef.current = {
      start: el.selectionStart,
      end: el.selectionEnd,
    };
  };

  const insertSnippetAtCursor = useCallback(
    async (snippet: string, ensureBlockSpacing = true) => {
      let targetDraftId = activeDraftId;
      let baseContent = contentValue;
      let baseTitle = titleValue;

      if (!targetDraftId) {
        const created = await createDraft({
          projectId,
          title: `Informe — ${projectName}`,
          markdownContent: '',
        });
        targetDraftId = created.id;
        baseTitle = created.title;
        baseContent = '';
        setActiveDraftId(created.id);
        setTitleValue(created.title);
      }

      setMobileTab('editor');

      if (viewMode === 'preview') {
        if (richEditorRef.current) {
          richEditorRef.current.insertMarkdownSnippet(snippet);
          return;
        }
        // Draft was just created and RichMarkdownPreviewEditor is mounting
        const createdId = targetDraftId;
        const createdTitle = baseTitle;
        const nextContent = baseContent
          ? `${baseContent.trimEnd()}\n\n${snippet}`
          : snippet;
        setContentValue(nextContent);
        scheduleSave(createdId, createdTitle, nextContent);
        window.requestAnimationFrame(() => {
          richEditorRef.current?.focus();
        });
        return;
      }

      const el = textareaRef.current;
      const start = el ? el.selectionStart : lastSelectionRef.current.start;
      const end = el ? el.selectionEnd : lastSelectionRef.current.end;
      const clampedStart = Math.max(0, Math.min(start, baseContent.length));
      const clampedEnd = Math.max(clampedStart, Math.min(end, baseContent.length));

      const before = baseContent.slice(0, clampedStart);
      const after = baseContent.slice(clampedEnd);

      let prefix = '';
      let suffix = '';
      if (ensureBlockSpacing) {
        if (before.length > 0 && !before.endsWith('\n\n')) {
          prefix = before.endsWith('\n') ? '\n' : '\n\n';
        }
        if (after.length > 0 && !after.startsWith('\n\n')) {
          suffix = after.startsWith('\n') ? '\n' : '\n\n';
        } else if (after.length === 0) {
          suffix = '\n';
        }
      }

      const insertion = `${prefix}${snippet}${suffix}`;
      const nextContent = `${before}${insertion}${after}`;
      const nextCursor = before.length + insertion.length;

      setContentValue(nextContent);
      scheduleSave(targetDraftId, baseTitle, nextContent);
      lastSelectionRef.current = { start: nextCursor, end: nextCursor };

      window.requestAnimationFrame(() => {
        const ta = textareaRef.current;
        if (ta) {
          ta.focus();
          ta.setSelectionRange(nextCursor, nextCursor);
        }
      });
    },
    [
      activeDraftId,
      contentValue,
      titleValue,
      projectId,
      projectName,
      viewMode,
      scheduleSave,
    ]
  );

  const wrapSelection = useCallback(
    (beforeToken: string, afterToken: string, placeholder: string) => {
      if (!activeDraftId) return;
      if (viewMode === 'preview') setViewMode('split');

      const el = textareaRef.current;
      const start = el ? el.selectionStart : contentValue.length;
      const end = el ? el.selectionEnd : contentValue.length;
      const selected = contentValue.slice(start, end) || placeholder;

      const nextContent =
        contentValue.slice(0, start) +
        beforeToken +
        selected +
        afterToken +
        contentValue.slice(end);

      setContentValue(nextContent);
      scheduleSave(activeDraftId, titleValue, nextContent);

      const selStart = start + beforeToken.length;
      const selEnd = selStart + selected.length;
      lastSelectionRef.current = { start: selStart, end: selEnd };

      window.requestAnimationFrame(() => {
        const ta = textareaRef.current;
        if (ta) {
          ta.focus();
          ta.setSelectionRange(selStart, selEnd);
        }
      });
    },
    [activeDraftId, contentValue, titleValue, viewMode, scheduleSave]
  );

  const prefixCurrentLines = useCallback(
    (prefix: string, defaultText: string) => {
      if (!activeDraftId) return;
      if (viewMode === 'preview') setViewMode('split');

      const el = textareaRef.current;
      const start = el ? el.selectionStart : contentValue.length;
      const end = el ? el.selectionEnd : contentValue.length;

      const lineStart = contentValue.lastIndexOf('\n', Math.max(0, start - 1)) + 1;
      const nextNewline = contentValue.indexOf('\n', end);
      const lineEnd = nextNewline === -1 ? contentValue.length : nextNewline;

      const block = contentValue.slice(lineStart, lineEnd);
      const formatted = block.trim()
        ? block
            .split('\n')
            .map((l) => `${prefix}${l}`)
            .join('\n')
        : `${prefix}${defaultText}`;

      const nextContent =
        contentValue.slice(0, lineStart) + formatted + contentValue.slice(lineEnd);
      const cursorPos = lineStart + formatted.length;

      setContentValue(nextContent);
      scheduleSave(activeDraftId, titleValue, nextContent);
      lastSelectionRef.current = { start: cursorPos, end: cursorPos };

      window.requestAnimationFrame(() => {
        const ta = textareaRef.current;
        if (ta) {
          ta.focus();
          ta.setSelectionRange(cursorPos, cursorPos);
        }
      });
    },
    [activeDraftId, contentValue, titleValue, viewMode, scheduleSave]
  );

  const adjustLinesIndent = useCallback(
    (direction: 'indent' | 'outdent') => {
      if (!activeDraftId) return;
      if (viewMode === 'preview') setViewMode('split');

      const el = textareaRef.current;
      const start = el ? el.selectionStart : lastSelectionRef.current.start;
      const end = el ? el.selectionEnd : lastSelectionRef.current.end;

      const blockStart =
        contentValue.lastIndexOf('\n', Math.max(0, start - 1)) + 1;
      const searchEndFrom =
        end > start && contentValue[end - 1] === '\n' ? end - 1 : end;
      const nextNewline = contentValue.indexOf('\n', searchEndFrom);
      const blockEnd = nextNewline === -1 ? contentValue.length : nextNewline;

      const rawBlock = contentValue.slice(blockStart, blockEnd);
      const lines = rawBlock.split('\n');

      let firstLineDelta = 0;
      let totalDelta = 0;
      const updatedLines = lines.map((line, idx) => {
        if (direction === 'indent') {
          if (idx === 0) firstLineDelta = 2;
          totalDelta += 2;
          return `  ${line}`;
        }
        const match = /^( {1,2}|\t)/.exec(line);
        const removed = match ? match[0].length : 0;
        if (idx === 0) firstLineDelta = -removed;
        totalDelta -= removed;
        return removed > 0 ? line.slice(removed) : line;
      });

      const nextContent =
        contentValue.slice(0, blockStart) +
        updatedLines.join('\n') +
        contentValue.slice(blockEnd);

      const nextSelStart = Math.max(blockStart, start + firstLineDelta);
      const nextSelEnd = Math.max(nextSelStart, end + totalDelta);

      setContentValue(nextContent);
      scheduleSave(activeDraftId, titleValue, nextContent);
      lastSelectionRef.current = { start: nextSelStart, end: nextSelEnd };

      window.requestAnimationFrame(() => {
        const ta = textareaRef.current;
        if (ta) {
          ta.focus();
          ta.setSelectionRange(nextSelStart, nextSelEnd);
        }
      });
    },
    [activeDraftId, contentValue, titleValue, viewMode, scheduleSave]
  );

  const handleEditorKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'b') {
      e.preventDefault();
      wrapSelection('**', '**', 'texto en negrita');
      return;
    }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'i') {
      e.preventDefault();
      wrapSelection('*', '*', 'texto en cursiva');
      return;
    }
    if (e.key === 'Tab') {
      e.preventDefault();
      const el = e.currentTarget;
      const start = el.selectionStart;
      const end = el.selectionEnd;

      if (e.shiftKey) {
        adjustLinesIndent('outdent');
        return;
      }

      const lineStart = contentValue.lastIndexOf('\n', Math.max(0, start - 1)) + 1;
      const nextNewline = contentValue.indexOf('\n', start);
      const lineEnd = nextNewline === -1 ? contentValue.length : nextNewline;
      const currentLine = contentValue.slice(lineStart, lineEnd);
      const isMultiLine = contentValue.slice(start, end).includes('\n');
      const isListLine = /^[ \t]*([-*+]|\d+\.)\s/.test(currentLine);

      if (isMultiLine || isListLine) {
        adjustLinesIndent('indent');
        return;
      }

      const nextContent =
        contentValue.slice(0, start) + '  ' + contentValue.slice(end);
      setContentValue(nextContent);
      if (activeDraftId) {
        scheduleSave(activeDraftId, titleValue, nextContent);
      }
      window.requestAnimationFrame(() => {
        if (textareaRef.current) {
          textareaRef.current.selectionStart = start + 2;
          textareaRef.current.selectionEnd = start + 2;
        }
      });
      return;
    }
    if (
      e.key === 'Enter' &&
      !e.shiftKey &&
      !e.ctrlKey &&
      !e.metaKey &&
      !e.altKey
    ) {
      const el = e.currentTarget;
      const start = el.selectionStart;
      const end = el.selectionEnd;
      if (start !== end) return;

      const lineStart = contentValue.lastIndexOf('\n', Math.max(0, start - 1)) + 1;
      const lineEndIdx = contentValue.indexOf('\n', start);
      const lineEnd = lineEndIdx === -1 ? contentValue.length : lineEndIdx;
      const currentLine = contentValue.slice(lineStart, lineEnd);
      const match = /^([ \t]*)([-*+]|\d+\.)(\s+)(.*)$/.exec(currentLine);
      if (!match) return;

      const indent = match[1];
      const marker = match[2];
      const spacing = match[3];
      const itemBody = match[4];
      const prefixLen = indent.length + marker.length + spacing.length;
      const cursorInLine = start - lineStart;

      // Let normal Enter work if cursor is inside the prefix before the item text
      if (cursorInLine < prefixLen) return;

      e.preventDefault();
      if (!itemBody.trim()) {
        // Pressing Enter on an empty list item outdents one level or exits the list
        if (indent.length > 0) {
          adjustLinesIndent('outdent');
        } else {
          const nextContent =
            contentValue.slice(0, lineStart) + contentValue.slice(lineEnd);
          setContentValue(nextContent);
          if (activeDraftId) {
            scheduleSave(activeDraftId, titleValue, nextContent);
          }
          window.requestAnimationFrame(() => {
            if (textareaRef.current) {
              textareaRef.current.setSelectionRange(lineStart, lineStart);
            }
          });
        }
        return;
      }

      const nextMarker = /^\d+\.$/.test(marker)
        ? `${parseInt(marker, 10) + 1}.`
        : marker;
      const insertion = `\n${indent}${nextMarker} `;
      const nextContent =
        contentValue.slice(0, start) + insertion + contentValue.slice(end);
      const nextCursor = start + insertion.length;

      setContentValue(nextContent);
      if (activeDraftId) {
        scheduleSave(activeDraftId, titleValue, nextContent);
      }
      lastSelectionRef.current = { start: nextCursor, end: nextCursor };
      window.requestAnimationFrame(() => {
        if (textareaRef.current) {
          textareaRef.current.setSelectionRange(nextCursor, nextCursor);
        }
      });
    }
  };

  const resolveReportImagesForExport = useCallback(
    async (markdown: string): Promise<Map<string, ResolvedReportImage>> => {
      const blocks = parseMarkdownBlocks(markdown);
      const uniqueSrcs = Array.from(
        new Set(
          blocks
            .filter(
              (b): b is Extract<MarkdownBlock, { type: 'image' }> =>
                b.type === 'image'
            )
            .map((b) => b.src)
        )
      );
      const map = new Map<string, ResolvedReportImage>();
      await Promise.all(
        uniqueSrcs.map(async (src) => {
          if (src.startsWith('serendipia-img://')) {
            const sourceId = src.slice('serendipia-img://'.length).trim();
            const record = await getMediaBlob(sourceId);
            if (record?.blob) {
              const converted = await blobOrUrlToReportImage(record.blob);
              if (converted) map.set(src, converted);
            }
          } else {
            const converted = await blobOrUrlToReportImage(src);
            if (converted) map.set(src, converted);
          }
        })
      );
      return map;
    },
    []
  );

  const handleCopyMarkdown = async () => {
    setExportMenuOpen(false);
    if (!contentValue.trim()) return;
    try {
      await navigator.clipboard.writeText(contentValue);
      setCopiedId('markdown');
      window.setTimeout(() => setCopiedId(null), 1600);
      showToast('Contenido Markdown copiado al portapapeles', {
        variant: 'success',
      });
    } catch {
      showToast('No se pudo copiar al portapapeles', { variant: 'error' });
    }
  };

  const handleExportPdf = async () => {
    setExportMenuOpen(false);
    await flushPendingSave();
    const title = titleValue || 'Informe';
    const filename = `${slugifyFilename(title)}.pdf`;
    try {
      const resolvedImages = await resolveReportImagesForExport(contentValue);
      downloadMarkdownAsPdf(
        title,
        projectName,
        contentValue,
        filename,
        resolvedImages
      );
      showToast(`Descargado ${filename}`, { variant: 'success' });
    } catch {
      showToast('No se pudo generar el archivo PDF', { variant: 'error' });
    }
  };

  const handleExportMarkdown = async () => {
    setExportMenuOpen(false);
    await flushPendingSave();
    const filename = `${slugifyFilename(titleValue || projectName)}.md`;
    downloadTextFile(filename, contentValue, 'text/markdown;charset=utf-8');
    showToast(`Descargado ${filename}`, { variant: 'success' });
  };

  const handleToolbarHeading = useCallback(
    (level: 1 | 2 | 3 | 4, defaultText: string) => {
      if (!activeDraftId) return;
      if (viewMode === 'preview') {
        richEditorRef.current?.applyHeading(level);
        return;
      }
      prefixCurrentLines(`${'#'.repeat(level)} `, defaultText);
    },
    [activeDraftId, viewMode, prefixCurrentLines]
  );

  const handleToolbarInline = useCallback(
    (format: 'bold' | 'italic', token: string, placeholder: string) => {
      if (!activeDraftId) return;
      if (viewMode === 'preview') {
        richEditorRef.current?.applyInlineFormat(format);
        return;
      }
      wrapSelection(token, token, placeholder);
    },
    [activeDraftId, viewMode, wrapSelection]
  );

  const handleToolbarBlockquote = useCallback(() => {
    if (!activeDraftId) return;
    if (viewMode === 'preview') {
      richEditorRef.current?.toggleBlockquote();
      return;
    }
    prefixCurrentLines('> ', 'Cita textual');
  }, [activeDraftId, viewMode, prefixCurrentLines]);

  const handleToolbarList = useCallback(
    (type: 'ul' | 'ol') => {
      if (!activeDraftId) return;
      if (viewMode === 'preview') {
        richEditorRef.current?.toggleList(type);
        return;
      }
      prefixCurrentLines(
        type === 'ul' ? '- ' : '1. ',
        type === 'ul' ? 'Elemento de lista' : 'Primer punto'
      );
    },
    [activeDraftId, viewMode, prefixCurrentLines]
  );

  const handleToolbarIndent = useCallback(
    (direction: 'indent' | 'outdent') => {
      if (!activeDraftId) return;
      if (viewMode === 'preview') {
        richEditorRef.current?.adjustIndent(direction);
        return;
      }
      adjustLinesIndent(direction);
    },
    [activeDraftId, viewMode, adjustLinesIndent]
  );

  const handleToolbarHr = useCallback(() => {
    if (!activeDraftId) return;
    if (viewMode === 'preview') {
      richEditorRef.current?.insertHorizontalRule();
      return;
    }
    void insertSnippetAtCursor('---');
  }, [activeDraftId, viewMode, insertSnippetAtCursor]);

  const handleOpenLinkModal = useCallback(() => {
    if (!activeDraftId) return;
    setLinkError(null);
    if (viewMode === 'preview' && richEditorRef.current) {
      const info = richEditorRef.current.getSelectedLinkInfo();
      setLinkTextDraft(info.text);
      setLinkUrlDraft(info.href);
      setIsEditingExistingLink(info.isEditingExisting);
    } else {
      const el = textareaRef.current;
      const start = el ? el.selectionStart : lastSelectionRef.current.start;
      const end = el ? el.selectionEnd : lastSelectionRef.current.end;
      const clampedStart = Math.max(0, Math.min(start, contentValue.length));
      const clampedEnd = Math.max(clampedStart, Math.min(end, contentValue.length));
      linkSelectionRef.current = { start: clampedStart, end: clampedEnd };
      setLinkTextDraft(contentValue.slice(clampedStart, clampedEnd));
      setLinkUrlDraft('');
      setIsEditingExistingLink(false);
    }
    setInsertLinkModalOpen(true);
  }, [activeDraftId, viewMode, contentValue]);

  const normalizeLinkUrl = (raw: string): { url?: string; error?: string } => {
    const trimmed = raw.trim();
    if (!trimmed) {
      return { error: 'Ingresá una URL para el enlace.' };
    }
    if (/^(javascript|data|vbscript):/i.test(trimmed)) {
      return { error: 'El protocolo de la URL no está permitido.' };
    }
    if (/^(https?:|mailto:|#|\/)/i.test(trimmed)) {
      return { url: trimmed };
    }
    if (!trimmed.includes(':') && /\S+\.\S+/.test(trimmed)) {
      return { url: `https://${trimmed}` };
    }
    return {
      error: 'Usá una URL válida (por ejemplo, https://ejemplo.com o mailto:correo@ejemplo.com).',
    };
  };

  const handleInsertLinkSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeDraftId) return;
    const { url, error } = normalizeLinkUrl(linkUrlDraft);
    if (error || !url) {
      setLinkError(error || 'URL inválida.');
      return;
    }
    const label = linkTextDraft.trim() || url;
    setInsertLinkModalOpen(false);
    setLinkError(null);

    if (viewMode === 'preview') {
      window.requestAnimationFrame(() => {
        richEditorRef.current?.insertOrUpdateLink(url, label);
      });
      return;
    }

    const { start, end } = linkSelectionRef.current;
    const safeLabel = label.replace(/\[/g, '\\[').replace(/\]/g, '\\]');
    const markdownLink = `[${safeLabel}](${url})`;
    const nextContent =
      contentValue.slice(0, start) + markdownLink + contentValue.slice(end);
    const cursorPos = start + markdownLink.length;
    setContentValue(nextContent);
    scheduleSave(activeDraftId, titleValue, nextContent);
    lastSelectionRef.current = { start: cursorPos, end: cursorPos };

    window.requestAnimationFrame(() => {
      const ta = textareaRef.current;
      if (ta) {
        ta.focus();
        ta.setSelectionRange(cursorPos, cursorPos);
      }
    });
  };

  const handleRemoveLink = () => {
    setInsertLinkModalOpen(false);
    setLinkError(null);
    if (viewMode === 'preview') {
      window.requestAnimationFrame(() => {
        richEditorRef.current?.removeActiveLink();
      });
    }
  };

  const handleExportDoc = async () => {
    setExportMenuOpen(false);
    await flushPendingSave();
    const title = titleValue || 'Informe';
    const filename = `${slugifyFilename(title)}.doc`;
    try {
      const resolvedImages = await resolveReportImagesForExport(contentValue);
      const res = await downloadMarkdownAsDoc(
        title,
        projectName,
        contentValue,
        filename,
        resolvedImages
      );
      if (!res.canceled) {
        showToast(`Descargado ${filename}`, { variant: 'success' });
      }
    } catch {
      showToast('No se pudo generar el documento Word (.doc)', {
        variant: 'error',
      });
    }
  };

  const handleExportOdt = async () => {
    setExportMenuOpen(false);
    await flushPendingSave();
    const title = titleValue || 'Informe';
    const filename = `${slugifyFilename(title)}.odt`;
    try {
      const resolvedImages = await resolveReportImagesForExport(contentValue);
      const res = await downloadMarkdownAsOdt(
        title,
        projectName,
        contentValue,
        filename,
        resolvedImages
      );
      if (!res.canceled) {
        showToast(`Descargado ${filename}`, { variant: 'success' });
      }
    } catch {
      showToast('No se pudo generar el documento OpenDocument (.odt)', {
        variant: 'error',
      });
    }
  };

  const handleExportHtml = async () => {
    setExportMenuOpen(false);
    await flushPendingSave();
    const title = titleValue || 'Informe';
    const resolvedImages = await resolveReportImagesForExport(contentValue);
    const html = buildStandaloneHtmlReport(
      title,
      projectName,
      contentValue,
      resolvedImages
    );
    const filename = `${slugifyFilename(title)}.html`;
    downloadTextFile(filename, html, 'text/html;charset=utf-8');
    showToast(`Descargado ${filename}`, { variant: 'success' });
  };

  const headings = useMemo(
    () => extractMarkdownHeadings(contentValue),
    [contentValue]
  );

  const wordCount = useMemo(() => countWords(contentValue), [contentValue]);
  const charCount = contentValue.length;
  const readMinutes = Math.max(1, Math.ceil(wordCount / 200));

  const jumpToHeading = (headingId: string, lineIndex: number) => {
    setMobileTab('editor');

    const scrolledViaRich = richEditorRef.current?.scrollToHeading(headingId);
    if (!scrolledViaRich) {
      const previewEl = document.getElementById(`preview-${headingId}`);
      if (previewEl) {
        previewEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }

    const ta = textareaRef.current;
    if (ta) {
      const lines = contentValue.replace(/\r\n/g, '\n').split('\n');
      let charOffset = 0;
      for (let i = 0; i < lineIndex && i < lines.length; i++) {
        charOffset += lines[i].length + 1;
      }
      ta.focus();
      ta.setSelectionRange(charOffset, charOffset);
      const lineRatio = lines.length > 1 ? lineIndex / lines.length : 0;
      ta.scrollTop = Math.max(0, ta.scrollHeight * lineRatio - 24);
      lastSelectionRef.current = { start: charOffset, end: charOffset };
    }
  };

  // Filtered evidence
  const normalizedQuery = evidenceSearch.trim().toLowerCase();

  const filteredQuotations = useMemo(() => {
    return quotations.filter((q) => {
      if (filterSourceId !== 'all' && q.sourceId !== filterSourceId) return false;
      const qCodeIds = codeIdsByQuotation.get(q.id) ?? [];
      if (filterCodeId !== 'all' && !qCodeIds.includes(filterCodeId)) {
        return false;
      }
      if (!normalizedQuery) return true;
      const srcTitle = sourceById.get(q.sourceId)?.title ?? '';
      const cNames = qCodeIds
        .map((cid) => codeById.get(cid)?.name ?? '')
        .join(' ');
      return (
        q.selectedText.toLowerCase().includes(normalizedQuery) ||
        srcTitle.toLowerCase().includes(normalizedQuery) ||
        cNames.toLowerCase().includes(normalizedQuery)
      );
    });
  }, [
    quotations,
    filterSourceId,
    filterCodeId,
    normalizedQuery,
    codeIdsByQuotation,
    sourceById,
    codeById,
  ]);

  const filteredCodes = useMemo(() => {
    if (!normalizedQuery) return flatCodes;
    return flatCodes.filter(
      (n) =>
        n.code.name.toLowerCase().includes(normalizedQuery) ||
        n.code.description.toLowerCase().includes(normalizedQuery) ||
        n.pathLabel.toLowerCase().includes(normalizedQuery)
    );
  }, [flatCodes, normalizedQuery]);

  const getMemoTargetLabel = useCallback(
    (memo: Memo) => {
      if (memo.targetType === 'project') return projectName;
      if (memo.targetType === 'source') {
        return sourceById.get(memo.targetId)?.title ?? 'Fuente';
      }
      if (memo.targetType === 'code') {
        return codeById.get(memo.targetId)?.name ?? 'Código';
      }
      const q = quotationById.get(memo.targetId);
      if (!q) return 'Cita';
      return `Cita (${sourceById.get(q.sourceId)?.title ?? 'Fuente'})`;
    },
    [projectName, sourceById, codeById, quotationById]
  );

  const filteredMemos = useMemo(() => {
    if (!normalizedQuery) return memos;
    return memos.filter((m) => {
      const target = getMemoTargetLabel(m);
      return (
        (m.title ?? '').toLowerCase().includes(normalizedQuery) ||
        m.content.toLowerCase().includes(normalizedQuery) ||
        target.toLowerCase().includes(normalizedQuery)
      );
    });
  }, [memos, normalizedQuery, getMemoTargetLabel]);

  const graphNodeById = useMemo(
    () => new Map(graphNodes.map((n) => [n.id, n])),
    [graphNodes]
  );

  const handleInsertQuotation = (q: Quotation) => {
    const srcTitle = sourceById.get(q.sourceId)?.title ?? 'Fuente';
    const cNames = (codeIdsByQuotation.get(q.id) ?? [])
      .map((cid) => codeById.get(cid)?.name)
      .filter((name): name is string => Boolean(name));
    const md = formatQuotationMarkdown(q, srcTitle, cNames);
    void insertSnippetAtCursor(md);
  };

  const handleInsertCodeSection = (code: Code, level: number) => {
    const qIds = quotationIdsByCode.get(code.id) ?? [];
    const items = qIds
      .map((qid) => quotationById.get(qid))
      .filter((q): q is Quotation => Boolean(q))
      .map((q) => ({
        quotation: q,
        sourceTitle: sourceById.get(q.sourceId)?.title ?? 'Fuente',
        otherCodes: (codeIdsByQuotation.get(q.id) ?? [])
          .filter((cid) => cid !== code.id)
          .map((cid) => codeById.get(cid)?.name)
          .filter((n): n is string => Boolean(n)),
      }));
    const md = formatCodeSectionMarkdown(code, level, items);
    void insertSnippetAtCursor(md);
  };

  const handleInsertCodesTable = () => {
    const countMap = new Map<string, number>();
    for (const [cid, qIds] of quotationIdsByCode.entries()) {
      countMap.set(cid, qIds.length);
    }
    const md = formatCodesSummaryTableMarkdown(flatCodes, countMap);
    void insertSnippetAtCursor(md);
  };

  const handleInsertMemo = (m: Memo) => {
    const md = formatMemoMarkdown(m, getMemoTargetLabel(m));
    void insertSnippetAtCursor(md);
  };

  const handleInsertGraphRelations = () => {
    const md = formatGraphRelationsMarkdown(graphNodes, graphEdges);
    void insertSnippetAtCursor(md);
  };

  const handleInsertProjectImage = (source: Source, customAlt?: string) => {
    const safeAlt = (customAlt?.trim() || source.title || 'Imagen')
      .replace(/[\[\]\r\n]/g, ' ')
      .trim();
    void insertSnippetAtCursor(`![${safeAlt}](serendipia-img://${source.id})`);
    setInsertImageModalOpen(false);
    setImageAltDraft('');
    setExternalImageUrlDraft('');
  };

  const handleUploadAndInsertImage = async (
    files: FileList | null,
    insertImmediately = true
  ) => {
    if (!files || files.length === 0) return;
    setUploadingImage(true);
    try {
      const createdSources: Source[] = [];
      for (const file of Array.from(files)) {
        const isImg =
          file.type.startsWith('image/') || isImageFileName(file.name);
        if (!isImg) {
          showToast(`«${file.name}» no es una imagen compatible`, {
            variant: 'error',
          });
          continue;
        }
        const baseTitle = file.name.replace(/\.[^/.]+$/, '').trim() || file.name;
        const created = await createSource({
          projectId,
          title: baseTitle,
          type: 'image',
          content: '',
          fileSize: file.size,
          mediaBlob: file,
          mimeType: file.type || inferImageMimeType(file.name),
        });
        createdSources.push(created);
      }

      if (createdSources.length > 0) {
        if (insertImmediately) {
          const snippets = createdSources.map((src, idx) => {
            const alt =
              idx === 0 && imageAltDraft.trim()
                ? imageAltDraft.trim()
                : src.title;
            const safeAlt = alt.replace(/[\[\]\r\n]/g, ' ').trim();
            return `![${safeAlt}](serendipia-img://${src.id})`;
          });
          await insertSnippetAtCursor(snippets.join('\n\n'));
          setInsertImageModalOpen(false);
          setImageAltDraft('');
          setExternalImageUrlDraft('');
          showToast(
            createdSources.length === 1
              ? 'Imagen guardada en Fuentes e insertada en el documento'
              : `${createdSources.length} imágenes guardadas e insertadas`,
            { variant: 'success' }
          );
        } else {
          showToast(
            createdSources.length === 1
              ? `Imagen «${createdSources[0].title}» agregada al proyecto`
              : `${createdSources.length} imágenes agregadas al proyecto`,
            { variant: 'success' }
          );
        }
      }
    } catch {
      showToast('No se pudo cargar la imagen', { variant: 'error' });
    } finally {
      setUploadingImage(false);
    }
  };

  const handleInsertExternalImageUrl = (e: React.FormEvent) => {
    e.preventDefault();
    const url = externalImageUrlDraft.trim();
    if (!/^https?:\/\/\S+/i.test(url)) {
      showToast('Ingresá una URL válida que empiece con https:// o http://', {
        variant: 'error',
      });
      return;
    }
    const safeAlt = (imageAltDraft.trim() || 'Imagen externa')
      .replace(/[\[\]\r\n]/g, ' ')
      .trim();
    void insertSnippetAtCursor(`![${safeAlt}](${url})`);
    setInsertImageModalOpen(false);
    setImageAltDraft('');
    setExternalImageUrlDraft('');
  };

  const filteredImageSources = useMemo(() => {
    if (!normalizedQuery) return imageSources;
    return imageSources.filter((s) =>
      s.title.toLowerCase().includes(normalizedQuery)
    );
  }, [imageSources, normalizedQuery]);

  const showRootDropZone =
    draggedItem !== null &&
    ((draggedItem.kind === 'draft' &&
      Boolean(
        drafts.find((d) => d.id === draggedItem.id)?.folderId &&
          draftFolderMaps.folderById.has(
            drafts.find((d) => d.id === draggedItem.id)!.folderId!
          )
      )) ||
      (draggedItem.kind === 'folder' &&
        Boolean(
          draftFolders.find((f) => f.id === draggedItem.id)?.parentId
        )));

  const hasVisibleDraftSearchResults =
    !draftSearchVisibility ||
    draftSearchVisibility.visibleDraftIds.size > 0 ||
    draftSearchVisibility.visibleFolderIds.size > 0;

  const renderDraftRow = (
    draft: Draft,
    siblings: Draft[],
    index: number,
    depth: number
  ) => {
    if (
      draftSearchVisibility &&
      !draftSearchVisibility.visibleDraftIds.has(draft.id)
    ) {
      return null;
    }

    const isActive = draft.id === activeDraftId;
    const dWords = isActive ? wordCount : countWords(draft.markdownContent);
    const menuKey = `draft:${draft.id}`;
    const isMenuOpen = openMenuKey === menuKey;
    const isFirst = index === 0;
    const isLast = index === siblings.length - 1;
    const isDropBefore =
      dropIndicator?.kind === 'draft' &&
      dropIndicator.id === draft.id &&
      dropIndicator.position === 'before';
    const isDropAfter =
      dropIndicator?.kind === 'draft' &&
      dropIndicator.id === draft.id &&
      dropIndicator.position === 'after';

    return (
      <div
        key={draft.id}
        className="relative"
        style={{ paddingLeft: `${Math.min(depth, 4) * 12}px` }}
      >
        {isDropBefore && (
          <div className="h-0.5 bg-blue-500 rounded-full mx-2 mb-0.5 pointer-events-none" />
        )}

        <div
          draggable={!draftSearchVisibility}
          onDragStart={(e) =>
            startInternalDrag(e, { kind: 'draft', id: draft.id })
          }
          onDragEnd={endInternalDrag}
          onDragOver={(e) => {
            const active = resolveDraggedItem(e);
            if (!active || active.kind !== 'draft') return;
            if (active.id === draft.id) return;
            e.preventDefault();
            e.stopPropagation();
            e.dataTransfer.dropEffect = 'move';
            const rect = e.currentTarget.getBoundingClientRect();
            const position =
              e.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
            setDropIndicator((prev) =>
              prev?.kind === 'draft' &&
              prev.id === draft.id &&
              prev.position === position
                ? prev
                : { kind: 'draft', id: draft.id, position }
            );
          }}
          onDrop={(e) => {
            const active = resolveDraggedItem(e);
            if (!active || active.kind !== 'draft') return;
            e.preventDefault();
            e.stopPropagation();
            const rect = e.currentTarget.getBoundingClientRect();
            const position =
              e.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
            void handleDropOnDraft(active, draft, siblings, index, position);
          }}
          onClick={() => void handleSelectDraft(draft)}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              void handleSelectDraft(draft);
            }
          }}
          className={`group rounded-lg px-2 py-2 transition-colors flex items-start gap-1.5 border cursor-pointer ${
            draggedItem?.kind === 'draft' && draggedItem.id === draft.id
              ? 'opacity-45'
              : ''
          } ${
            isActive
              ? 'bg-blue-50/80 dark:bg-blue-950/50 border-blue-200 dark:border-blue-800 text-slate-900 dark:text-slate-100'
              : 'bg-transparent border-transparent hover:bg-slate-50 dark:hover:bg-slate-800/70 text-slate-700 dark:text-slate-200'
          }`}
        >
          {!draftSearchVisibility && (
            <span
              title="Arrastrar para reordenar o mover"
              className="mt-1 text-slate-300 dark:text-slate-600 group-hover:text-slate-400 dark:group-hover:text-slate-500 cursor-grab active:cursor-grabbing shrink-0"
            >
              <GripVertical className="w-3 h-3" />
            </span>
          )}

          <FileText
            className={`w-3.5 h-3.5 mt-0.5 shrink-0 ${
              isActive
                ? 'text-blue-600 dark:text-blue-400'
                : 'text-slate-400 dark:text-slate-500'
            }`}
          />

          <div className="min-w-0 flex-1">
            <p
              className={`text-xs font-semibold truncate ${
                isActive
                  ? 'text-blue-950 dark:text-blue-100'
                  : 'text-slate-900 dark:text-slate-100'
              }`}
            >
              {isActive ? titleValue || 'Informe sin título' : draft.title}
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums truncate">
              {dWords} pal. · {formatRelativeDateEs(draft.updatedAt)}
            </p>
          </div>

          <div className="flex items-center gap-0.5 shrink-0">
            {!draftSearchVisibility && siblings.length > 1 && (
              <div
                className={`${
                  isMenuOpen
                    ? 'flex'
                    : 'hidden group-hover:flex group-focus-within:flex'
                } items-center gap-0.5`}
              >
                <button
                  type="button"
                  disabled={isFirst}
                  onClick={(e) => {
                    e.stopPropagation();
                    void moveDraftStep(draft.id, 'up');
                  }}
                  aria-label={`Subir ${draft.title}`}
                  title="Subir orden"
                  className="p-0.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 disabled:opacity-25 disabled:pointer-events-none rounded hover:bg-white dark:hover:bg-slate-700"
                >
                  <ArrowUp className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  disabled={isLast}
                  onClick={(e) => {
                    e.stopPropagation();
                    void moveDraftStep(draft.id, 'down');
                  }}
                  aria-label={`Bajar ${draft.title}`}
                  title="Bajar orden"
                  className="p-0.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 disabled:opacity-25 disabled:pointer-events-none rounded hover:bg-white dark:hover:bg-slate-700"
                >
                  <ArrowDown className="w-3 h-3" />
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setOpenMenuKey((prev) => (prev === menuKey ? null : menuKey));
              }}
              aria-label={`Acciones de ${draft.title}`}
              aria-expanded={isMenuOpen}
              title="Más acciones"
              className={`p-1 rounded transition-colors ${
                isMenuOpen
                  ? 'text-slate-700 dark:text-slate-100 bg-slate-100 dark:bg-slate-700 opacity-100'
                  : 'text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-white dark:hover:bg-slate-700 opacity-60 lg:opacity-0 group-hover:opacity-100 group-focus-within:opacity-100'
              }`}
            >
              <MoreVertical className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {isMenuOpen && (
          <div
            ref={itemMenuRef}
            onClick={(e) => e.stopPropagation()}
            className="absolute right-1 top-9 z-40 w-44 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg shadow-lg py-1 text-xs"
          >
            {!draftSearchVisibility && siblings.length > 1 && (
              <>
                <button
                  type="button"
                  disabled={isFirst}
                  onClick={() => {
                    setOpenMenuKey(null);
                    void moveDraftStep(draft.id, 'up');
                  }}
                  className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 disabled:pointer-events-none"
                >
                  <ArrowUp className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <span>Subir posición</span>
                </button>
                <button
                  type="button"
                  disabled={isLast}
                  onClick={() => {
                    setOpenMenuKey(null);
                    void moveDraftStep(draft.id, 'down');
                  }}
                  className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 disabled:pointer-events-none"
                >
                  <ArrowDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <span>Bajar posición</span>
                </button>
                <div className="my-1 border-t border-slate-100 dark:border-slate-800" />
              </>
            )}

            <button
              type="button"
              onClick={() => {
                setOpenMenuKey(null);
                setMovingTarget({ kind: 'draft', item: draft });
              }}
              className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <FolderInput className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <span>Mover a carpeta...</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setOpenMenuKey(null);
                setRenamingDraft(draft);
                setRenameDraftTitle(
                  draft.id === activeDraftId ? titleValue : draft.title
                );
              }}
              className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <Pencil className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <span>Renombrar</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setOpenMenuKey(null);
                setDraftToDelete(draft);
              }}
              className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40"
            >
              <Trash2 className="w-3.5 h-3.5 shrink-0" />
              <span>Eliminar borrador</span>
            </button>
          </div>
        )}

        {isDropAfter && (
          <div className="h-0.5 bg-blue-500 rounded-full mx-2 mt-0.5 pointer-events-none" />
        )}
      </div>
    );
  };

  const renderDraftFolderTree = (
    folder: DraftFolder,
    siblingFolders: DraftFolder[],
    folderIndex: number,
    depth: number
  ): React.ReactNode => {
    if (
      draftSearchVisibility &&
      !draftSearchVisibility.visibleFolderIds.has(folder.id)
    ) {
      return null;
    }

    const childFolders = draftFolderMaps.childrenByParent.get(folder.id) ?? [];
    const childDrafts = draftFolderMaps.draftsByFolder.get(folder.id) ?? [];
    const totalCount = countRecursiveDraftsInFolder(folder.id, draftFolderMaps);
    const isCollapsed = draftSearchVisibility
      ? false
      : collapsedFolderIds.has(folder.id);
    const menuKey = `folder:${folder.id}`;
    const isMenuOpen = openMenuKey === menuKey;
    const isFirst = folderIndex === 0;
    const isLast = folderIndex === siblingFolders.length - 1;
    const isDropTarget =
      dropIndicator?.kind === 'folder' && dropIndicator.id === folder.id;
    const canSubfolder = canCreateDraftSubfolder(
      folder.id,
      draftFolders
    ).allowed;

    return (
      <div key={folder.id} className="space-y-0.5">
        <div
          className="relative"
          style={{ paddingLeft: `${Math.min(depth, 4) * 12}px` }}
        >
          <div
            draggable={!draftSearchVisibility}
            onDragStart={(e) =>
              startInternalDrag(e, { kind: 'folder', id: folder.id })
            }
            onDragEnd={endInternalDrag}
            onDragOver={(e) => {
              const active = resolveDraggedItem(e);
              if (!active) return;
              if (active.kind === 'folder' && active.id === folder.id) return;
              e.preventDefault();
              e.stopPropagation();
              e.dataTransfer.dropEffect = 'move';
              setDropIndicator((prev) =>
                prev?.kind === 'folder' && prev.id === folder.id
                  ? prev
                  : { kind: 'folder', id: folder.id }
              );
            }}
            onDrop={(e) => {
              const active = resolveDraggedItem(e);
              if (!active) return;
              e.preventDefault();
              e.stopPropagation();
              void handleDropOnFolder(active, folder);
            }}
            onClick={() => toggleFolderCollapsed(folder.id)}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                toggleFolderCollapsed(folder.id);
              }
            }}
            className={`group rounded-lg px-2 py-1.5 transition-colors flex items-center gap-1.5 border cursor-pointer ${
              draggedItem?.kind === 'folder' && draggedItem.id === folder.id
                ? 'opacity-45'
                : ''
            } ${
              isDropTarget
                ? 'bg-blue-50 dark:bg-blue-950/60 border-blue-400 dark:border-blue-600'
                : 'border-transparent hover:bg-slate-100/80 dark:hover:bg-slate-800/70'
            }`}
          >
            <span className="text-slate-400 dark:text-slate-500 shrink-0">
              {isCollapsed ? (
                <ChevronRight className="w-3.5 h-3.5" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" />
              )}
            </span>

            {isCollapsed ? (
              <Folder className="w-4 h-4 text-amber-600/85 dark:text-amber-400/85 shrink-0" />
            ) : (
              <FolderOpen className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
            )}

            <span
              className="flex-1 min-w-0 text-xs font-semibold text-slate-800 dark:text-slate-200 truncate"
              title={folder.name}
            >
              {folder.name}
            </span>

            <span className="text-[11px] text-slate-400 dark:text-slate-500 tabular-nums shrink-0">
              {totalCount}
            </span>

            <div className="flex items-center gap-0.5 shrink-0">
              {!draftSearchVisibility && siblingFolders.length > 1 && (
                <div
                  className={`${
                    isMenuOpen
                      ? 'flex'
                      : 'hidden group-hover:flex group-focus-within:flex'
                  } items-center gap-0.5`}
                >
                  <button
                    type="button"
                    disabled={isFirst}
                    onClick={(e) => {
                      e.stopPropagation();
                      void moveDraftFolderStep(folder.id, 'up');
                    }}
                    aria-label={`Subir carpeta ${folder.name}`}
                    title="Subir carpeta"
                    className="p-0.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 disabled:opacity-25 disabled:pointer-events-none rounded hover:bg-white dark:hover:bg-slate-700"
                  >
                    <ArrowUp className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    disabled={isLast}
                    onClick={(e) => {
                      e.stopPropagation();
                      void moveDraftFolderStep(folder.id, 'down');
                    }}
                    aria-label={`Bajar carpeta ${folder.name}`}
                    title="Bajar carpeta"
                    className="p-0.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 disabled:opacity-25 disabled:pointer-events-none rounded hover:bg-white dark:hover:bg-slate-700"
                  >
                    <ArrowDown className="w-3 h-3" />
                  </button>
                </div>
              )}

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setOpenMenuKey((prev) =>
                    prev === menuKey ? null : menuKey
                  );
                }}
                aria-label={`Opciones de carpeta ${folder.name}`}
                aria-expanded={isMenuOpen}
                title="Opciones de carpeta"
                className={`p-1 rounded transition-colors ${
                  isMenuOpen
                    ? 'text-slate-700 dark:text-slate-100 bg-slate-100 dark:bg-slate-700 opacity-100'
                    : 'text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-white dark:hover:bg-slate-700 opacity-60 lg:opacity-0 group-hover:opacity-100 group-focus-within:opacity-100'
                }`}
              >
                <MoreVertical className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {isMenuOpen && (
            <div
              ref={itemMenuRef}
              onClick={(e) => e.stopPropagation()}
              className="absolute right-1 top-8 z-40 w-48 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg shadow-lg py-1 text-xs"
            >
              <button
                type="button"
                disabled={!canSubfolder}
                onClick={() => {
                  setOpenMenuKey(null);
                  setNewFolderParentId(folder.id);
                  setNewFolderName('');
                  setShowNewFolderForm(true);
                }}
                className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 disabled:pointer-events-none"
              >
                <FolderPlus className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                <span>Nueva subcarpeta</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setOpenMenuKey(null);
                  void handleCreateBlankDraft(folder.id);
                }}
                className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <FilePlus2 className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <span>Nuevo borrador aquí</span>
              </button>

              {!draftSearchVisibility && siblingFolders.length > 1 && (
                <>
                  <div className="my-1 border-t border-slate-100 dark:border-slate-800" />
                  <button
                    type="button"
                    disabled={isFirst}
                    onClick={() => {
                      setOpenMenuKey(null);
                      void moveDraftFolderStep(folder.id, 'up');
                    }}
                    className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 disabled:pointer-events-none"
                  >
                    <ArrowUp className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    <span>Subir posición</span>
                  </button>
                  <button
                    type="button"
                    disabled={isLast}
                    onClick={() => {
                      setOpenMenuKey(null);
                      void moveDraftFolderStep(folder.id, 'down');
                    }}
                    className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 disabled:pointer-events-none"
                  >
                    <ArrowDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    <span>Bajar posición</span>
                  </button>
                </>
              )}

              <div className="my-1 border-t border-slate-100 dark:border-slate-800" />

              <button
                type="button"
                onClick={() => {
                  setOpenMenuKey(null);
                  setMovingTarget({ kind: 'folder', item: folder });
                }}
                className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <FolderInput className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <span>Mover carpeta...</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setOpenMenuKey(null);
                  setRenamingFolder(folder);
                  setRenameFolderName(folder.name);
                }}
                className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <Pencil className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <span>Renombrar carpeta</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setOpenMenuKey(null);
                  setFolderToDelete(folder);
                }}
                className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40"
              >
                <Trash2 className="w-3.5 h-3.5 shrink-0" />
                <span>Eliminar carpeta</span>
              </button>
            </div>
          )}
        </div>

        {!isCollapsed && (
          <div className="space-y-0.5">
            {childFolders.map((childFolder, idx) =>
              renderDraftFolderTree(childFolder, childFolders, idx, depth + 1)
            )}
            {childDrafts.map((d, idx) =>
              renderDraftRow(d, childDrafts, idx, depth + 1)
            )}
            {childFolders.length === 0 &&
              childDrafts.length === 0 &&
              !draftSearchVisibility && (
                <p
                  onDragOver={(e) => {
                    const active = resolveDraggedItem(e);
                    if (!active) return;
                    if (active.kind === 'folder' && active.id === folder.id)
                      return;
                    e.preventDefault();
                    e.stopPropagation();
                    e.dataTransfer.dropEffect = 'move';
                    setDropIndicator((prev) =>
                      prev?.kind === 'folder' && prev.id === folder.id
                        ? prev
                        : { kind: 'folder', id: folder.id }
                    );
                  }}
                  onDrop={(e) => {
                    const active = resolveDraggedItem(e);
                    if (!active) return;
                    e.preventDefault();
                    e.stopPropagation();
                    void handleDropOnFolder(active, folder);
                  }}
                  className={`text-[11px] italic py-1.5 pr-2 rounded-md transition-colors ${
                    isDropTarget
                      ? 'text-blue-700 dark:text-blue-300 bg-blue-50/70 dark:bg-blue-950/50'
                      : 'text-slate-400 dark:text-slate-500'
                  }`}
                  style={{ paddingLeft: `${Math.min(depth + 1, 4) * 12 + 22}px` }}
                >
                  {isDropTarget ? 'Soltar aquí' : 'Carpeta vacía'}
                </p>
              )}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 w-full bg-slate-50 dark:bg-slate-950 overflow-hidden">
      {/* Mobile Sub-switcher (<lg) */}
      <div className="lg:hidden bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-3 py-2 grid grid-cols-3 gap-1 shrink-0">
        <button
          type="button"
          onClick={() => setMobileTab('drafts')}
          className={`inline-flex items-center justify-center gap-1.5 py-1.5 text-xs font-medium rounded-md ${
            mobileTab === 'drafts'
              ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900'
              : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          <FileText className="w-3.5 h-3.5" />
          Borradores ({drafts.length})
        </button>
        <button
          type="button"
          onClick={() => setMobileTab('editor')}
          className={`inline-flex items-center justify-center gap-1.5 py-1.5 text-xs font-medium rounded-md ${
            mobileTab === 'editor'
              ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900'
              : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          <PenLine className="w-3.5 h-3.5" />
          Editor
        </button>
        <button
          type="button"
          onClick={() => setMobileTab('evidence')}
          className={`inline-flex items-center justify-center gap-1.5 py-1.5 text-xs font-medium rounded-md ${
            mobileTab === 'evidence'
              ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900'
              : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          <Quote className="w-3.5 h-3.5" />
          Evidencia
        </button>
      </div>

      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* Left Sidebar: Drafts, Folders & Document Outline */}
        <aside
          className={`${
            mobileTab === 'drafts' ? 'flex w-full' : 'hidden'
          } ${
            leftOpen ? 'lg:flex lg:w-[270px] xl:w-[290px]' : 'lg:hidden'
          } flex-col bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 shrink-0 min-h-0 select-none`}
        >
          <div className="px-3.5 py-3 border-b border-slate-200 dark:border-slate-800 space-y-2.5 shrink-0">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Borradores
                </h2>
                {(drafts.length > 0 || draftFolders.length > 0) && (
                  <p className="text-[11px] text-slate-400 dark:text-slate-500 tabular-nums mt-0.5 truncate">
                    {drafts.length} {drafts.length === 1 ? 'borrador' : 'borradores'}
                    {draftFolders.length > 0 && (
                      <>
                        {' · '}
                        {draftFolders.length}{' '}
                        {draftFolders.length === 1 ? 'carpeta' : 'carpetas'}
                      </>
                    )}
                  </p>
                )}
              </div>

              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => void handleCreateBlankDraft()}
                  title="Nuevo borrador en blanco"
                  className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/60 rounded-md transition-colors whitespace-nowrap shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Nuevo
                </button>
                <button
                  type="button"
                  onClick={() => void handleGenerateTemplateDraft()}
                  title="Generar informe base desde códigos, citas y memos"
                  className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md transition-colors whitespace-nowrap shrink-0"
                >
                  <Sparkles className="w-3.5 h-3.5 text-amber-500" />
                  Base
                </button>
              </div>
            </div>

            {/* Filter + New Folder */}
            <div className="flex items-center gap-1.5 min-w-0">
              {drafts.length > 0 || draftFolders.length > 0 ? (
                <div className="relative flex-1 min-w-0">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={draftSearchQuery}
                    onChange={(e) => setDraftSearchQuery(e.target.value)}
                    placeholder="Filtrar borradores..."
                    className="w-full pl-8 pr-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:bg-white dark:focus:bg-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  />
                </div>
              ) : (
                <span className="flex-1 text-[11px] text-slate-400 dark:text-slate-500 truncate">
                  Organizá en subcarpetas
                </span>
              )}

              <button
                type="button"
                onClick={() => {
                  setNewFolderParentId('');
                  setNewFolderName('');
                  setShowNewFolderForm((v) => !v);
                }}
                title="Crear carpeta o subcarpeta"
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 ${
                  showNewFolderForm
                    ? 'text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/60 border-blue-200 dark:border-blue-800'
                    : 'text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700'
                }`}
              >
                <FolderPlus className="w-3.5 h-3.5" />
                <span>Carpeta</span>
              </button>
            </div>
          </div>

          {/* Drafts & Folders Tree */}
          <div className="flex-1 overflow-y-auto qda-scroll p-2 space-y-1 min-h-0">
            {showNewFolderForm && (
              <form
                onSubmit={handleCreateFolderSubmit}
                className="p-2.5 mb-2 rounded-lg border border-blue-200 dark:border-blue-800/80 bg-blue-50/40 dark:bg-slate-800/70 space-y-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold text-slate-800 dark:text-slate-200">
                    {newFolderParentId ? 'Nueva subcarpeta' : 'Nueva carpeta'}
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowNewFolderForm(false)}
                    aria-label="Cerrar formulario de carpeta"
                    className="p-0.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>

                <input
                  type="text"
                  autoFocus
                  required
                  value={newFolderName}
                  onChange={(e) => setNewFolderName(e.target.value)}
                  placeholder="Ej: Capítulos, Anexos..."
                  className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                />

                {validParentFolderOptions.length > 0 && (
                  <div>
                    <label className="block text-[10px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                      Ubicación
                    </label>
                    <select
                      value={newFolderParentId}
                      onChange={(e) => setNewFolderParentId(e.target.value)}
                      className="w-full px-2 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                    >
                      <option value="">Nivel raíz (carpeta principal)</option>
                      {validParentFolderOptions.map((opt) => (
                        <option key={opt.folder.id} value={opt.folder.id}>
                          Dentro de: {opt.pathLabel}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div className="flex items-center justify-end gap-1.5">
                  <button
                    type="button"
                    onClick={() => setShowNewFolderForm(false)}
                    className="px-2.5 py-1 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-700 rounded-md"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={!newFolderName.trim() || savingFolder}
                    className="px-2.5 py-1 text-[11px] font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-md"
                  >
                    {savingFolder ? 'Creando...' : 'Crear'}
                  </button>
                </div>
              </form>
            )}

            {drafts.length === 0 && draftFolders.length === 0 ? (
              <div className="px-3 py-6 text-center">
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  Aún no creaste ningún informe en este proyecto.
                </p>
              </div>
            ) : !hasVisibleDraftSearchResults ? (
              <p className="text-xs text-slate-500 dark:text-slate-400 text-center py-6">
                Sin coincidencias para «{draftSearchQuery}».
              </p>
            ) : (
              <div className="space-y-0.5">
                {draftFolderMaps.rootFolders.map((folder, idx) =>
                  renderDraftFolderTree(
                    folder,
                    draftFolderMaps.rootFolders,
                    idx,
                    0
                  )
                )}
                {draftFolderMaps.rootDrafts.map((d, idx) =>
                  renderDraftRow(d, draftFolderMaps.rootDrafts, idx, 0)
                )}
              </div>
            )}

            {showRootDropZone && (
              <div
                onDragOver={(e) => {
                  const active = resolveDraggedItem(e);
                  if (!active) return;
                  e.preventDefault();
                  e.stopPropagation();
                  e.dataTransfer.dropEffect = 'move';
                  setDropIndicator((prev) =>
                    prev?.kind === 'root' ? prev : { kind: 'root' }
                  );
                }}
                onDrop={(e) => {
                  const active = resolveDraggedItem(e);
                  if (!active) return;
                  e.preventDefault();
                  e.stopPropagation();
                  void handleDropOnRoot(active);
                }}
                className={`rounded-lg border border-dashed px-3 py-2 text-center text-[11px] font-medium transition-colors mt-2 ${
                  dropIndicator?.kind === 'root'
                    ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                    : 'border-slate-300 dark:border-slate-700 text-slate-500 dark:text-slate-400'
                }`}
              >
                Soltar aquí para mover al nivel raíz
              </div>
            )}
          </div>

          {/* Live Document Outline */}
          {activeDraft && (
            <div className="border-t border-slate-200 dark:border-slate-800 max-h-[42%] flex flex-col min-h-0">
              <div className="px-3.5 py-2.5 border-b border-slate-100 dark:border-slate-800/80 flex items-center justify-between shrink-0">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Índice del documento
                </span>
                <span className="text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
                  {headings.length}
                </span>
              </div>
              <div className="overflow-y-auto p-2 space-y-0.5">
                {headings.length === 0 ? (
                  <p className="text-[11px] text-slate-400 dark:text-slate-500 px-2 py-2">
                    Usá encabezados (#, ##, ###) para navegar tu informe.
                  </p>
                ) : (
                  headings.map((h) => (
                    <button
                      key={h.id}
                      type="button"
                      onClick={() => jumpToHeading(h.id, h.lineIndex)}
                      style={{ paddingLeft: `${8 + (h.level - 1) * 10}px` }}
                      className="w-full text-left py-1 pr-2 rounded text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white truncate transition-colors"
                      title={h.text}
                    >
                      {h.text}
                    </button>
                  ))
                )}
              </div>
            </div>
          )}
        </aside>

        {/* Center: Markdown Editor + Live Preview */}
        <section
          className={`${
            mobileTab === 'editor' ? 'flex w-full' : 'hidden'
          } lg:flex flex-1 flex-col min-w-0 min-h-0 bg-slate-50 dark:bg-slate-950`}
        >
          {!activeDraft ? (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
              <div className="w-12 h-12 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex items-center justify-center shadow-xs mb-4">
                <PenLine className="w-5 h-5 text-blue-600 dark:text-blue-400" />
              </div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Redactor de informe cualitativo
              </h2>
              <p className="text-sm text-slate-600 dark:text-slate-400 max-w-md mt-1.5 leading-relaxed">
                Redactá tu informe final en Markdown con vista previa en vivo,
                insertando citas textuales, tablas de códigos, memos y relaciones
                del mapa conceptual directamente en el texto.
              </p>
              <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={handleGenerateTemplateDraft}
                  className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  <Sparkles className="w-4 h-4" />
                  Generar informe base del proyecto
                </button>
                <button
                  type="button"
                  onClick={() => void handleCreateBlankDraft()}
                  className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  <FilePlus2 className="w-4 h-4" />
                  Crear borrador en blanco
                </button>
              </div>
            </div>
          ) : (
            <>
              {/* Document Header Bar */}
              <div className="bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-3 sm:px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 shrink-0">
                <div className="flex items-center gap-2 min-w-0 flex-1">
                  <button
                    type="button"
                    onClick={() => setLeftOpen((v) => !v)}
                    title={leftOpen ? 'Ocultar borradores' : 'Mostrar borradores'}
                    className="hidden lg:inline-flex p-1.5 rounded-md text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
                  >
                    {leftOpen ? (
                      <PanelLeftClose className="w-4 h-4" />
                    ) : (
                      <PanelLeftOpen className="w-4 h-4" />
                    )}
                  </button>

                  <input
                    type="text"
                    value={titleValue}
                    onChange={(e) => handleTitleChange(e.target.value)}
                    onBlur={() => void flushPendingSave()}
                    placeholder="Título del informe..."
                    aria-label="Título del borrador"
                    className="min-w-0 flex-1 text-sm font-semibold text-slate-900 dark:text-slate-100 bg-transparent border border-transparent hover:border-slate-200 dark:hover:border-slate-700 focus:border-blue-500 dark:focus:border-blue-400 focus:bg-slate-50 dark:focus:bg-slate-800/60 rounded-md px-2 py-1 outline-none transition-colors"
                  />
                </div>

                <div className="flex items-center gap-2 sm:gap-3 flex-wrap">
                  <span className="hidden xl:inline text-xs text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
                    {wordCount} pal. · {charCount} car. · {readMinutes} min ·{' '}
                    {saveState === 'saving' ? 'Guardando...' : 'Guardado'}
                  </span>

                  {/* Segmented View Mode */}
                  <div className="inline-flex items-center bg-slate-100 dark:bg-slate-800 p-0.5 rounded-lg border border-slate-200/80 dark:border-slate-700">
                    <button
                      type="button"
                      onClick={() => setViewMode('edit')}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                        viewMode === 'edit'
                          ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                      }`}
                    >
                      <PenLine className="w-3 h-3" />
                      Editar
                    </button>
                    <button
                      type="button"
                      onClick={() => setViewMode('split')}
                      className={`hidden md:inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                        viewMode === 'split'
                          ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                      }`}
                    >
                      <Columns2 className="w-3 h-3" />
                      Dividida
                    </button>
                    <button
                      type="button"
                      onClick={() => setViewMode('preview')}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                        viewMode === 'preview'
                          ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                      }`}
                    >
                      <Eye className="w-3 h-3" />
                      Vista previa
                    </button>
                  </div>

                  {/* Grouped Export Dropdown */}
                  <div ref={exportMenuRef} className="relative shrink-0">
                    <button
                      type="button"
                      onClick={() => setExportMenuOpen((v) => !v)}
                      aria-haspopup="menu"
                      aria-expanded={exportMenuOpen}
                      title="Exportar o copiar informe"
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-md transition-colors whitespace-nowrap shrink-0"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Exportar</span>
                      <ChevronDown
                        className={`w-3.5 h-3.5 text-slate-400 transition-transform ${
                          exportMenuOpen ? 'rotate-180' : ''
                        }`}
                      />
                    </button>

                    {exportMenuOpen && (
                      <div
                        role="menu"
                        aria-label="Opciones de exportación"
                        className="absolute right-0 mt-1.5 w-60 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-xl shadow-slate-900/10 dark:shadow-black/50 py-1.5 z-30"
                      >
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => void handleExportPdf()}
                          className="w-full px-3 py-2 text-left flex items-start gap-2.5 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                        >
                          <FileDown className="w-4 h-4 text-rose-600 dark:text-rose-400 mt-0.5 shrink-0" />
                          <div className="min-w-0">
                            <p className="text-xs font-medium text-slate-800 dark:text-slate-100">
                              Descargar PDF (.pdf)
                            </p>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400">
                              Documento maquetado listo para leer
                            </p>
                          </div>
                        </button>

                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => void handleExportDoc()}
                          className="w-full px-3 py-2 text-left flex items-start gap-2.5 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                        >
                          <FileType className="w-4 h-4 text-blue-600 dark:text-blue-400 mt-0.5 shrink-0" />
                          <div className="min-w-0">
                            <p className="text-xs font-medium text-slate-800 dark:text-slate-100">
                              Descargar Word (.doc)
                            </p>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400">
                              Editable en Microsoft Word y Docs
                            </p>
                          </div>
                        </button>

                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => void handleExportOdt()}
                          className="w-full px-3 py-2 text-left flex items-start gap-2.5 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                        >
                          <FileText className="w-4 h-4 text-indigo-600 dark:text-indigo-400 mt-0.5 shrink-0" />
                          <div className="min-w-0">
                            <p className="text-xs font-medium text-slate-800 dark:text-slate-100">
                              Descargar OpenDocument (.odt)
                            </p>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400">
                              Editable en LibreOffice y Word
                            </p>
                          </div>
                        </button>

                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => void handleExportMarkdown()}
                          className="w-full px-3 py-2 text-left flex items-start gap-2.5 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                        >
                          <FileText className="w-4 h-4 text-slate-500 dark:text-slate-400 mt-0.5 shrink-0" />
                          <div className="min-w-0">
                            <p className="text-xs font-medium text-slate-800 dark:text-slate-100">
                              Descargar Markdown (.md)
                            </p>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400">
                              Texto plano con sintaxis estándar
                            </p>
                          </div>
                        </button>

                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => void handleExportHtml()}
                          className="w-full px-3 py-2 text-left flex items-start gap-2.5 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                        >
                          <FileCode2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 mt-0.5 shrink-0" />
                          <div className="min-w-0">
                            <p className="text-xs font-medium text-slate-800 dark:text-slate-100">
                              Descargar HTML (.html)
                            </p>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400">
                              Página web independiente e imprimible
                            </p>
                          </div>
                        </button>

                        <div className="my-1 border-t border-slate-100 dark:border-slate-800" />

                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => void handleCopyMarkdown()}
                          className="w-full px-3 py-2 text-left flex items-start gap-2.5 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                        >
                          {copiedId === 'markdown' ? (
                            <Check className="w-4 h-4 text-emerald-600 mt-0.5 shrink-0" />
                          ) : (
                            <Copy className="w-4 h-4 text-slate-500 dark:text-slate-400 mt-0.5 shrink-0" />
                          )}
                          <div className="min-w-0">
                            <p className="text-xs font-medium text-slate-800 dark:text-slate-100">
                              Copiar Markdown
                            </p>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400">
                              Copiar contenido al portapapeles
                            </p>
                          </div>
                        </button>
                      </div>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => setRightOpen((v) => !v)}
                    title={
                      rightOpen
                        ? 'Ocultar panel de evidencia'
                        : 'Mostrar panel de evidencia'
                    }
                    className="hidden lg:inline-flex p-1.5 rounded-md text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
                  >
                    {rightOpen ? (
                      <PanelRightClose className="w-4 h-4" />
                    ) : (
                      <PanelRightOpen className="w-4 h-4" />
                    )}
                  </button>
                </div>
              </div>

              {/* Formatting Toolbar (works in Editar, Dividida and Vista previa) */}
              <div className="bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-3 sm:px-4 py-1.5 flex items-center gap-1 overflow-x-auto shrink-0">
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => handleToolbarHeading(1, 'Título principal')}
                  title="Encabezado H1"
                  className="p-1.5 rounded text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
                >
                  <Heading1 className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => handleToolbarHeading(2, 'Sección')}
                  title="Encabezado H2"
                  className="p-1.5 rounded text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
                >
                  <Heading2 className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => handleToolbarHeading(3, 'Subsección')}
                  title="Encabezado H3"
                  className="p-1.5 rounded text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
                >
                  <Heading3 className="w-3.5 h-3.5" />
                </button>
                <span className="h-4 w-px bg-slate-200 dark:bg-slate-700 mx-1 shrink-0" />
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => handleToolbarInline('bold', '**', 'negrita')}
                  title="Negrita (Ctrl+B)"
                  className="p-1.5 rounded text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
                >
                  <Bold className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => handleToolbarInline('italic', '*', 'cursiva')}
                  title="Cursiva (Ctrl+I)"
                  className="p-1.5 rounded text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
                >
                  <Italic className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={handleToolbarBlockquote}
                  title="Bloque de cita"
                  className="p-1.5 rounded text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
                >
                  <Quote className="w-3.5 h-3.5" />
                </button>
                <span className="h-4 w-px bg-slate-200 dark:bg-slate-700 mx-1 shrink-0" />
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => handleToolbarList('ul')}
                  title="Lista con viñetas"
                  className="p-1.5 rounded text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
                >
                  <List className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => handleToolbarList('ol')}
                  title="Lista numerada"
                  className="p-1.5 rounded text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
                >
                  <ListOrdered className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => handleToolbarIndent('outdent')}
                  title="Reducir sangría / subir nivel (Shift+Tab)"
                  className="p-1.5 rounded text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
                >
                  <IndentDecrease className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => handleToolbarIndent('indent')}
                  title="Aumentar sangría / anidar subitem (Tab)"
                  className="p-1.5 rounded text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
                >
                  <IndentIncrease className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={handleToolbarHr}
                  title="Separador horizontal"
                  className="p-1.5 rounded text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
                >
                  <Minus className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() =>
                    void insertSnippetAtCursor(
                      '| Categoría | Hallazgo | Evidencia |\n| :--- | :--- | :--- |\n| | | |'
                    )
                  }
                  title="Insertar tabla"
                  className="p-1.5 rounded text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
                >
                  <Table2 className="w-3.5 h-3.5" />
                </button>
                <span className="h-4 w-px bg-slate-200 dark:bg-slate-700 mx-1 shrink-0" />
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={handleOpenLinkModal}
                  title="Insertar enlace"
                  aria-label="Insertar enlace"
                  className="p-1.5 rounded text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
                >
                  <Link2 className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    setImageAltDraft('');
                    setExternalImageUrlDraft('');
                    setInsertImageModalOpen(true);
                  }}
                  title="Insertar imagen desde archivo o del proyecto"
                  aria-label="Insertar imagen"
                  className="p-1.5 rounded text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
                >
                  <ImagePlus className="w-3.5 h-3.5" />
                </button>
              </div>

              {/* Editor + Editable Preview Area */}
              <div className="flex-1 flex min-h-0 overflow-hidden">
                {viewMode !== 'preview' && (
                  <div
                    className={`${
                      viewMode === 'split'
                        ? 'w-full md:w-1/2 md:border-r border-slate-200 dark:border-slate-800'
                        : 'w-full'
                    } flex flex-col min-h-0 bg-white dark:bg-slate-950`}
                  >
                    <textarea
                      ref={textareaRef}
                      value={contentValue}
                      onChange={(e) => {
                        handleContentChange(e.target.value);
                        updateTextareaSelection();
                      }}
                      onClick={updateTextareaSelection}
                      onKeyUp={updateTextareaSelection}
                      onSelect={updateTextareaSelection}
                      onBlur={() => {
                        updateTextareaSelection();
                        void flushPendingSave();
                      }}
                      onKeyDown={handleEditorKeyDown}
                      placeholder="Comenzá a redactar en Markdown o insertá citas, códigos, memos e imágenes desde el panel derecho..."
                      spellCheck
                      className="flex-1 w-full h-full resize-none bg-transparent p-5 sm:p-6 font-mono text-[13.5px] leading-[1.7] text-slate-800 dark:text-slate-200 placeholder:text-slate-400 dark:placeholder:text-slate-600 focus:outline-none"
                    />
                  </div>
                )}

                {viewMode !== 'edit' && (
                  <div
                    ref={previewScrollRef}
                    className={`${
                      viewMode === 'split'
                        ? 'hidden md:block md:w-1/2'
                        : 'w-full'
                    } overflow-y-auto bg-white dark:bg-slate-950 p-6 sm:p-8`}
                  >
                    <div className="max-w-[68ch] mx-auto">
                      <RichMarkdownPreviewEditor
                        ref={richEditorRef}
                        markdown={contentValue}
                        onChangeMarkdown={handleContentChange}
                        onBlur={() => void flushPendingSave()}
                        imageUrlBySourceId={imageUrlBySourceId}
                      />
                    </div>
                  </div>
                )}
              </div>
            </>
          )}
        </section>

        {/* Right Sidebar: Project Evidence Picker */}
        <aside
          className={`${
            mobileTab === 'evidence' ? 'flex w-full' : 'hidden'
          } ${
            rightOpen ? 'lg:flex lg:w-[330px] xl:w-[360px]' : 'lg:hidden'
          } flex-col bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 shrink-0 min-h-0`}
        >
          <div className="px-3.5 py-3 border-b border-slate-200 dark:border-slate-800 space-y-2.5 shrink-0">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Evidencia para insertar
              </h2>
              <span className="text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
                {quotations.length} citas · {codes.length} cód.
              </span>
            </div>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={evidenceSearch}
                onChange={(e) => setEvidenceSearch(e.target.value)}
                placeholder="Buscar citas, códigos, memos o imágenes..."
                className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-800 dark:text-slate-200 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
              />
            </div>

            <div className="grid grid-cols-4 gap-1 bg-slate-100 dark:bg-slate-800 p-0.5 rounded-lg">
              <button
                type="button"
                onClick={() => setEvidenceTab('quotations')}
                className={`inline-flex items-center justify-center gap-1 py-1.5 px-1 text-[11px] font-medium rounded-md transition-colors truncate ${
                  evidenceTab === 'quotations'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <Quote className="w-3 h-3 shrink-0" />
                <span className="truncate">Citas</span>
              </button>
              <button
                type="button"
                onClick={() => setEvidenceTab('codes')}
                className={`inline-flex items-center justify-center gap-1 py-1.5 px-1 text-[11px] font-medium rounded-md transition-colors truncate ${
                  evidenceTab === 'codes'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <Tag className="w-3 h-3 shrink-0" />
                <span className="truncate">Códigos</span>
              </button>
              <button
                type="button"
                onClick={() => setEvidenceTab('memos')}
                className={`inline-flex items-center justify-center gap-1 py-1.5 px-1 text-[11px] font-medium rounded-md transition-colors truncate ${
                  evidenceTab === 'memos'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <StickyNote className="w-3 h-3 shrink-0" />
                <span className="truncate">Memos</span>
              </button>
              <button
                type="button"
                onClick={() => setEvidenceTab('images')}
                className={`inline-flex items-center justify-center gap-1 py-1.5 px-1 text-[11px] font-medium rounded-md transition-colors truncate ${
                  evidenceTab === 'images'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <ImageIcon className="w-3 h-3 shrink-0" />
                <span className="truncate">Imágenes</span>
              </button>
            </div>
          </div>

          {/* Evidence Content */}
          <div className="flex-1 overflow-y-auto p-3 space-y-2.5 min-h-0">
            {evidenceTab === 'quotations' && (
              <>
                <div className="grid grid-cols-2 gap-1.5 pb-1">
                  <select
                    value={filterSourceId}
                    onChange={(e) => setFilterSourceId(e.target.value)}
                    aria-label="Filtrar por fuente"
                    className="text-[11px] px-2 py-1.5 rounded-md bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 truncate"
                  >
                    <option value="all">Todas las fuentes</option>
                    {sources.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.title}
                      </option>
                    ))}
                  </select>
                  <select
                    value={filterCodeId}
                    onChange={(e) => setFilterCodeId(e.target.value)}
                    aria-label="Filtrar por código"
                    className="text-[11px] px-2 py-1.5 rounded-md bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 truncate"
                  >
                    <option value="all">Todos los códigos</option>
                    {flatCodes.map((n) => (
                      <option key={n.code.id} value={n.code.id}>
                        {n.depthIndex > 0 ? `${'— '.repeat(n.depthIndex)}` : ''}
                        {n.code.name}
                      </option>
                    ))}
                  </select>
                </div>

                {filteredQuotations.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400 text-center py-6">
                    No hay citas que coincidan con el filtro actual.
                  </p>
                ) : (
                  filteredQuotations.map((q) => {
                    const src = sourceById.get(q.sourceId);
                    const loc = formatQuotationLocationLabel(q);
                    const qCodes = (codeIdsByQuotation.get(q.id) ?? [])
                      .map((cid) => codeById.get(cid))
                      .filter((c): c is Code => Boolean(c));

                    return (
                      <div
                        key={q.id}
                        className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/50 space-y-2"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              onNavigateToQuotation(q.sourceId, q.id)
                            }
                            className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600 dark:text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 truncate text-left"
                            title="Abrir cita en el lector"
                          >
                            <BookOpen className="w-3 h-3 shrink-0" />
                            <span className="truncate">
                              {src?.title ?? 'Fuente'}
                              {loc ? ` · ${loc}` : ''}
                            </span>
                            <ArrowUpRight className="w-3 h-3 shrink-0" />
                          </button>

                          <button
                            type="button"
                            onClick={() => handleInsertQuotation(q)}
                            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/60 rounded-md transition-colors whitespace-nowrap shrink-0"
                          >
                            <Plus className="w-3 h-3" />
                            Insertar
                          </button>
                        </div>

                        <p className="font-serif italic text-xs leading-relaxed text-slate-700 dark:text-slate-300 line-clamp-4">
                          «{q.selectedText}»
                        </p>

                        {qCodes.length > 0 && (
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                            {qCodes.map((c, idx) => (
                              <React.Fragment key={c.id}>
                                {idx > 0 && ' · '}
                                <span className="inline-flex items-center gap-1">
                                  <span
                                    className="inline-block w-1.5 h-1.5 rounded-full"
                                    style={{ backgroundColor: c.color }}
                                  />
                                  {c.name}
                                </span>
                              </React.Fragment>
                            ))}
                          </p>
                        )}
                      </div>
                    );
                  })
                )}
              </>
            )}

            {evidenceTab === 'codes' && (
              <>
                <button
                  type="button"
                  onClick={handleInsertCodesTable}
                  disabled={flatCodes.length === 0}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-50 rounded-lg transition-colors"
                >
                  <Table2 className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                  Insertar tabla resumen de códigos
                </button>

                {filteredCodes.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400 text-center py-6">
                    No hay códigos disponibles para insertar.
                  </p>
                ) : (
                  <div className="space-y-1.5">
                    {filteredCodes.map((node) => {
                      const count =
                        quotationIdsByCode.get(node.code.id)?.length ?? 0;
                      return (
                        <div
                          key={node.code.id}
                          style={{
                            marginLeft: `${Math.min(node.depthIndex * 10, 32)}px`,
                          }}
                          className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/50 flex items-start justify-between gap-2"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <span
                                className="w-2.5 h-2.5 rounded-sm shrink-0"
                                style={{ backgroundColor: node.code.color }}
                              />
                              <span className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
                                {node.code.name}
                              </span>
                            </div>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                              Nivel {node.level} · {count}{' '}
                              {count === 1 ? 'cita' : 'citas'}
                            </p>
                            {node.code.description && (
                              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 line-clamp-2">
                                {node.code.description}
                              </p>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              handleInsertCodeSection(node.code, node.level)
                            }
                            title="Insertar sección con definición y citas asociadas"
                            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/60 rounded-md transition-colors whitespace-nowrap shrink-0"
                          >
                            <Plus className="w-3 h-3" />
                            Sección
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </>
            )}

            {evidenceTab === 'memos' && (
              <div className="space-y-3">
                {/* Concept Map Relations Card */}
                <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100">
                      <Network className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                      Mapa Conceptual
                    </span>
                    <button
                      type="button"
                      disabled={graphEdges.length === 0}
                      onClick={handleInsertGraphRelations}
                      className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/60 disabled:opacity-40 rounded-md transition-colors whitespace-nowrap shrink-0"
                    >
                      <Plus className="w-3 h-3" />
                      Insertar todas
                    </button>
                  </div>
                  {graphEdges.length === 0 ? (
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Aún no hay conexiones trazadas en el Mapa Conceptual.
                    </p>
                  ) : (
                    <div className="space-y-1 max-h-36 overflow-y-auto">
                      {graphEdges.map((edge) => {
                        const src = graphNodeById.get(edge.sourceNodeId);
                        const dst = graphNodeById.get(edge.targetNodeId);
                        if (!src || !dst) return null;
                        return (
                          <button
                            key={edge.id}
                            type="button"
                            onClick={() =>
                              void insertSnippetAtCursor(
                                `- **${src.label}** — *${edge.relationLabel}* → **${dst.label}**`
                              )
                            }
                            className="w-full text-left text-[11px] text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-900 px-2 py-1 rounded transition-colors flex items-center justify-between gap-2"
                            title="Insertar esta relación"
                          >
                            <span className="truncate">
                              <GitBranch className="w-3 h-3 inline mr-1 text-slate-400" />
                              {src.label} <em>({edge.relationLabel})</em>{' '}
                              {dst.label}
                            </span>
                            <Plus className="w-3 h-3 text-blue-500 shrink-0" />
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Memos List */}
                <div className="space-y-2">
                  <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 px-0.5">
                    Memos analíticos ({filteredMemos.length})
                  </h3>

                  {filteredMemos.length === 0 ? (
                    <p className="text-xs text-slate-500 dark:text-slate-400 text-center py-4">
                      No hay memos para mostrar.
                    </p>
                  ) : (
                    filteredMemos.map((m) => {
                      const targetLabel = getMemoTargetLabel(m);
                      return (
                        <div
                          key={m.id}
                          className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/50 space-y-1.5"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <p className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
                                {m.title?.trim() || 'Memo analítico'}
                              </p>
                              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                                {targetLabel}
                              </p>
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              {m.targetType === 'source' && (
                                <button
                                  type="button"
                                  onClick={() => onNavigateToSource(m.targetId)}
                                  title="Abrir fuente"
                                  className="p-1 text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 rounded"
                                >
                                  <ArrowUpRight className="w-3.5 h-3.5" />
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => handleInsertMemo(m)}
                                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/60 rounded-md transition-colors whitespace-nowrap"
                              >
                                <Plus className="w-3 h-3" />
                                Insertar
                              </button>
                            </div>
                          </div>
                          <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed line-clamp-3">
                            {m.content}
                          </p>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            )}

            {evidenceTab === 'images' && (
              <div className="space-y-3">
                <input
                  ref={sidebarImageInputRef}
                  type="file"
                  accept="image/*,.png,.jpg,.jpeg,.webp,.gif,.svg,.bmp,.avif"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    void handleUploadAndInsertImage(e.target.files, true);
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  disabled={uploadingImage}
                  onClick={() => sidebarImageInputRef.current?.click()}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-blue-700 dark:text-blue-300 bg-blue-50/70 dark:bg-blue-950/50 border border-blue-200 dark:border-blue-800 hover:bg-blue-100/70 dark:hover:bg-blue-900/50 disabled:opacity-50 rounded-lg transition-colors"
                >
                  <Upload className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    {uploadingImage
                      ? 'Subiendo imagen...'
                      : 'Subir imagen e insertar'}
                  </span>
                </button>

                {filteredImageSources.length === 0 ? (
                  <div className="text-center py-6 px-3">
                    <ImageIcon className="w-7 h-7 text-slate-300 dark:text-slate-600 mx-auto" />
                    <p className="text-xs font-medium text-slate-700 dark:text-slate-300 mt-2">
                      {imageSources.length === 0
                        ? 'Todavía no hay imágenes en este proyecto'
                        : 'Sin coincidencias para la búsqueda'}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                      Podés subir imágenes acá o desde Fuentes para
                      resaltarlas, codificarlas e incluirlas en tu informe.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-2">
                    {filteredImageSources.map((img) => {
                      const thumbUrl = imageUrlBySourceId[img.id];
                      const qCount = quotationCountBySource.get(img.id) ?? 0;
                      return (
                        <div
                          key={img.id}
                          className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/50 space-y-2"
                        >
                          <div className="flex items-start gap-2.5">
                            <div className="w-14 h-14 rounded-md overflow-hidden bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 shrink-0 flex items-center justify-center">
                              {thumbUrl ? (
                                <img
                                  src={thumbUrl}
                                  alt={img.title}
                                  className="w-full h-full object-cover"
                                />
                              ) : (
                                <ImageIcon className="w-5 h-5 text-slate-400" />
                              )}
                            </div>

                            <div className="min-w-0 flex-1">
                              <p
                                className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate"
                                title={img.title}
                              >
                                {img.title}
                              </p>
                              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                                {qCount} {qCount === 1 ? 'zona resaltada' : 'zonas resaltadas'}
                              </p>
                              <div className="flex items-center gap-1.5 mt-2">
                                <button
                                  type="button"
                                  onClick={() => handleInsertProjectImage(img)}
                                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-950/60 hover:bg-blue-100 dark:hover:bg-blue-900/60 rounded-md transition-colors whitespace-nowrap"
                                >
                                  <Plus className="w-3 h-3" />
                                  Insertar
                                </button>
                                <button
                                  type="button"
                                  onClick={() => onNavigateToSource(img.id)}
                                  title="Abrir en Fuentes para resaltar y codificar"
                                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 rounded-md transition-colors whitespace-nowrap"
                                >
                                  <ArrowUpRight className="w-3 h-3" />
                                  Analizar
                                </button>
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        </aside>
      </div>

      {/* Insert / Edit Link Modal */}
      {insertLinkModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 dark:bg-slate-950/75 backdrop-blur-[1px] p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="insert-link-modal-title"
          onClick={() => setInsertLinkModalOpen(false)}
        >
          <form
            onSubmit={handleInsertLinkSubmit}
            onClick={(e) => e.stopPropagation()}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-xl max-w-md w-full p-5 space-y-4"
          >
            <div className="flex items-center justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
              <h3
                id="insert-link-modal-title"
                className="text-sm font-semibold text-slate-900 dark:text-slate-100"
              >
                {isEditingExistingLink ? 'Editar enlace' : 'Insertar enlace'}
              </h3>
              <button
                type="button"
                onClick={() => setInsertLinkModalOpen(false)}
                aria-label="Cerrar"
                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded-md"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label
                  htmlFor="insert-link-text"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                >
                  Texto del enlace
                </label>
                <input
                  id="insert-link-text"
                  type="text"
                  value={linkTextDraft}
                  onChange={(e) => setLinkTextDraft(e.target.value)}
                  placeholder="Ej: Sitio del proyecto"
                  className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                />
              </div>

              <div>
                <label
                  htmlFor="insert-link-url"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                >
                  URL
                </label>
                <input
                  id="insert-link-url"
                  type="text"
                  autoFocus
                  value={linkUrlDraft}
                  onChange={(e) => {
                    setLinkUrlDraft(e.target.value);
                    if (linkError) setLinkError(null);
                  }}
                  placeholder="https://ejemplo.com"
                  className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                />
                {linkError && (
                  <p className="text-[11px] text-red-600 dark:text-red-400 mt-1">
                    {linkError}
                  </p>
                )}
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <div>
                {isEditingExistingLink && (
                  <button
                    type="button"
                    onClick={handleRemoveLink}
                    className="px-3 py-1.5 text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/50 rounded-lg transition-colors"
                  >
                    Quitar enlace
                  </button>
                )}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setInsertLinkModalOpen(false)}
                  className="px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="px-3.5 py-1.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors"
                >
                  {isEditingExistingLink ? 'Guardar enlace' : 'Insertar enlace'}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* Insert Image Modal */}
      {insertImageModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 dark:bg-slate-950/75 backdrop-blur-[1px] p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="insert-image-modal-title"
          onClick={() => setInsertImageModalOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-xl max-w-lg w-full p-5 space-y-4 max-h-[88vh] flex flex-col"
          >
            <div className="flex items-center justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800 shrink-0">
              <div className="min-w-0">
                <h3
                  id="insert-image-modal-title"
                  className="text-sm font-semibold text-slate-900 dark:text-slate-100"
                >
                  Insertar imagen en el documento
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Las imágenes que subas también quedarán disponibles en la sección Fuentes.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInsertImageModalOpen(false)}
                aria-label="Cerrar"
                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded-md"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-4 overflow-y-auto qda-scroll pr-0.5">
              <div>
                <label
                  htmlFor="insert-image-alt"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                >
                  Pie de imagen o descripción (opcional)
                </label>
                <input
                  id="insert-image-alt"
                  type="text"
                  value={imageAltDraft}
                  onChange={(e) => setImageAltDraft(e.target.value)}
                  placeholder="Ej: Figura 1. Registro fotográfico del aula..."
                  className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                />
              </div>

              <div>
                <input
                  ref={imageUploadInputRef}
                  type="file"
                  accept="image/*,.png,.jpg,.jpeg,.webp,.gif,.svg,.bmp,.avif"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    void handleUploadAndInsertImage(e.target.files, true);
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  disabled={uploadingImage}
                  onClick={() => imageUploadInputRef.current?.click()}
                  className="w-full py-4 px-4 rounded-xl border-2 border-dashed border-slate-300 dark:border-slate-700 hover:border-blue-500 dark:hover:border-blue-400 hover:bg-blue-50/40 dark:hover:bg-blue-950/30 transition-colors flex flex-col items-center justify-center gap-1.5 text-center disabled:opacity-50"
                >
                  <Upload className="w-5 h-5 text-blue-600 dark:text-blue-400" />
                  <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                    {uploadingImage
                      ? 'Guardando e insertando...'
                      : 'Subir nueva imagen desde tu equipo'}
                  </span>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    PNG, JPG, WebP, GIF o SVG
                  </span>
                </button>
              </div>

              {imageSources.length > 0 && (
                <div className="space-y-2">
                  <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Imágenes del proyecto ({imageSources.length})
                  </p>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {imageSources.map((img) => {
                      const thumbUrl = imageUrlBySourceId[img.id];
                      return (
                        <button
                          key={img.id}
                          type="button"
                          onClick={() =>
                            handleInsertProjectImage(
                              img,
                              imageAltDraft.trim() || undefined
                            )
                          }
                          className="group text-left rounded-lg border border-slate-200 dark:border-slate-800 hover:border-blue-500 dark:hover:border-blue-400 bg-slate-50 dark:bg-slate-950/50 overflow-hidden transition-colors"
                        >
                          <div className="aspect-video bg-slate-100 dark:bg-slate-800 flex items-center justify-center overflow-hidden">
                            {thumbUrl ? (
                              <img
                                src={thumbUrl}
                                alt={img.title}
                                className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200"
                              />
                            ) : (
                              <ImageIcon className="w-5 h-5 text-slate-400" />
                            )}
                          </div>
                          <p className="px-2 py-1.5 text-[11px] font-medium text-slate-700 dark:text-slate-200 truncate">
                            {img.title}
                          </p>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <form
                onSubmit={handleInsertExternalImageUrl}
                className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2"
              >
                <label
                  htmlFor="insert-external-image-url"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  O insertar mediante URL externa
                </label>
                <div className="flex items-center gap-2">
                  <input
                    id="insert-external-image-url"
                    type="url"
                    value={externalImageUrlDraft}
                    onChange={(e) => setExternalImageUrlDraft(e.target.value)}
                    placeholder="https://ejemplo.com/imagen.png"
                    className="flex-1 min-w-0 px-3 py-1.5 text-xs bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  />
                  <button
                    type="submit"
                    disabled={!externalImageUrlDraft.trim()}
                    className="px-3 py-1.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-45 rounded-lg whitespace-nowrap shrink-0"
                  >
                    Insertar URL
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* Move Draft or Folder Modal */}
      {movingTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 dark:bg-slate-950/70 backdrop-blur-[1px] p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="move-draft-item-title"
        >
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-xl max-w-md w-full p-5 space-y-4">
            <div className="flex items-center justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
              <div className="min-w-0">
                <h3
                  id="move-draft-item-title"
                  className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate"
                >
                  {movingTarget.kind === 'draft'
                    ? 'Mover borrador a carpeta'
                    : 'Mover carpeta'}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                  {movingTarget.kind === 'draft'
                    ? movingTarget.item.title
                    : movingTarget.item.name}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setMovingTarget(null)}
                aria-label="Cerrar"
                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded-md"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="max-h-72 overflow-y-auto qda-scroll space-y-1">
              <button
                type="button"
                onClick={() => void handleMoveToDestination(null)}
                className={`w-full flex items-center gap-2 px-3 py-2 text-xs rounded-lg border text-left transition-colors ${
                  (movingTarget.kind === 'draft'
                    ? !movingTarget.item.folderId
                    : !movingTarget.item.parentId)
                    ? 'bg-blue-50/70 dark:bg-blue-950/50 border-blue-200 dark:border-blue-800 font-semibold text-blue-900 dark:text-blue-100'
                    : 'border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                <FileText className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <span>Nivel raíz (sin carpeta)</span>
              </button>

              {flatDraftFolderOptions.map((opt) => {
                const isCurrentLocation =
                  movingTarget.kind === 'draft'
                    ? movingTarget.item.folderId === opt.folder.id
                    : movingTarget.item.parentId === opt.folder.id;

                const folderMoveCheck =
                  movingTarget.kind === 'folder'
                    ? canMoveDraftFolderToParent(
                        movingTarget.item.id,
                        opt.folder.id,
                        draftFolders
                      )
                    : { allowed: true };

                const depth = getDraftFolderDepth(
                  opt.folder.id,
                  draftFolderMaps.folderById
                );

                return (
                  <button
                    key={opt.folder.id}
                    type="button"
                    disabled={!folderMoveCheck.allowed}
                    onClick={() => void handleMoveToDestination(opt.folder.id)}
                    title={folderMoveCheck.reason}
                    className={`w-full flex items-center gap-2 px-3 py-2 text-xs rounded-lg border text-left transition-colors disabled:opacity-40 disabled:pointer-events-none ${
                      isCurrentLocation
                        ? 'bg-blue-50/70 dark:bg-blue-950/50 border-blue-200 dark:border-blue-800 font-semibold text-blue-900 dark:text-blue-100'
                        : 'border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                    }`}
                    style={{ paddingLeft: `${12 + opt.depthIndex * 14}px` }}
                  >
                    <Folder className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                    <span className="flex-1 truncate">{opt.folder.name}</span>
                    <span className="text-[10px] text-slate-400 dark:text-slate-500 tabular-nums shrink-0">
                      N{depth}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Rename Draft Modal */}
      {renamingDraft && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 dark:bg-slate-950/70 backdrop-blur-[1px] p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-xl max-w-md w-full p-6">
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Renombrar borrador
            </h3>
            <form onSubmit={handleRenameDraftSubmit} className="mt-4 space-y-4">
              <input
                type="text"
                autoFocus
                required
                value={renameDraftTitle}
                onChange={(e) => setRenameDraftTitle(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
              />
              <div className="flex justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => setRenamingDraft(null)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-700"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg"
                >
                  Guardar
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Rename Folder Modal */}
      {renamingFolder && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 dark:bg-slate-950/70 backdrop-blur-[1px] p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-xl max-w-md w-full p-6">
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Renombrar carpeta
            </h3>
            <form onSubmit={handleRenameFolderSubmit} className="mt-4 space-y-4">
              <input
                type="text"
                autoFocus
                required
                value={renameFolderName}
                onChange={(e) => setRenameFolderName(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
              />
              <div className="flex justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => setRenamingFolder(null)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-700"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg"
                >
                  Guardar
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(draftToDelete)}
        title="Eliminar borrador"
        description={
          draftToDelete
            ? `¿Seguro que querés eliminar «${draftToDelete.title}»? Esta acción no se puede deshacer.`
            : ''
        }
        confirmLabel="Eliminar borrador"
        danger
        onConfirm={() => void handleConfirmDeleteDraft()}
        onCancel={() => setDraftToDelete(null)}
      />

      <ConfirmDialog
        open={Boolean(folderToDelete)}
        title="Eliminar carpeta"
        description={
          folderToDelete
            ? `¿Eliminar la carpeta «${folderToDelete.name}»? Los borradores y subcarpetas dentro no se eliminarán: pasarán al nivel superior.`
            : ''
        }
        confirmLabel="Eliminar carpeta"
        danger
        onConfirm={() => void handleConfirmDeleteFolder()}
        onCancel={() => setFolderToDelete(null)}
      />
    </div>
  );
}
