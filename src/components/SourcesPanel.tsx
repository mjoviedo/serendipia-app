import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  FileCode2,
  FilePlus2,
  FileText,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPlus,
  Globe,
  GripVertical,
  Headphones,
  Image as ImageIcon,
  Loader2,
  MoreVertical,
  Pencil,
  Plus,
  Search,
  Trash2,
  Upload,
  Video,
  X,
  Youtube,
} from 'lucide-react';
import {
  createSource,
  createSourceFolder,
  deleteSource,
  deleteSourceFolder,
  moveFolderStep,
  moveSourceStep,
  moveSourceToPosition,
  updateSource,
  updateSourceFolder,
} from '../db/database';
import type { Quotation, Source, SourceFolder } from '../types/qda';
import { convertDocxToStructuredText } from '../utils/docxConverter';
import { formatBytes } from '../utils/formatters';
import { WebImportModal } from './WebImportModal';
import {
  buildCanonicalYouTubeUrl,
  extractYouTubeVideoId,
  inferImageMimeType,
  isAudioFileName,
  isImageFileName,
  isVideoFileName,
} from '../utils/mediaUtils';
import {
  MAX_SOURCE_FOLDER_DEPTH,
  buildSourceFolderMaps,
  canCreateSubfolder,
  canMoveFolderToParent,
  countRecursiveSourcesInFolder,
  flattenFolderOptions,
  getFolderAncestorIds,
  getFolderDepth,
} from '../utils/sourceTree';
import { ConfirmDialog } from './ConfirmDialog';
import { useToast } from './ToastProvider';

interface SourcesPanelProps {
  projectId: string;
  sources: Source[];
  sourceFolders: SourceFolder[];
  quotations: Quotation[];
  activeSourceId: string | null;
  onSelectSource: (sourceId: string) => void;
}

type DraggedItem =
  | { kind: 'source'; id: string }
  | { kind: 'folder'; id: string };

type DropIndicator =
  | { kind: 'source'; id: string; position: 'before' | 'after' }
  | { kind: 'folder'; id: string }
  | { kind: 'root' };

export function SourcesPanel({
  projectId,
  sources,
  sourceFolders,
  quotations,
  activeSourceId,
  onSelectSource,
}: SourcesPanelProps) {
  const { showToast } = useToast();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const uploadTargetFolderIdRef = useRef<string | undefined>(undefined);
  const addMenuRef = useRef<HTMLDivElement>(null);
  const itemMenuRef = useRef<HTMLDivElement>(null);

  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const [importingFiles, setImportingFiles] = useState(false);

  // Drag & Drop internal reordering / folder grouping
  const [draggedItem, setDraggedItem] = useState<DraggedItem | null>(null);
  const draggedItemRef = useRef<DraggedItem | null>(null);
  const [dropIndicator, setDropIndicator] = useState<DropIndicator | null>(null);

  const DRAG_MIME_TYPE = 'application/x-serendipia-drag';

  const startInternalDrag = (
    e: React.DragEvent,
    item: DraggedItem
  ) => {
    e.stopPropagation();
    draggedItemRef.current = item;
    setIsDraggingFiles(false);
    setDraggedItem(item);
    e.dataTransfer.effectAllowed = 'move';
    try {
      e.dataTransfer.setData(DRAG_MIME_TYPE, JSON.stringify(item));
      e.dataTransfer.setData('text/plain', item.id);
    } catch {
      // Some environments restrict custom MIME types; ref fallback handles it
    }
  };

  const endInternalDrag = () => {
    draggedItemRef.current = null;
    setDraggedItem(null);
    setDropIndicator(null);
  };

  const resolveDraggedItem = (e?: React.DragEvent): DraggedItem | null => {
    if (draggedItemRef.current) return draggedItemRef.current;
    if (draggedItem) return draggedItem;
    if (e) {
      try {
        const raw = e.dataTransfer.getData(DRAG_MIME_TYPE);
        if (raw) {
          const parsed = JSON.parse(raw) as DraggedItem;
          if (
            parsed &&
            (parsed.kind === 'source' || parsed.kind === 'folder') &&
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

  // Folder expand/collapse & creation state
  const [collapsedFolderIds, setCollapsedFolderIds] = useState<Set<string>>(
    () => new Set()
  );
  const [showNewFolderForm, setShowNewFolderForm] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [newFolderParentId, setNewFolderParentId] = useState('');
  const [savingFolder, setSavingFolder] = useState(false);

  // Context action menu (⋮) for source or folder
  const [openMenuKey, setOpenMenuKey] = useState<string | null>(null);

  // Move to folder modal state
  const [movingTarget, setMovingTarget] = useState<
    | { kind: 'source'; item: Source }
    | { kind: 'folder'; item: SourceFolder }
    | null
  >(null);

  // Rename folder modal state
  const [renamingFolder, setRenamingFolder] = useState<SourceFolder | null>(
    null
  );
  const [renameFolderName, setRenameFolderName] = useState('');

  // Delete folder confirmation
  const [folderToDelete, setFolderToDelete] = useState<SourceFolder | null>(
    null
  );

  // Quick note modal state
  const [noteModalOpen, setNoteModalOpen] = useState(false);
  const [noteTitle, setNoteTitle] = useState('');
  const [noteFormat, setNoteFormat] = useState<'md' | 'txt'>('md');
  const [noteContent, setNoteContent] = useState('');
  const [savingNote, setSavingNote] = useState(false);

  // YouTube modal state
  const [youtubeModalOpen, setYoutubeModalOpen] = useState(false);
  const [youtubeUrl, setYoutubeUrl] = useState('');
  const [youtubeTitle, setYoutubeTitle] = useState('');
  const [savingYoutube, setSavingYoutube] = useState(false);

  // Web importer modal state
  const [webModalOpen, setWebModalOpen] = useState(false);

  // Rename source modal state
  const [renamingSource, setRenamingSource] = useState<Source | null>(null);
  const [renameTitle, setRenameTitle] = useState('');

  // Delete confirmation
  const [sourceToDelete, setSourceToDelete] = useState<Source | null>(null);

  useEffect(() => {
    if (!addMenuOpen) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (addMenuRef.current && !addMenuRef.current.contains(e.target as Node)) {
        setAddMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setAddMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [addMenuOpen]);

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
      if (e.key === 'Escape') {
        setOpenMenuKey(null);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [openMenuKey]);

  const quotationCountBySource = useMemo(() => {
    const counts = new Map<string, number>();
    for (const q of quotations) {
      counts.set(q.sourceId, (counts.get(q.sourceId) ?? 0) + 1);
    }
    return counts;
  }, [quotations]);

  const folderMaps = useMemo(
    () => buildSourceFolderMaps(sourceFolders, sources),
    [sourceFolders, sources]
  );

  const flatFolderOptions = useMemo(
    () => flattenFolderOptions(sourceFolders),
    [sourceFolders]
  );

  const validParentFolderOptions = useMemo(
    () =>
      flatFolderOptions.filter(
        (opt) => opt.depthIndex + 1 < MAX_SOURCE_FOLDER_DEPTH
      ),
    [flatFolderOptions]
  );

  // Search filtering preserving folder hierarchy for matching items
  const searchVisibility = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return null;

    const visibleSourceIds = new Set<string>();
    const visibleFolderIds = new Set<string>();

    for (const s of sources) {
      if (s.title.toLowerCase().includes(q)) {
        visibleSourceIds.add(s.id);
        if (s.folderId && folderMaps.folderById.has(s.folderId)) {
          visibleFolderIds.add(s.folderId);
          for (const anc of getFolderAncestorIds(
            s.folderId,
            folderMaps.folderById
          )) {
            visibleFolderIds.add(anc);
          }
        }
      }
    }

    for (const f of sourceFolders) {
      if (f.name.toLowerCase().includes(q)) {
        visibleFolderIds.add(f.id);
        for (const anc of getFolderAncestorIds(f.id, folderMaps.folderById)) {
          visibleFolderIds.add(anc);
        }
      }
    }

    return { visibleSourceIds, visibleFolderIds };
  }, [searchQuery, sources, sourceFolders, folderMaps.folderById]);

  const parsedYouTubeId = useMemo(
    () => extractYouTubeVideoId(youtubeUrl),
    [youtubeUrl]
  );

  const arrayBufferToPdfDataUrl = (buffer: ArrayBuffer): string => {
    const bytes = new Uint8Array(buffer);
    const chunkSize = 0x8000;
    let binary = '';
    for (let i = 0; i < bytes.length; i += chunkSize) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
    }
    return `data:application/pdf;base64,${btoa(binary)}`;
  };

  const processFiles = async (
    fileList: FileList | null,
    targetFolderId?: string
  ) => {
    if (!fileList || fileList.length === 0) return;

    setImportingFiles(true);
    let importedCount = 0;
    let lastCreatedId: string | null = null;
    let oversizedImported = false;

    try {
      for (const file of Array.from(fileList)) {
        const lower = file.name.toLowerCase();
        const isMd = lower.endsWith('.md') || lower.endsWith('.markdown');
        const isTxt = lower.endsWith('.txt');
        const isPdf = lower.endsWith('.pdf');
        const isDocx = lower.endsWith('.docx');
        const isAudio =
          file.type.startsWith('audio/') || isAudioFileName(file.name);
        const isVideo =
          file.type.startsWith('video/') || isVideoFileName(file.name);
        const isImage =
          file.type.startsWith('image/') || isImageFileName(file.name);

        if (
          !isMd &&
          !isTxt &&
          !isPdf &&
          !isDocx &&
          !isAudio &&
          !isVideo &&
          !isImage
        ) {
          showToast(`Formato no compatible aún: ${file.name}`, {
            description:
              'Podés subir .txt, .md, .pdf, .docx, imágenes (.png, .jpg, .webp, .gif), audio o video.',
            variant: 'info',
          });
          continue;
        }

        try {
          if (isImage) {
            const created = await createSource({
              projectId,
              title: file.name,
              type: 'image',
              content: '',
              fileSize: file.size,
              mediaBlob: file,
              mimeType: file.type || inferImageMimeType(file.name),
              folderId: targetFolderId,
            });
            if (!created.syncable) oversizedImported = true;
            importedCount++;
            lastCreatedId = created.id;
          } else if (isAudio || isVideo) {
            const created = await createSource({
              projectId,
              title: file.name,
              type: isAudio ? 'audio' : 'video',
              content: '',
              fileSize: file.size,
              mediaBlob: file,
              mimeType:
                file.type || (isAudio ? 'audio/mpeg' : 'video/mp4'),
              folderId: targetFolderId,
            });
            if (!created.syncable) oversizedImported = true;
            importedCount++;
            lastCreatedId = created.id;
          } else if (isPdf) {
            const buffer = await file.arrayBuffer();
            const pdfDataUrl = arrayBufferToPdfDataUrl(buffer);
            const created = await createSource({
              projectId,
              title: file.name,
              type: 'pdf',
              content: pdfDataUrl,
              fileSize: file.size,
              folderId: targetFolderId,
            });
            if (!created.syncable) oversizedImported = true;
            importedCount++;
            lastCreatedId = created.id;
          } else if (isDocx) {
            const buffer = await file.arrayBuffer();
            const { text } = await convertDocxToStructuredText(buffer);
            if (!text.trim()) {
              showToast(
                `El archivo Word «${file.name}» no contiene texto extraíble`,
                { variant: 'info' }
              );
              continue;
            }
            const created = await createSource({
              projectId,
              title: file.name,
              type: 'docx',
              content: text,
              folderId: targetFolderId,
            });
            importedCount++;
            lastCreatedId = created.id;
          } else {
            const text = await file.text();
            const created = await createSource({
              projectId,
              title: file.name,
              type: isMd ? 'md' : 'txt',
              content: text,
              fileSize: file.size,
              folderId: targetFolderId,
            });
            if (!created.syncable) oversizedImported = true;
            importedCount++;
            lastCreatedId = created.id;
          }
        } catch {
          showToast(`Error al procesar el archivo ${file.name}`, {
            description:
              'Verificá que el archivo no esté dañado ni protegido.',
            variant: 'error',
          });
        }
      }

      if (importedCount > 0) {
        if (targetFolderId) {
          setCollapsedFolderIds((prev) => {
            const next = new Set(prev);
            next.delete(targetFolderId);
            return next;
          });
        }
        if (lastCreatedId) onSelectSource(lastCreatedId);
        showToast(
          importedCount === 1
            ? 'Fuente importada correctamente'
            : `${importedCount} fuentes importadas`,
          {
            description: oversizedImported
              ? 'Alguno supera 25 MB: permanecerá guardado localmente sin subirse a GitHub.'
              : undefined,
            variant: 'success',
          }
        );
      }
    } finally {
      setImportingFiles(false);
    }
  };

  const handleFileInputChange = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const targetFolderId = uploadTargetFolderIdRef.current;
    uploadTargetFolderIdRef.current = undefined;
    await processFiles(e.target.files, targetFolderId);
    e.target.value = '';
  };

  const handleAsideDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDraggingFiles(false);
    if (resolveDraggedItem(e)) {
      endInternalDrag();
      return;
    }
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      await processFiles(e.dataTransfer.files);
    }
  };

  const handleCreateQuickNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!noteTitle.trim()) {
      showToast('Ingresá un título para la nota', { variant: 'error' });
      return;
    }
    if (!noteContent.trim()) {
      showToast('Escribí algún texto antes de guardar la nota', {
        variant: 'error',
      });
      return;
    }

    setSavingNote(true);
    try {
      const ext = noteFormat === 'md' ? '.md' : '.txt';
      const finalTitle = noteTitle.trim().toLowerCase().endsWith(ext)
        ? noteTitle.trim()
        : `${noteTitle.trim()}${ext}`;

      const created = await createSource({
        projectId,
        title: finalTitle,
        type: noteFormat,
        content: noteContent,
      });
      onSelectSource(created.id);
      setNoteModalOpen(false);
      setNoteTitle('');
      setNoteContent('');
      showToast('Nota rápida creada y guardada', { variant: 'success' });
    } catch {
      showToast('No se pudo guardar la nota rápida', { variant: 'error' });
    } finally {
      setSavingNote(false);
    }
  };

  const handleAddYouTube = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!parsedYouTubeId) {
      showToast('Pegá un enlace válido de YouTube', {
        description:
          'Ejemplo: https://www.youtube.com/watch?v=... o https://youtu.be/...',
        variant: 'error',
      });
      return;
    }

    setSavingYoutube(true);
    try {
      const canonicalUrl = buildCanonicalYouTubeUrl(parsedYouTubeId);
      const finalTitle = youtubeTitle.trim() || `YouTube (${parsedYouTubeId})`;
      const created = await createSource({
        projectId,
        title: finalTitle,
        type: 'youtube',
        url: canonicalUrl,
        content: canonicalUrl,
      });
      onSelectSource(created.id);
      setYoutubeModalOpen(false);
      setYoutubeUrl('');
      setYoutubeTitle('');
      showToast('Video de YouTube agregado al proyecto', {
        variant: 'success',
      });
    } catch {
      showToast('No se pudo agregar el enlace de YouTube', {
        variant: 'error',
      });
    } finally {
      setSavingYoutube(false);
    }
  };

  const handleCreateFolderSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFolderName.trim() || savingFolder) return;
    setSavingFolder(true);
    try {
      const created = await createSourceFolder({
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

  const handleRenameSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renamingSource || !renameTitle.trim()) return;
    try {
      await updateSource(renamingSource.id, { title: renameTitle });
      setRenamingSource(null);
      showToast('Nombre actualizado', { variant: 'success' });
    } catch {
      showToast('Error al renombrar la fuente', { variant: 'error' });
    }
  };

  const handleRenameFolderSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renamingFolder || !renameFolderName.trim()) return;
    try {
      await updateSourceFolder(renamingFolder.id, { name: renameFolderName });
      setRenamingFolder(null);
      showToast('Carpeta renombrada', { variant: 'success' });
    } catch {
      showToast('No se pudo renombrar la carpeta', { variant: 'error' });
    }
  };

  const handleConfirmDeleteSource = async () => {
    if (!sourceToDelete) return;
    try {
      await deleteSource(sourceToDelete.id);
      showToast(`Fuente «${sourceToDelete.title}» eliminada`, {
        variant: 'info',
      });
    } catch {
      showToast('No se pudo eliminar la fuente', { variant: 'error' });
    } finally {
      setSourceToDelete(null);
    }
  };

  const handleConfirmDeleteFolder = async () => {
    if (!folderToDelete) return;
    try {
      await deleteSourceFolder(folderToDelete.id);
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

  const handleDropOnSource = async (
    item: DraggedItem | null,
    targetSource: Source,
    siblings: Source[],
    targetIdxInSiblings: number,
    position: 'before' | 'after'
  ) => {
    if (!item || item.kind !== 'source') return;
    if (item.id === targetSource.id) return;

    const targetFolderId =
      targetSource.folderId && folderMaps.folderById.has(targetSource.folderId)
        ? targetSource.folderId
        : undefined;

    const filteredSiblings = siblings.filter((s) => s.id !== item.id);
    const adjustedTargetIdx = filteredSiblings.findIndex(
      (s) => s.id === targetSource.id
    );
    const baseIdx =
      adjustedTargetIdx >= 0 ? adjustedTargetIdx : targetIdxInSiblings;
    const insertIndex = position === 'before' ? baseIdx : baseIdx + 1;

    endInternalDrag();

    try {
      await moveSourceToPosition({
        projectId,
        sourceId: item.id,
        targetFolderId,
        targetIndex: insertIndex,
      });
    } catch {
      showToast('No se pudo reordenar la fuente', { variant: 'error' });
    }
  };

  const handleDropOnFolder = async (
    item: DraggedItem | null,
    folder: SourceFolder
  ) => {
    if (!item) return;
    endInternalDrag();

    try {
      if (item.kind === 'source') {
        await moveSourceToPosition({
          projectId,
          sourceId: item.id,
          targetFolderId: folder.id,
        });
        setCollapsedFolderIds((prev) => {
          const next = new Set(prev);
          next.delete(folder.id);
          return next;
        });
        showToast(`Fuente movida a «${folder.name}»`, { variant: 'success' });
      } else if (item.kind === 'folder' && item.id !== folder.id) {
        const check = canMoveFolderToParent(
          item.id,
          folder.id,
          sourceFolders
        );
        if (!check.allowed) {
          showToast(check.reason || 'No se pudo mover la carpeta', {
            variant: 'error',
          });
          return;
        }
        await updateSourceFolder(item.id, { parentId: folder.id });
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

  const handleDropOnRoot = async (item: DraggedItem | null) => {
    if (!item) return;
    endInternalDrag();

    try {
      if (item.kind === 'source') {
        await moveSourceToPosition({
          projectId,
          sourceId: item.id,
          targetFolderId: undefined,
        });
        showToast('Fuente movida al nivel raíz', { variant: 'success' });
      } else if (item.kind === 'folder') {
        await updateSourceFolder(item.id, { parentId: null });
        showToast('Carpeta movida al nivel raíz', { variant: 'success' });
      }
    } catch {
      showToast('No se pudo mover al nivel raíz', { variant: 'error' });
    }
  };

  const handleMoveToDestination = async (destinationFolderId: string | null) => {
    if (!movingTarget) return;
    try {
      if (movingTarget.kind === 'source') {
        await moveSourceToPosition({
          projectId,
          sourceId: movingTarget.item.id,
          targetFolderId: destinationFolderId ?? undefined,
        });
        if (destinationFolderId) {
          setCollapsedFolderIds((prev) => {
            const next = new Set(prev);
            next.delete(destinationFolderId);
            return next;
          });
        }
        showToast('Fuente movida', { variant: 'success' });
      } else {
        await updateSourceFolder(movingTarget.item.id, {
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

  const renderSourceIcon = (source: Source, isActive: boolean) => {
    const cls = `w-4 h-4 mt-0.5 shrink-0 ${
      isActive
        ? 'text-blue-600 dark:text-blue-400'
        : 'text-slate-400 dark:text-slate-500'
    }`;

    if (source.type === 'md') return <FileCode2 className={cls} />;
    if (source.type === 'image') return <ImageIcon className={cls} />;
    if (source.type === 'audio') return <Headphones className={cls} />;
    if (source.type === 'video') return <Video className={cls} />;
    if (source.type === 'youtube') {
      return (
        <Youtube
          className={`w-4 h-4 mt-0.5 shrink-0 ${
            isActive
              ? 'text-red-600 dark:text-red-400'
              : 'text-slate-400 dark:text-slate-500'
          }`}
        />
      );
    }
    if (source.type === 'web') return <Globe className={cls} />;
    return <FileText className={cls} />;
  };

  const renderSourceRow = (
    source: Source,
    siblings: Source[],
    index: number,
    depth: number
  ) => {
    if (
      searchVisibility &&
      !searchVisibility.visibleSourceIds.has(source.id)
    ) {
      return null;
    }

    const isActive = source.id === activeSourceId;
    const quoteCount = quotationCountBySource.get(source.id) ?? 0;
    const menuKey = `source:${source.id}`;
    const isMenuOpen = openMenuKey === menuKey;
    const isFirst = index === 0;
    const isLast = index === siblings.length - 1;
    const isDropBefore =
      dropIndicator?.kind === 'source' &&
      dropIndicator.id === source.id &&
      dropIndicator.position === 'before';
    const isDropAfter =
      dropIndicator?.kind === 'source' &&
      dropIndicator.id === source.id &&
      dropIndicator.position === 'after';

    return (
      <div
        key={source.id}
        className="relative"
        style={{ paddingLeft: `${Math.min(depth, 4) * 12}px` }}
      >
        {isDropBefore && (
          <div className="h-0.5 bg-blue-500 rounded-full mx-2 mb-0.5 pointer-events-none" />
        )}

        <div
          draggable={!searchVisibility}
          onDragStart={(e) => startInternalDrag(e, { kind: 'source', id: source.id })}
          onDragEnd={endInternalDrag}
          onDragOver={(e) => {
            const active = resolveDraggedItem(e);
            if (!active || active.kind !== 'source') return;
            if (active.id === source.id) return;
            e.preventDefault();
            e.stopPropagation();
            e.dataTransfer.dropEffect = 'move';
            const rect = e.currentTarget.getBoundingClientRect();
            const position =
              e.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
            setDropIndicator((prev) =>
              prev?.kind === 'source' &&
              prev.id === source.id &&
              prev.position === position
                ? prev
                : { kind: 'source', id: source.id, position }
            );
          }}
          onDrop={(e) => {
            const active = resolveDraggedItem(e);
            if (!active || active.kind !== 'source') return;
            e.preventDefault();
            e.stopPropagation();
            const rect = e.currentTarget.getBoundingClientRect();
            const position =
              e.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
            void handleDropOnSource(active, source, siblings, index, position);
          }}
          onClick={() => onSelectSource(source.id)}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              onSelectSource(source.id);
            }
          }}
          className={`group rounded-lg px-2 py-2 transition-colors flex items-start gap-1.5 border ${
            draggedItem?.kind === 'source' && draggedItem.id === source.id
              ? 'opacity-45'
              : ''
          } ${
            isActive
              ? 'bg-blue-50/70 dark:bg-blue-950/50 border-blue-200 dark:border-blue-800 text-slate-900 dark:text-slate-100'
              : 'bg-transparent border-transparent hover:bg-slate-50 dark:hover:bg-slate-800/70 text-slate-700 dark:text-slate-300'
          }`}
        >
          {!searchVisibility && (
            <span
              title="Arrastrar para reordenar o mover"
              className="mt-1 text-slate-300 dark:text-slate-600 group-hover:text-slate-400 dark:group-hover:text-slate-500 cursor-grab active:cursor-grabbing shrink-0"
            >
              <GripVertical className="w-3 h-3" />
            </span>
          )}

          {renderSourceIcon(source, isActive)}

          <div className="flex-1 min-w-0">
            <p
              className={`text-xs font-medium truncate ${
                isActive
                  ? 'text-blue-950 dark:text-blue-100'
                  : 'text-slate-900 dark:text-slate-100'
              }`}
              title={source.title}
            >
              {source.title}
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums flex items-center gap-1 min-w-0 truncate">
              <span>
                {source.type === 'youtube'
                  ? 'YOUTUBE'
                  : source.type === 'web'
                    ? 'WEB'
                    : source.type === 'image'
                      ? 'IMAGEN'
                      : source.type.toUpperCase()}
              </span>
              {source.type !== 'youtube' && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{formatBytes(source.fileSize)}</span>
                </>
              )}
              <span aria-hidden="true">·</span>
              <span>
                {quoteCount} {quoteCount === 1 ? 'cita' : 'citas'}
              </span>
            </p>
          </div>

          <div className="flex items-center gap-0.5 shrink-0">
            {!searchVisibility && siblings.length > 1 && (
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
                    void moveSourceStep(source.id, 'up');
                  }}
                  aria-label={`Subir ${source.title}`}
                  title="Subir orden"
                  className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 disabled:opacity-25 disabled:pointer-events-none rounded hover:bg-white dark:hover:bg-slate-700 transition-colors"
                >
                  <ArrowUp className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  disabled={isLast}
                  onClick={(e) => {
                    e.stopPropagation();
                    void moveSourceStep(source.id, 'down');
                  }}
                  aria-label={`Bajar ${source.title}`}
                  title="Bajar orden"
                  className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 disabled:opacity-25 disabled:pointer-events-none rounded hover:bg-white dark:hover:bg-slate-700 transition-colors"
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
              aria-label={`Acciones de ${source.title}`}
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
            {!searchVisibility && siblings.length > 1 && (
              <>
                <button
                  type="button"
                  disabled={isFirst}
                  onClick={() => {
                    setOpenMenuKey(null);
                    void moveSourceStep(source.id, 'up');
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
                    void moveSourceStep(source.id, 'down');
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
                setMovingTarget({ kind: 'source', item: source });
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
                setRenamingSource(source);
                setRenameTitle(source.title);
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
                setSourceToDelete(source);
              }}
              className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40"
            >
              <Trash2 className="w-3.5 h-3.5 shrink-0" />
              <span>Eliminar fuente</span>
            </button>
          </div>
        )}

        {isDropAfter && (
          <div className="h-0.5 bg-blue-500 rounded-full mx-2 mt-0.5 pointer-events-none" />
        )}
      </div>
    );
  };

  const renderFolderTree = (
    folder: SourceFolder,
    siblingFolders: SourceFolder[],
    folderIndex: number,
    depth: number
  ): React.ReactNode => {
    if (
      searchVisibility &&
      !searchVisibility.visibleFolderIds.has(folder.id)
    ) {
      return null;
    }

    const childFolders = folderMaps.childrenByParent.get(folder.id) ?? [];
    const childSources = folderMaps.sourcesByFolder.get(folder.id) ?? [];
    const totalCount = countRecursiveSourcesInFolder(folder.id, folderMaps);
    const isCollapsed = searchVisibility
      ? false
      : collapsedFolderIds.has(folder.id);
    const menuKey = `folder:${folder.id}`;
    const isMenuOpen = openMenuKey === menuKey;
    const isFirst = folderIndex === 0;
    const isLast = folderIndex === siblingFolders.length - 1;
    const isDropTarget =
      dropIndicator?.kind === 'folder' && dropIndicator.id === folder.id;
    const canSubfolder = canCreateSubfolder(folder.id, sourceFolders).allowed;

    return (
      <div key={folder.id} className="space-y-0.5">
        <div
          className="relative"
          style={{ paddingLeft: `${Math.min(depth, 4) * 12}px` }}
        >
          <div
            draggable={!searchVisibility}
            onDragStart={(e) => startInternalDrag(e, { kind: 'folder', id: folder.id })}
            onDragEnd={endInternalDrag}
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
            onClick={() => toggleFolderCollapsed(folder.id)}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                toggleFolderCollapsed(folder.id);
              }
            }}
            className={`group rounded-lg px-2 py-1.5 transition-colors flex items-center gap-1.5 border ${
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
              {!searchVisibility && siblingFolders.length > 1 && (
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
                      void moveFolderStep(folder.id, 'up');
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
                      void moveFolderStep(folder.id, 'down');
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
                  uploadTargetFolderIdRef.current = folder.id;
                  fileInputRef.current?.click();
                }}
                className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <Upload className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <span>Subir archivo aquí</span>
              </button>

              {!searchVisibility && siblingFolders.length > 1 && (
                <>
                  <div className="my-1 border-t border-slate-100 dark:border-slate-800" />
                  <button
                    type="button"
                    disabled={isFirst}
                    onClick={() => {
                      setOpenMenuKey(null);
                      void moveFolderStep(folder.id, 'up');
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
                      void moveFolderStep(folder.id, 'down');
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
              renderFolderTree(childFolder, childFolders, idx, depth + 1)
            )}
            {childSources.map((src, idx) =>
              renderSourceRow(src, childSources, idx, depth + 1)
            )}
            {childFolders.length === 0 &&
              childSources.length === 0 &&
              !searchVisibility && (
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

  const showRootDropZone =
    draggedItem !== null &&
    ((draggedItem.kind === 'source' &&
      Boolean(
        sources.find((s) => s.id === draggedItem.id)?.folderId &&
          folderMaps.folderById.has(
            sources.find((s) => s.id === draggedItem.id)!.folderId!
          )
      )) ||
      (draggedItem.kind === 'folder' &&
        Boolean(
          sourceFolders.find((f) => f.id === draggedItem.id)?.parentId
        )));

  const hasVisibleSearchResults =
    !searchVisibility ||
    searchVisibility.visibleSourceIds.size > 0 ||
    searchVisibility.visibleFolderIds.size > 0;

  return (
    <aside
      onDragOver={(e) => {
        if (resolveDraggedItem(e)) return;
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault();
          setIsDraggingFiles(true);
        }
      }}
      onDragLeave={() => setIsDraggingFiles(false)}
      onDrop={handleAsideDrop}
      className={`flex flex-col h-full bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 select-none transition-colors ${
        isDraggingFiles ? 'bg-blue-50/40 dark:bg-blue-950/30' : ''
      }`}
    >
      {/* Header */}
      <div className="p-4 border-b border-slate-200 dark:border-slate-800 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Fuentes
          </h2>
          <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {sources.length} {sources.length === 1 ? 'fuente' : 'fuentes'}
            {sourceFolders.length > 0 && (
              <>
                {' · '}
                {sourceFolders.length}{' '}
                {sourceFolders.length === 1 ? 'carpeta' : 'carpetas'}
              </>
            )}
          </span>
        </div>

        <div ref={addMenuRef} className="relative">
          <button
            type="button"
            onClick={() => setAddMenuOpen((open) => !open)}
            disabled={importingFiles}
            aria-haspopup="menu"
            aria-expanded={addMenuOpen}
            className="w-full inline-flex items-center justify-between gap-2 px-3 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors disabled:opacity-50"
          >
            <span className="inline-flex items-center gap-1.5 min-w-0">
              {importingFiles ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
              ) : (
                <Plus className="w-3.5 h-3.5 shrink-0" />
              )}
              <span className="truncate">
                {importingFiles ? 'Importando...' : 'Nueva fuente'}
              </span>
            </span>
            <ChevronDown
              className={`w-3.5 h-3.5 shrink-0 transition-transform ${
                addMenuOpen ? 'rotate-180' : ''
              }`}
            />
          </button>

          {addMenuOpen && (
            <div
              role="menu"
              aria-label="Opciones para agregar fuente"
              className="absolute left-0 right-0 top-full mt-1.5 z-30 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg shadow-lg p-1.5 space-y-0.5"
            >
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setAddMenuOpen(false);
                  uploadTargetFolderIdRef.current = undefined;
                  fileInputRef.current?.click();
                }}
                className="w-full flex items-start gap-2.5 px-2.5 py-2 text-left rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              >
                <Upload className="w-4 h-4 text-blue-600 dark:text-blue-400 mt-0.5 shrink-0" />
                <div className="min-w-0">
                  <p className="text-xs font-medium text-slate-900 dark:text-slate-100">
                    Subir archivo
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    PDF, Word, texto, imagen, audio o video
                  </p>
                </div>
              </button>

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setAddMenuOpen(false);
                  setNoteModalOpen(true);
                }}
                className="w-full flex items-start gap-2.5 px-2.5 py-2 text-left rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              >
                <FilePlus2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 mt-0.5 shrink-0" />
                <div className="min-w-0">
                  <p className="text-xs font-medium text-slate-900 dark:text-slate-100">
                    Nota rápida
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    Crear texto o Markdown nuevo
                  </p>
                </div>
              </button>

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setAddMenuOpen(false);
                  setYoutubeModalOpen(true);
                }}
                className="w-full flex items-start gap-2.5 px-2.5 py-2 text-left rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              >
                <Youtube className="w-4 h-4 text-red-600 dark:text-red-400 mt-0.5 shrink-0" />
                <div className="min-w-0">
                  <p className="text-xs font-medium text-slate-900 dark:text-slate-100">
                    YouTube
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    Vincular video mediante enlace
                  </p>
                </div>
              </button>

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setAddMenuOpen(false);
                  setWebModalOpen(true);
                }}
                className="w-full flex items-start gap-2.5 px-2.5 py-2 text-left rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              >
                <Globe className="w-4 h-4 text-blue-600 dark:text-blue-400 mt-0.5 shrink-0" />
                <div className="min-w-0">
                  <p className="text-xs font-medium text-slate-900 dark:text-slate-100">
                    Importar web
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    Desde URL o pegando HTML/texto
                  </p>
                </div>
              </button>
            </div>
          )}
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept=".txt,.md,.markdown,.pdf,.docx,.png,.jpg,.jpeg,.webp,.gif,.svg,.bmp,.avif,.mp3,.wav,.ogg,.oga,.m4a,.aac,.flac,.opus,.mp4,.webm,.mov,.m4v,.ogv,text/plain,text/markdown,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,image/*,audio/*,video/*"
          multiple
          onChange={handleFileInputChange}
          className="hidden"
        />

        {/* Search + New Folder Action */}
        <div className="flex items-center gap-1.5 pt-0.5 min-w-0">
          {sources.length > 0 || sourceFolders.length > 0 ? (
            <div className="relative flex-1 min-w-0">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filtrar fuentes..."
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

      {/* Sources & Subfolders Tree */}
      <div className="flex-1 overflow-y-auto qda-scroll p-2.5 space-y-1">
        {isDraggingFiles && (
          <div className="border-2 border-dashed border-blue-400 bg-blue-50 dark:bg-blue-950/50 rounded-lg p-4 text-center mb-2">
            <p className="text-xs font-medium text-blue-700 dark:text-blue-300">
              Soltá documentos, imágenes, audio o video aquí
            </p>
          </div>
        )}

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
              placeholder="Ej: Entrevistas docentes..."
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

        {sources.length === 0 && sourceFolders.length === 0 ? (
          <div className="px-3 py-8 text-center">
            <FileText className="w-8 h-8 text-slate-300 dark:text-slate-600 mx-auto" />
            <p className="text-xs font-medium text-slate-700 dark:text-slate-300 mt-3">
              Sin fuentes todavía
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
              Subí documentos (.txt, .md, .pdf, .docx), imágenes, archivos de
              audio/video, videos de YouTube o páginas web.
            </p>
          </div>
        ) : !hasVisibleSearchResults ? (
          <p className="text-xs text-slate-500 dark:text-slate-400 text-center py-6">
            Sin coincidencias para «{searchQuery}».
          </p>
        ) : (
          <div className="space-y-0.5">
            {folderMaps.rootFolders.map((folder, idx) =>
              renderFolderTree(folder, folderMaps.rootFolders, idx, 0)
            )}
            {folderMaps.rootSources.map((source, idx) =>
              renderSourceRow(source, folderMaps.rootSources, idx, 0)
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

      {/* Move Source or Folder Modal */}
      {movingTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 dark:bg-slate-950/70 backdrop-blur-[1px] p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="move-item-title"
        >
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-xl max-w-md w-full p-5 space-y-4">
            <div className="flex items-center justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
              <div className="min-w-0">
                <h3
                  id="move-item-title"
                  className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate"
                >
                  {movingTarget.kind === 'source'
                    ? 'Mover fuente a carpeta'
                    : 'Mover carpeta'}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                  {movingTarget.kind === 'source'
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
                  (movingTarget.kind === 'source'
                    ? !movingTarget.item.folderId
                    : !movingTarget.item.parentId)
                    ? 'bg-blue-50/70 dark:bg-blue-950/50 border-blue-200 dark:border-blue-800 font-semibold text-blue-900 dark:text-blue-100'
                    : 'border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                <FileText className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <span>Nivel raíz (sin carpeta)</span>
              </button>

              {flatFolderOptions.map((opt) => {
                const isCurrentLocation =
                  movingTarget.kind === 'source'
                    ? movingTarget.item.folderId === opt.folder.id
                    : movingTarget.item.parentId === opt.folder.id;

                const folderMoveCheck =
                  movingTarget.kind === 'folder'
                    ? canMoveFolderToParent(
                        movingTarget.item.id,
                        opt.folder.id,
                        sourceFolders
                      )
                    : { allowed: true };

                const depth = getFolderDepth(
                  opt.folder.id,
                  folderMaps.folderById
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

      {/* Quick Note Modal */}
      {noteModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 dark:bg-slate-950/70 backdrop-blur-[1px] p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="quick-note-title"
        >
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-xl max-w-xl w-full p-6">
            <div className="flex items-center justify-between gap-4 pb-4 border-b border-slate-100 dark:border-slate-800">
              <h3
                id="quick-note-title"
                className="text-base font-semibold text-slate-900 dark:text-slate-100"
              >
                Nueva nota de texto rápida
              </h3>
              <button
                type="button"
                onClick={() => setNoteModalOpen(false)}
                aria-label="Cerrar"
                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded-md"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateQuickNote} className="mt-4 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label
                    htmlFor="quick-note-name"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                  >
                    Título del documento
                  </label>
                  <input
                    id="quick-note-name"
                    type="text"
                    autoFocus
                    required
                    value={noteTitle}
                    onChange={(e) => setNoteTitle(e.target.value)}
                    placeholder="Ej: Diario de campo — Sesión 3"
                    className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  />
                </div>
                <div>
                  <label
                    htmlFor="quick-note-format"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                  >
                    Formato
                  </label>
                  <select
                    id="quick-note-format"
                    value={noteFormat}
                    onChange={(e) =>
                      setNoteFormat(e.target.value as 'md' | 'txt')
                    }
                    className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  >
                    <option value="md">Markdown (.md)</option>
                    <option value="txt">Texto plano (.txt)</option>
                  </select>
                </div>
              </div>

              <div>
                <label
                  htmlFor="quick-note-body"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  Contenido
                </label>
                <textarea
                  id="quick-note-body"
                  rows={8}
                  required
                  value={noteContent}
                  onChange={(e) => setNoteContent(e.target.value)}
                  placeholder="Pegá o escribí aquí la transcripción, entrevista u observación de campo..."
                  className="w-full px-3 py-2.5 text-sm bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 leading-relaxed"
                />
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setNoteModalOpen(false)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-700"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={savingNote}
                  className="px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg disabled:opacity-50"
                >
                  {savingNote ? 'Guardando...' : 'Guardar fuente'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* YouTube Modal */}
      {youtubeModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 dark:bg-slate-950/70 backdrop-blur-[1px] p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="youtube-modal-title"
        >
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-xl max-w-lg w-full p-6">
            <div className="flex items-center justify-between gap-4 pb-4 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <Youtube className="w-5 h-5 text-red-600 dark:text-red-400" />
                <h3
                  id="youtube-modal-title"
                  className="text-base font-semibold text-slate-900 dark:text-slate-100"
                >
                  Agregar video de YouTube
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setYoutubeModalOpen(false)}
                aria-label="Cerrar"
                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded-md"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleAddYouTube} className="mt-4 space-y-4">
              <div>
                <label
                  htmlFor="youtube-url-input"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  Enlace de YouTube
                </label>
                <input
                  id="youtube-url-input"
                  type="text"
                  autoFocus
                  required
                  value={youtubeUrl}
                  onChange={(e) => setYoutubeUrl(e.target.value)}
                  placeholder="https://www.youtube.com/watch?v=..."
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 font-mono focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                />
              </div>

              {parsedYouTubeId && (
                <div className="rounded-lg border border-slate-200 dark:border-slate-700 overflow-hidden bg-slate-950 aspect-video relative">
                  <img
                    src={`https://i.ytimg.com/vi/${parsedYouTubeId}/hqdefault.jpg`}
                    alt="Vista previa del video de YouTube"
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                </div>
              )}

              <div>
                <label
                  htmlFor="youtube-title-input"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  Título en el proyecto (opcional)
                </label>
                <input
                  id="youtube-title-input"
                  type="text"
                  value={youtubeTitle}
                  onChange={(e) => setYoutubeTitle(e.target.value)}
                  placeholder="Ej: Conferencia abierta — Educación híbrida"
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                />
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setYoutubeModalOpen(false)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-700"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={savingYoutube || !parsedYouTubeId}
                  className="px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg disabled:opacity-50"
                >
                  {savingYoutube ? 'Guardando...' : 'Agregar video'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Web Content Importer Modal */}
      <WebImportModal
        open={webModalOpen}
        projectId={projectId}
        onClose={() => setWebModalOpen(false)}
        onImported={onSelectSource}
      />

      {/* Rename Source Modal */}
      {renamingSource && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 dark:bg-slate-950/70 backdrop-blur-[1px] p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-xl max-w-md w-full p-6">
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Renombrar fuente
            </h3>
            <form onSubmit={handleRenameSubmit} className="mt-4 space-y-4">
              <input
                type="text"
                autoFocus
                required
                value={renameTitle}
                onChange={(e) => setRenameTitle(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
              />
              <div className="flex justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => setRenamingSource(null)}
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

      {/* Delete Source Confirm */}
      <ConfirmDialog
        open={sourceToDelete !== null}
        title="Eliminar fuente"
        description={`Se eliminará «${sourceToDelete?.title ?? ''}» y todas las citas resaltadas asociadas a esta fuente.`}
        confirmLabel="Eliminar fuente"
        danger
        onConfirm={handleConfirmDeleteSource}
        onCancel={() => setSourceToDelete(null)}
      />

      {/* Delete Folder Confirm */}
      <ConfirmDialog
        open={folderToDelete !== null}
        title="Eliminar carpeta"
        description={`Se eliminará la carpeta «${folderToDelete?.name ?? ''}». Las fuentes y subcarpetas contenidas pasarán al nivel superior sin perder citas ni análisis.`}
        confirmLabel="Eliminar carpeta"
        danger
        onConfirm={handleConfirmDeleteFolder}
        onCancel={() => setFolderToDelete(null)}
      />
    </aside>
  );
}
