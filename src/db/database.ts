import Dexie, { type Table } from 'dexie';
import type {
  Code,
  Draft,
  DraftFolder,
  GraphEdge,
  GraphNode,
  HighlightColorId,
  Memo,
  MemoTargetType,
  Project,
  Quotation,
  QuotationCode,
  QuotationLocation,
  Source,
  SourceFolder,
  SourceType,
  WebSourceMetadata,
  YouTubeTranscriptData,
} from '../types/qda';
import type { LocalSyncSummary } from '../types/sync';
import {
  canAssignCodeParent,
  canCreateChildCode,
} from '../utils/codeHierarchy';
import {
  buildDraftFolderMaps,
  canCreateDraftSubfolder,
  canMoveDraftFolderToParent,
  sortDraftFoldersByOrder,
  sortDraftsByOrder,
} from '../utils/draftTree';
import {
  buildSourceFolderMaps,
  canCreateSubfolder,
  canMoveFolderToParent,
  sortFoldersByOrder,
  sortSourcesByOrder,
} from '../utils/sourceTree';

export interface MediaBlobRecord {
  sourceId: string;
  projectId: string;
  mimeType: string;
  blob: Blob;
}

export class SerendipiaDatabase extends Dexie {
  projects!: Table<Project, string>;
  sources!: Table<Source, string>;
  sourceFolders!: Table<SourceFolder, string>;
  quotations!: Table<Quotation, string>;
  codes!: Table<Code, string>;
  quotationCodes!: Table<QuotationCode, string>;
  memos!: Table<Memo, string>;
  graphNodes!: Table<GraphNode, string>;
  graphEdges!: Table<GraphEdge, string>;
  drafts!: Table<Draft, string>;
  draftFolders!: Table<DraftFolder, string>;
  mediaBlobs!: Table<MediaBlobRecord, string>;

  constructor() {
    super('serendipia_qda_db');
    this.version(1).stores({
      projects: 'id, name, updatedAt, syncStatus',
      sources: 'id, projectId, type, title, updatedAt, syncStatus',
      quotations: 'id, projectId, sourceId, color, createdAt, syncStatus',
      codes: 'id, projectId, name, updatedAt, syncStatus',
      quotationCodes: 'id, projectId, quotationId, codeId, [quotationId+codeId], syncStatus',
      memos: 'id, projectId, targetType, targetId, [targetType+targetId], updatedAt, syncStatus',
      graphNodes: 'id, projectId, referenceType, referenceId, syncStatus',
      graphEdges: 'id, projectId, sourceNodeId, targetNodeId, syncStatus',
      drafts: 'id, projectId, title, updatedAt, syncStatus',
    });
    this.version(2).stores({
      projects: 'id, name, updatedAt, syncStatus',
      sources: 'id, projectId, type, title, updatedAt, syncStatus',
      quotations: 'id, projectId, sourceId, color, createdAt, syncStatus',
      codes: 'id, projectId, name, updatedAt, syncStatus',
      quotationCodes: 'id, projectId, quotationId, codeId, [quotationId+codeId], syncStatus',
      memos: 'id, projectId, targetType, targetId, [targetType+targetId], updatedAt, syncStatus',
      graphNodes: 'id, projectId, referenceType, referenceId, syncStatus',
      graphEdges: 'id, projectId, sourceNodeId, targetNodeId, syncStatus',
      drafts: 'id, projectId, title, updatedAt, syncStatus',
      mediaBlobs: 'sourceId, projectId',
    });
    this.version(3).stores({
      projects: 'id, name, updatedAt, syncStatus',
      sources: 'id, projectId, type, title, folderId, order, updatedAt, syncStatus',
      sourceFolders: 'id, projectId, parentId, order, updatedAt, syncStatus',
      quotations: 'id, projectId, sourceId, color, createdAt, syncStatus',
      codes: 'id, projectId, name, updatedAt, syncStatus',
      quotationCodes: 'id, projectId, quotationId, codeId, [quotationId+codeId], syncStatus',
      memos: 'id, projectId, targetType, targetId, [targetType+targetId], updatedAt, syncStatus',
      graphNodes: 'id, projectId, referenceType, referenceId, syncStatus',
      graphEdges: 'id, projectId, sourceNodeId, targetNodeId, syncStatus',
      drafts: 'id, projectId, title, updatedAt, syncStatus',
      mediaBlobs: 'sourceId, projectId',
    });
    this.version(4).stores({
      projects: 'id, name, updatedAt, syncStatus',
      sources: 'id, projectId, type, title, folderId, order, updatedAt, syncStatus',
      sourceFolders: 'id, projectId, parentId, order, updatedAt, syncStatus',
      quotations: 'id, projectId, sourceId, color, createdAt, syncStatus',
      codes: 'id, projectId, name, updatedAt, syncStatus',
      quotationCodes: 'id, projectId, quotationId, codeId, [quotationId+codeId], syncStatus',
      memos: 'id, projectId, targetType, targetId, [targetType+targetId], updatedAt, syncStatus',
      graphNodes: 'id, projectId, referenceType, referenceId, syncStatus',
      graphEdges: 'id, projectId, sourceNodeId, targetNodeId, syncStatus',
      drafts: 'id, projectId, title, folderId, order, updatedAt, syncStatus',
      draftFolders: 'id, projectId, parentId, order, updatedAt, syncStatus',
      mediaBlobs: 'sourceId, projectId',
    });
  }
}

export const db = new SerendipiaDatabase();

function nowIso(): string {
  return new Date().toISOString();
}

function createUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

const MAX_SYNCABLE_BYTES = 25 * 1024 * 1024;

export async function touchProject(projectId: string): Promise<void> {
  await db.projects.update(projectId, {
    updatedAt: nowIso(),
    syncStatus: 'modified',
  });
}

export async function createProject(input: {
  name: string;
  description: string;
}): Promise<Project> {
  const ts = nowIso();
  const project: Project = {
    id: createUuid(),
    name: input.name.trim(),
    description: input.description.trim(),
    createdAt: ts,
    updatedAt: ts,
    syncStatus: 'modified',
  };
  await db.projects.add(project);
  return project;
}

export async function updateProject(
  projectId: string,
  updates: { name: string; description: string }
): Promise<void> {
  await db.projects.update(projectId, {
    name: updates.name.trim(),
    description: updates.description.trim(),
    updatedAt: nowIso(),
    syncStatus: 'modified',
  });
}

export async function deleteProject(projectId: string): Promise<void> {
  await db.transaction(
    'rw',
    [
      db.projects,
      db.sources,
      db.sourceFolders,
      db.quotations,
      db.codes,
      db.quotationCodes,
      db.memos,
      db.graphNodes,
      db.graphEdges,
      db.drafts,
      db.draftFolders,
      db.mediaBlobs,
    ],
    async () => {
      await db.sources.where('projectId').equals(projectId).delete();
      await db.sourceFolders.where('projectId').equals(projectId).delete();
      await db.quotations.where('projectId').equals(projectId).delete();
      await db.codes.where('projectId').equals(projectId).delete();
      await db.quotationCodes.where('projectId').equals(projectId).delete();
      await db.memos.where('projectId').equals(projectId).delete();
      await db.graphNodes.where('projectId').equals(projectId).delete();
      await db.graphEdges.where('projectId').equals(projectId).delete();
      await db.drafts.where('projectId').equals(projectId).delete();
      await db.draftFolders.where('projectId').equals(projectId).delete();
      await db.mediaBlobs.where('projectId').equals(projectId).delete();
      await db.projects.delete(projectId);
    }
  );
}

export async function createSource(input: {
  projectId: string;
  title: string;
  type: SourceType;
  content: string;
  url?: string;
  webMeta?: WebSourceMetadata;
  youtubeTranscript?: YouTubeTranscriptData;
  fileSize?: number;
  mediaBlob?: Blob;
  mimeType?: string;
  folderId?: string;
}): Promise<Source> {
  const ts = nowIso();
  const sourceId = createUuid();
  const byteSize =
    input.fileSize ??
    input.mediaBlob?.size ??
    new Blob([input.content], { type: 'text/plain' }).size;

  const existingProjectSources = await db.sources
    .where('projectId')
    .equals(input.projectId)
    .toArray();
  const siblings = existingProjectSources.filter(
    (s) => (s.folderId ?? undefined) === (input.folderId ?? undefined)
  );
  const maxOrder = siblings.reduce(
    (max, s, idx) => Math.max(max, s.order ?? idx),
    -1
  );

  const source: Source = {
    id: sourceId,
    projectId: input.projectId,
    title: input.title.trim(),
    type: input.type,
    content: input.content,
    url: input.url?.trim() || undefined,
    webMeta: input.webMeta,
    youtubeTranscript: input.youtubeTranscript,
    fileSize: byteSize,
    syncable: byteSize <= MAX_SYNCABLE_BYTES,
    folderId: input.folderId || undefined,
    order: maxOrder + 1,
    createdAt: ts,
    updatedAt: ts,
    syncStatus: 'modified',
  };
  await db.transaction(
    'rw',
    [db.sources, db.mediaBlobs, db.projects],
    async () => {
      await db.sources.add(source);
      if (input.mediaBlob) {
        await db.mediaBlobs.put({
          sourceId,
          projectId: input.projectId,
          mimeType:
            input.mimeType ||
            input.mediaBlob.type ||
            'application/octet-stream',
          blob: input.mediaBlob,
        });
      }
      await touchProject(input.projectId);
    }
  );
  return source;
}

export async function getMediaBlob(
  sourceId: string
): Promise<MediaBlobRecord | undefined> {
  return db.mediaBlobs.get(sourceId);
}

export async function updateSource(
  sourceId: string,
  updates: { title?: string; content?: string }
): Promise<void> {
  const existing = await db.sources.get(sourceId);
  if (!existing) return;
  const nextContent = updates.content ?? existing.content;
  const byteSize =
    existing.type === 'audio' ||
    existing.type === 'video' ||
    existing.type === 'image'
      ? existing.fileSize
      : new Blob([nextContent], { type: 'text/plain' }).size;
  await db.transaction('rw', [db.sources, db.projects], async () => {
    await db.sources.update(sourceId, {
      title: updates.title !== undefined ? updates.title.trim() : existing.title,
      content: nextContent,
      fileSize: byteSize,
      syncable: byteSize <= MAX_SYNCABLE_BYTES,
      updatedAt: nowIso(),
      syncStatus: 'modified',
    });
    await touchProject(existing.projectId);
  });
}

export async function updateSourceYoutubeTranscript(
  sourceId: string,
  transcript: YouTubeTranscriptData | undefined
): Promise<void> {
  const existing = await db.sources.get(sourceId);
  if (!existing || existing.type !== 'youtube') return;
  await db.transaction('rw', [db.sources, db.projects], async () => {
    await db.sources.update(sourceId, {
      youtubeTranscript: transcript,
      updatedAt: nowIso(),
      syncStatus: 'modified',
    });
    await touchProject(existing.projectId);
  });
}

export async function createSourceFolder(input: {
  projectId: string;
  name: string;
  parentId?: string;
}): Promise<SourceFolder> {
  const trimmed = input.name.trim();
  if (!trimmed) {
    throw new Error('Ingresá un nombre para la carpeta.');
  }

  const projectFolders = await db.sourceFolders
    .where('projectId')
    .equals(input.projectId)
    .toArray();
  const normalizedParentId = input.parentId || undefined;
  const check = canCreateSubfolder(normalizedParentId, projectFolders);
  if (!check.allowed) {
    throw new Error(check.reason || 'No se pudo crear la subcarpeta.');
  }

  const siblings = projectFolders.filter(
    (f) => (f.parentId ?? undefined) === normalizedParentId
  );
  const maxOrder = siblings.reduce(
    (max, f, idx) => Math.max(max, f.order ?? idx),
    -1
  );

  const ts = nowIso();
  const folder: SourceFolder = {
    id: createUuid(),
    projectId: input.projectId,
    name: trimmed,
    parentId: normalizedParentId,
    order: maxOrder + 1,
    createdAt: ts,
    updatedAt: ts,
    syncStatus: 'modified',
  };

  await db.transaction('rw', [db.sourceFolders, db.projects], async () => {
    await db.sourceFolders.add(folder);
    await touchProject(input.projectId);
  });

  return folder;
}

export async function updateSourceFolder(
  folderId: string,
  updates: { name?: string; parentId?: string | null }
): Promise<void> {
  const existing = await db.sourceFolders.get(folderId);
  if (!existing) return;

  const projectFolders = await db.sourceFolders
    .where('projectId')
    .equals(existing.projectId)
    .toArray();

  const nextParentId =
    updates.parentId === undefined
      ? existing.parentId
      : updates.parentId || undefined;

  const existingParentId = existing.parentId || undefined;
  if (nextParentId !== existingParentId) {
    const check = canMoveFolderToParent(folderId, nextParentId, projectFolders);
    if (!check.allowed) {
      throw new Error(check.reason || 'No se pudo mover la carpeta.');
    }
  }

  let nextOrder = existing.order;
  if (nextParentId !== existingParentId) {
    const targetSiblings = projectFolders.filter(
      (f) => f.id !== folderId && (f.parentId || undefined) === nextParentId
    );
    nextOrder =
      targetSiblings.reduce((max, f, idx) => Math.max(max, f.order ?? idx), -1) + 1;
  }

  await db.transaction('rw', [db.sourceFolders, db.projects], async () => {
    await db.sourceFolders.update(folderId, {
      name: updates.name !== undefined ? updates.name.trim() || existing.name : existing.name,
      parentId: nextParentId,
      order: nextOrder,
      updatedAt: nowIso(),
      syncStatus: 'modified',
    });
    await touchProject(existing.projectId);
  });
}

export async function deleteSourceFolder(folderId: string): Promise<void> {
  const existing = await db.sourceFolders.get(folderId);
  if (!existing) return;

  const ts = nowIso();
  await db.transaction(
    'rw',
    [db.sourceFolders, db.sources, db.projects],
    async () => {
      const childFolders = await db.sourceFolders
        .where('projectId')
        .equals(existing.projectId)
        .and((f) => f.parentId === folderId)
        .toArray();

      for (const child of childFolders) {
        await db.sourceFolders.update(child.id, {
          parentId: existing.parentId,
          updatedAt: ts,
          syncStatus: 'modified',
        });
      }

      const childSources = await db.sources
        .where('projectId')
        .equals(existing.projectId)
        .and((s) => s.folderId === folderId)
        .toArray();

      for (const src of childSources) {
        await db.sources.update(src.id, {
          folderId: existing.parentId,
          updatedAt: ts,
          syncStatus: 'modified',
        });
      }

      await db.sourceFolders.delete(folderId);
      await touchProject(existing.projectId);
    }
  );
}

export async function moveSourceToPosition(input: {
  projectId: string;
  sourceId: string;
  targetFolderId?: string;
  targetIndex?: number;
}): Promise<void> {
  const projectSources = await db.sources
    .where('projectId')
    .equals(input.projectId)
    .toArray();
  const projectFolders = await db.sourceFolders
    .where('projectId')
    .equals(input.projectId)
    .toArray();

  const moving = projectSources.find((s) => s.id === input.sourceId);
  if (!moving) return;

  const folderIds = new Set(projectFolders.map((f) => f.id));
  const originalFolderId =
    moving.folderId && folderIds.has(moving.folderId)
      ? moving.folderId
      : undefined;
  const resolvedFolderId =
    input.targetFolderId && folderIds.has(input.targetFolderId)
      ? input.targetFolderId
      : undefined;

  const targetSiblings = sortSourcesByOrder(
    projectSources.filter(
      (s) =>
        s.id !== input.sourceId &&
        (s.folderId && folderIds.has(s.folderId) ? s.folderId : undefined) ===
          resolvedFolderId
    )
  );

  const insertAt =
    input.targetIndex === undefined
      ? targetSiblings.length
      : Math.max(0, Math.min(input.targetIndex, targetSiblings.length));

  targetSiblings.splice(insertAt, 0, moving);

  const oldSiblings =
    originalFolderId !== resolvedFolderId
      ? sortSourcesByOrder(
          projectSources.filter(
            (s) =>
              s.id !== input.sourceId &&
              (s.folderId && folderIds.has(s.folderId)
                ? s.folderId
                : undefined) === originalFolderId
          )
        )
      : [];

  const ts = nowIso();
  await db.transaction('rw', [db.sources, db.projects], async () => {
    for (let i = 0; i < targetSiblings.length; i++) {
      const s = targetSiblings[i];
      const isMoving = s.id === moving.id;
      const currentStoredFolderId =
        s.folderId && folderIds.has(s.folderId) ? s.folderId : undefined;
      const nextFolderId = isMoving ? resolvedFolderId : currentStoredFolderId;
      if (
        s.order !== i ||
        currentStoredFolderId !== nextFolderId ||
        (isMoving && originalFolderId !== resolvedFolderId)
      ) {
        await db.sources.update(s.id, {
          folderId: nextFolderId,
          order: i,
          updatedAt: ts,
          syncStatus: 'modified',
        });
      }
    }

    for (let i = 0; i < oldSiblings.length; i++) {
      const s = oldSiblings[i];
      if (s.order !== i) {
        await db.sources.update(s.id, {
          order: i,
          updatedAt: ts,
          syncStatus: 'modified',
        });
      }
    }

    await touchProject(input.projectId);
  });
}

export async function moveSourceStep(
  sourceId: string,
  direction: 'up' | 'down'
): Promise<boolean> {
  const source = await db.sources.get(sourceId);
  if (!source) return false;

  const [projectSources, projectFolders] = await Promise.all([
    db.sources.where('projectId').equals(source.projectId).toArray(),
    db.sourceFolders.where('projectId').equals(source.projectId).toArray(),
  ]);

  const maps = buildSourceFolderMaps(projectFolders, projectSources);
  const resolvedFolderId =
    source.folderId && maps.folderById.has(source.folderId)
      ? source.folderId
      : undefined;
  const siblings = resolvedFolderId
    ? maps.sourcesByFolder.get(resolvedFolderId) ?? []
    : maps.rootSources;

  const idx = siblings.findIndex((s) => s.id === sourceId);
  if (idx === -1) return false;

  const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
  if (targetIdx < 0 || targetIdx >= siblings.length) return false;

  await moveSourceToPosition({
    projectId: source.projectId,
    sourceId,
    targetFolderId: resolvedFolderId,
    targetIndex: targetIdx,
  });
  return true;
}

export async function moveFolderStep(
  folderId: string,
  direction: 'up' | 'down'
): Promise<boolean> {
  const folder = await db.sourceFolders.get(folderId);
  if (!folder) return false;

  const projectFolders = await db.sourceFolders
    .where('projectId')
    .equals(folder.projectId)
    .toArray();

  const folderById = new Map(projectFolders.map((f) => [f.id, f]));
  const resolvedParentId =
    folder.parentId && folderById.has(folder.parentId)
      ? folder.parentId
      : undefined;

  const siblings = sortFoldersByOrder(
    projectFolders.filter(
      (f) =>
        (f.parentId && folderById.has(f.parentId) ? f.parentId : undefined) ===
        resolvedParentId
    )
  );

  const idx = siblings.findIndex((f) => f.id === folderId);
  if (idx === -1) return false;

  const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
  if (targetIdx < 0 || targetIdx >= siblings.length) return false;

  const reordered = [...siblings];
  const [item] = reordered.splice(idx, 1);
  reordered.splice(targetIdx, 0, item);

  const ts = nowIso();
  await db.transaction('rw', [db.sourceFolders, db.projects], async () => {
    for (let i = 0; i < reordered.length; i++) {
      await db.sourceFolders.update(reordered[i].id, {
        order: i,
        updatedAt: ts,
        syncStatus: 'modified',
      });
    }
    await touchProject(folder.projectId);
  });
  return true;
}

export async function deleteSource(sourceId: string): Promise<void> {
  const existing = await db.sources.get(sourceId);
  if (!existing) return;

  await db.transaction(
    'rw',
    [
      db.sources,
      db.quotations,
      db.quotationCodes,
      db.memos,
      db.mediaBlobs,
      db.graphNodes,
      db.graphEdges,
      db.projects,
    ],
    async () => {
      const sourceQuotations = await db.quotations
        .where('sourceId')
        .equals(sourceId)
        .toArray();
      const quotationIds = sourceQuotations.map((q) => q.id);

      if (quotationIds.length > 0) {
        await db.quotationCodes
          .where('quotationId')
          .anyOf(quotationIds)
          .delete();
        await db.memos
          .where('targetType')
          .equals('quotation')
          .and((m) => quotationIds.includes(m.targetId))
          .delete();
      }

      const deletedRefIds = new Set(quotationIds);
      const projectNodes = await db.graphNodes
        .where('projectId')
        .equals(existing.projectId)
        .toArray();
      const nodesToDelete = projectNodes
        .filter(
          (n) => n.referenceType === 'quotation' && deletedRefIds.has(n.referenceId)
        )
        .map((n) => n.id);
      const sourceMemoIds = (
        await db.memos
          .where('[targetType+targetId]')
          .equals(['source', sourceId])
          .toArray()
      ).map((m) => m.id);
      const quoteMemoIds =
        quotationIds.length > 0
          ? (
              await db.memos
                .where('targetType')
                .equals('quotation')
                .and((m) => quotationIds.includes(m.targetId))
                .toArray()
            ).map((m) => m.id)
          : [];
      const deletedMemoSet = new Set([...sourceMemoIds, ...quoteMemoIds]);
      for (const n of projectNodes) {
        if (n.referenceType === 'memo' && deletedMemoSet.has(n.referenceId)) {
          nodesToDelete.push(n.id);
        }
      }
      if (nodesToDelete.length > 0) {
        const nodeIdSet = new Set(nodesToDelete);
        await db.graphNodes.bulkDelete(nodesToDelete);
        await db.graphEdges
          .where('projectId')
          .equals(existing.projectId)
          .and((e) => nodeIdSet.has(e.sourceNodeId) || nodeIdSet.has(e.targetNodeId))
          .delete();
      }

      await db.quotations.where('sourceId').equals(sourceId).delete();
      await db.memos
        .where('[targetType+targetId]')
        .equals(['source', sourceId])
        .delete();
      await db.mediaBlobs.delete(sourceId);
      await db.sources.delete(sourceId);
      await touchProject(existing.projectId);
    }
  );
}

export async function createQuotation(input: {
  projectId: string;
  sourceId: string;
  selectedText: string;
  color: HighlightColorId;
  location: QuotationLocation;
}): Promise<Quotation> {
  const ts = nowIso();
  const quotation: Quotation = {
    id: createUuid(),
    projectId: input.projectId,
    sourceId: input.sourceId,
    selectedText: input.selectedText,
    color: input.color,
    location: input.location,
    createdAt: ts,
    updatedAt: ts,
    syncStatus: 'modified',
  };
  await db.transaction('rw', [db.quotations, db.projects], async () => {
    await db.quotations.add(quotation);
    await touchProject(input.projectId);
  });
  return quotation;
}

export async function updateQuotationColor(
  quotationId: string,
  color: HighlightColorId
): Promise<void> {
  const existing = await db.quotations.get(quotationId);
  if (!existing) return;
  await db.transaction('rw', [db.quotations, db.projects], async () => {
    await db.quotations.update(quotationId, {
      color,
      updatedAt: nowIso(),
      syncStatus: 'modified',
    });
    await touchProject(existing.projectId);
  });
}

export async function deleteQuotation(quotationId: string): Promise<void> {
  const existing = await db.quotations.get(quotationId);
  if (!existing) return;
  await db.transaction(
    'rw',
    [
      db.quotations,
      db.quotationCodes,
      db.memos,
      db.graphNodes,
      db.graphEdges,
      db.projects,
    ],
    async () => {
      const linkedMemos = await db.memos
        .where('[targetType+targetId]')
        .equals(['quotation', quotationId])
        .toArray();
      const linkedMemoIds = new Set(linkedMemos.map((m) => m.id));

      const projectNodes = await db.graphNodes
        .where('projectId')
        .equals(existing.projectId)
        .toArray();
      const nodesToDelete = projectNodes
        .filter(
          (n) =>
            (n.referenceType === 'quotation' && n.referenceId === quotationId) ||
            (n.referenceType === 'memo' && linkedMemoIds.has(n.referenceId))
        )
        .map((n) => n.id);

      if (nodesToDelete.length > 0) {
        const nodeIdSet = new Set(nodesToDelete);
        await db.graphNodes.bulkDelete(nodesToDelete);
        await db.graphEdges
          .where('projectId')
          .equals(existing.projectId)
          .and((e) => nodeIdSet.has(e.sourceNodeId) || nodeIdSet.has(e.targetNodeId))
          .delete();
      }

      await db.quotationCodes
        .where('quotationId')
        .equals(quotationId)
        .delete();
      await db.memos
        .where('[targetType+targetId]')
        .equals(['quotation', quotationId])
        .delete();
      await db.quotations.delete(quotationId);
      await touchProject(existing.projectId);
    }
  );
}

export async function createCode(input: {
  projectId: string;
  name: string;
  color: string;
  description?: string;
  parentId?: string;
}): Promise<Code> {
  const cleanParentId = input.parentId?.trim() || undefined;
  if (cleanParentId) {
    const projectCodes = await db.codes
      .where('projectId')
      .equals(input.projectId)
      .toArray();
    const validation = canCreateChildCode(cleanParentId, projectCodes);
    if (!validation.allowed) {
      throw new Error(validation.reason || 'No se pudo asignar el código padre.');
    }
  }

  const ts = nowIso();
  const code: Code = {
    id: createUuid(),
    projectId: input.projectId,
    name: input.name.trim(),
    color: input.color,
    description: (input.description ?? '').trim(),
    parentId: cleanParentId,
    createdAt: ts,
    updatedAt: ts,
    syncStatus: 'modified',
  };
  await db.transaction('rw', [db.codes, db.projects], async () => {
    await db.codes.add(code);
    await touchProject(input.projectId);
  });
  return code;
}

export async function updateCode(
  codeId: string,
  updates: {
    name?: string;
    color?: string;
    description?: string;
    parentId?: string | null;
  }
): Promise<void> {
  const existing = await db.codes.get(codeId);
  if (!existing) return;

  let nextParentId: string | undefined = existing.parentId;
  if (updates.parentId !== undefined) {
    const candidate = updates.parentId?.trim() || undefined;
    const projectCodes = await db.codes
      .where('projectId')
      .equals(existing.projectId)
      .toArray();
    const validation = canAssignCodeParent(codeId, candidate, projectCodes);
    if (!validation.allowed) {
      throw new Error(
        validation.reason || 'No se pudo actualizar la jerarquía del código.'
      );
    }
    nextParentId = candidate;
  }

  await db.transaction('rw', [db.codes, db.projects], async () => {
    await db.codes.update(codeId, {
      name: updates.name !== undefined ? updates.name.trim() : existing.name,
      color: updates.color ?? existing.color,
      description:
        updates.description !== undefined
          ? updates.description.trim()
          : existing.description,
      parentId: nextParentId,
      updatedAt: nowIso(),
      syncStatus: 'modified',
    });
    await touchProject(existing.projectId);
  });
}

export async function deleteCode(codeId: string): Promise<void> {
  const existing = await db.codes.get(codeId);
  if (!existing) return;
  const ts = nowIso();
  await db.transaction(
    'rw',
    [
      db.codes,
      db.quotationCodes,
      db.memos,
      db.graphNodes,
      db.graphEdges,
      db.projects,
    ],
    async () => {
      // Promote direct children to the deleted code's parent so no subcodes are orphaned
      const childCodes = await db.codes
        .where('projectId')
        .equals(existing.projectId)
        .and((c) => c.parentId === codeId)
        .toArray();

      for (const child of childCodes) {
        await db.codes.update(child.id, {
          parentId: existing.parentId,
          updatedAt: ts,
          syncStatus: 'modified',
        });
      }

      const linkedMemos = await db.memos
        .where('[targetType+targetId]')
        .equals(['code', codeId])
        .toArray();
      const linkedMemoIds = new Set(linkedMemos.map((m) => m.id));

      const projectNodes = await db.graphNodes
        .where('projectId')
        .equals(existing.projectId)
        .toArray();
      const nodesToDelete = projectNodes
        .filter(
          (n) =>
            (n.referenceType === 'code' && n.referenceId === codeId) ||
            (n.referenceType === 'memo' && linkedMemoIds.has(n.referenceId))
        )
        .map((n) => n.id);

      if (nodesToDelete.length > 0) {
        const nodeIdSet = new Set(nodesToDelete);
        await db.graphNodes.bulkDelete(nodesToDelete);
        await db.graphEdges
          .where('projectId')
          .equals(existing.projectId)
          .and((e) => nodeIdSet.has(e.sourceNodeId) || nodeIdSet.has(e.targetNodeId))
          .delete();
      }

      await db.quotationCodes.where('codeId').equals(codeId).delete();
      await db.memos
        .where('[targetType+targetId]')
        .equals(['code', codeId])
        .delete();
      await db.codes.delete(codeId);
      await touchProject(existing.projectId);
    }
  );
}

export async function toggleQuotationCode(
  projectId: string,
  quotationId: string,
  codeId: string
): Promise<boolean> {
  const existing = await db.quotationCodes
    .where('[quotationId+codeId]')
    .equals([quotationId, codeId])
    .first();

  if (existing) {
    await db.transaction('rw', [db.quotationCodes, db.projects], async () => {
      await db.quotationCodes.delete(existing.id);
      await touchProject(projectId);
    });
    return false;
  }

  const ts = nowIso();
  const link: QuotationCode = {
    id: createUuid(),
    projectId,
    quotationId,
    codeId,
    createdAt: ts,
    updatedAt: ts,
    syncStatus: 'modified',
  };
  await db.transaction('rw', [db.quotationCodes, db.projects], async () => {
    await db.quotationCodes.add(link);
    await touchProject(projectId);
  });
  return true;
}

export async function createOrUpdateMemo(input: {
  id?: string;
  projectId: string;
  targetType: MemoTargetType;
  targetId: string;
  title?: string;
  content: string;
}): Promise<Memo> {
  const ts = nowIso();
  if (input.id) {
    await db.transaction('rw', [db.memos, db.projects], async () => {
      await db.memos.update(input.id!, {
        title: input.title?.trim() ?? '',
        content: input.content,
        updatedAt: ts,
        syncStatus: 'modified',
      });
      await touchProject(input.projectId);
    });
    const updated = await db.memos.get(input.id);
    return updated!;
  }

  const memo: Memo = {
    id: createUuid(),
    projectId: input.projectId,
    targetType: input.targetType,
    targetId: input.targetId,
    title: input.title?.trim() ?? '',
    content: input.content,
    createdAt: ts,
    updatedAt: ts,
    syncStatus: 'modified',
  };
  await db.transaction('rw', [db.memos, db.projects], async () => {
    await db.memos.add(memo);
    await touchProject(input.projectId);
  });
  return memo;
}

export async function deleteMemo(memoId: string): Promise<void> {
  const existing = await db.memos.get(memoId);
  if (!existing) return;
  await db.transaction(
    'rw',
    [db.memos, db.graphNodes, db.graphEdges, db.projects],
    async () => {
      const projectNodes = await db.graphNodes
        .where('projectId')
        .equals(existing.projectId)
        .toArray();
      const nodesToDelete = projectNodes
        .filter((n) => n.referenceType === 'memo' && n.referenceId === memoId)
        .map((n) => n.id);
      if (nodesToDelete.length > 0) {
        const nodeIdSet = new Set(nodesToDelete);
        await db.graphNodes.bulkDelete(nodesToDelete);
        await db.graphEdges
          .where('projectId')
          .equals(existing.projectId)
          .and((e) => nodeIdSet.has(e.sourceNodeId) || nodeIdSet.has(e.targetNodeId))
          .delete();
      }
      await db.memos.delete(memoId);
      await touchProject(existing.projectId);
    }
  );
}

export async function createGraphNode(input: {
  projectId: string;
  referenceType: 'code' | 'quotation' | 'memo';
  referenceId: string;
  label: string;
  x: number;
  y: number;
  color: string;
  repositionIfExists?: boolean;
}): Promise<{ node: GraphNode; created: boolean }> {
  const existing = await db.graphNodes
    .where('projectId')
    .equals(input.projectId)
    .and(
      (n) =>
        n.referenceType === input.referenceType &&
        n.referenceId === input.referenceId
    )
    .first();

  if (existing) {
    if (input.repositionIfExists) {
      const ts = nowIso();
      const nextX = Math.round(input.x);
      const nextY = Math.round(input.y);
      await db.transaction('rw', [db.graphNodes, db.projects], async () => {
        await db.graphNodes.update(existing.id, {
          x: nextX,
          y: nextY,
          updatedAt: ts,
          syncStatus: 'modified',
        });
        await touchProject(input.projectId);
      });
      return {
        node: { ...existing, x: nextX, y: nextY, updatedAt: ts, syncStatus: 'modified' },
        created: false,
      };
    }
    return { node: existing, created: false };
  }

  const ts = nowIso();
  const node: GraphNode = {
    id: createUuid(),
    projectId: input.projectId,
    referenceType: input.referenceType,
    referenceId: input.referenceId,
    label: input.label.trim() || 'Elemento',
    x: Math.round(input.x),
    y: Math.round(input.y),
    color: input.color,
    createdAt: ts,
    updatedAt: ts,
    syncStatus: 'modified',
  };

  await db.transaction('rw', [db.graphNodes, db.projects], async () => {
    await db.graphNodes.add(node);
    await touchProject(input.projectId);
  });

  return { node, created: true };
}

export async function updateGraphNodePosition(
  nodeId: string,
  x: number,
  y: number
): Promise<void> {
  const existing = await db.graphNodes.get(nodeId);
  if (!existing) return;
  const nextX = Math.round(x);
  const nextY = Math.round(y);
  if (existing.x === nextX && existing.y === nextY) return;
  await db.transaction('rw', [db.graphNodes, db.projects], async () => {
    await db.graphNodes.update(nodeId, {
      x: nextX,
      y: nextY,
      updatedAt: nowIso(),
      syncStatus: 'modified',
    });
    await touchProject(existing.projectId);
  });
}

export async function updateGraphNodePositionsBatch(
  projectId: string,
  positions: Array<{ id: string; x: number; y: number }>
): Promise<void> {
  if (positions.length === 0) return;
  const ts = nowIso();
  await db.transaction('rw', [db.graphNodes, db.projects], async () => {
    for (const pos of positions) {
      await db.graphNodes.update(pos.id, {
        x: Math.round(pos.x),
        y: Math.round(pos.y),
        updatedAt: ts,
        syncStatus: 'modified',
      });
    }
    await touchProject(projectId);
  });
}

export async function deleteGraphNode(nodeId: string): Promise<void> {
  const existing = await db.graphNodes.get(nodeId);
  if (!existing) return;
  await db.transaction(
    'rw',
    [db.graphNodes, db.graphEdges, db.projects],
    async () => {
      await db.graphEdges
        .where('projectId')
        .equals(existing.projectId)
        .and((e) => e.sourceNodeId === nodeId || e.targetNodeId === nodeId)
        .delete();
      await db.graphNodes.delete(nodeId);
      await touchProject(existing.projectId);
    }
  );
}

export async function createGraphEdge(input: {
  projectId: string;
  sourceNodeId: string;
  targetNodeId: string;
  sourceHandle?: string;
  targetHandle?: string;
  relationLabel: string;
}): Promise<GraphEdge> {
  if (input.sourceNodeId === input.targetNodeId) {
    throw new Error('No podés conectar un elemento consigo mismo.');
  }

  const label = input.relationLabel.trim() || 'asociado a';
  const existing = await db.graphEdges
    .where('projectId')
    .equals(input.projectId)
    .and(
      (e) =>
        e.sourceNodeId === input.sourceNodeId &&
        e.targetNodeId === input.targetNodeId &&
        e.relationLabel.toLowerCase() === label.toLowerCase()
    )
    .first();

  if (existing) {
    if (
      (input.sourceHandle && input.sourceHandle !== existing.sourceHandle) ||
      (input.targetHandle && input.targetHandle !== existing.targetHandle)
    ) {
      const nextSourceHandle = input.sourceHandle ?? existing.sourceHandle;
      const nextTargetHandle = input.targetHandle ?? existing.targetHandle;
      const ts = nowIso();
      await db.transaction('rw', [db.graphEdges, db.projects], async () => {
        await db.graphEdges.update(existing.id, {
          sourceHandle: nextSourceHandle,
          targetHandle: nextTargetHandle,
          updatedAt: ts,
          syncStatus: 'modified',
        });
        await touchProject(input.projectId);
      });
      return {
        ...existing,
        sourceHandle: nextSourceHandle,
        targetHandle: nextTargetHandle,
        updatedAt: ts,
        syncStatus: 'modified',
      };
    }
    return existing;
  }

  const ts = nowIso();
  const edge: GraphEdge = {
    id: createUuid(),
    projectId: input.projectId,
    sourceNodeId: input.sourceNodeId,
    targetNodeId: input.targetNodeId,
    sourceHandle: input.sourceHandle,
    targetHandle: input.targetHandle,
    relationLabel: label,
    createdAt: ts,
    updatedAt: ts,
    syncStatus: 'modified',
  };

  await db.transaction('rw', [db.graphEdges, db.projects], async () => {
    await db.graphEdges.add(edge);
    await touchProject(input.projectId);
  });

  return edge;
}

export async function updateGraphEdgeConnection(
  edgeId: string,
  updates: {
    sourceNodeId: string;
    targetNodeId: string;
    sourceHandle?: string;
    targetHandle?: string;
  }
): Promise<void> {
  if (updates.sourceNodeId === updates.targetNodeId) {
    throw new Error('No podés conectar un elemento consigo mismo.');
  }
  const existing = await db.graphEdges.get(edgeId);
  if (!existing) return;

  await db.transaction('rw', [db.graphEdges, db.projects], async () => {
    await db.graphEdges.update(edgeId, {
      sourceNodeId: updates.sourceNodeId,
      targetNodeId: updates.targetNodeId,
      sourceHandle: updates.sourceHandle,
      targetHandle: updates.targetHandle,
      updatedAt: nowIso(),
      syncStatus: 'modified',
    });
    await touchProject(existing.projectId);
  });
}

export async function updateGraphEdgeLabel(
  edgeId: string,
  relationLabel: string
): Promise<void> {
  const existing = await db.graphEdges.get(edgeId);
  if (!existing) return;
  const cleaned = relationLabel.trim() || 'asociado a';
  await db.transaction('rw', [db.graphEdges, db.projects], async () => {
    await db.graphEdges.update(edgeId, {
      relationLabel: cleaned,
      updatedAt: nowIso(),
      syncStatus: 'modified',
    });
    await touchProject(existing.projectId);
  });
}

export async function deleteGraphEdge(edgeId: string): Promise<void> {
  const existing = await db.graphEdges.get(edgeId);
  if (!existing) return;
  await db.transaction('rw', [db.graphEdges, db.projects], async () => {
    await db.graphEdges.delete(edgeId);
    await touchProject(existing.projectId);
  });
}

export async function clearProjectGraph(projectId: string): Promise<void> {
  await db.transaction(
    'rw',
    [db.graphNodes, db.graphEdges, db.projects],
    async () => {
      await db.graphEdges.where('projectId').equals(projectId).delete();
      await db.graphNodes.where('projectId').equals(projectId).delete();
      await touchProject(projectId);
    }
  );
}

export async function createDraft(input: {
  projectId: string;
  title?: string;
  markdownContent?: string;
  folderId?: string;
}): Promise<Draft> {
  const ts = nowIso();
  const title = input.title?.trim() || 'Informe sin título';
  const normalizedFolderId = input.folderId || undefined;

  const existingProjectDrafts = await db.drafts
    .where('projectId')
    .equals(input.projectId)
    .toArray();
  const siblings = existingProjectDrafts.filter(
    (d) => (d.folderId ?? undefined) === normalizedFolderId
  );
  const maxOrder = siblings.reduce(
    (max, d, idx) => Math.max(max, d.order ?? idx),
    -1
  );

  const draft: Draft = {
    id: createUuid(),
    projectId: input.projectId,
    title,
    markdownContent: input.markdownContent ?? '',
    folderId: normalizedFolderId,
    order: maxOrder + 1,
    createdAt: ts,
    updatedAt: ts,
    syncStatus: 'modified',
  };

  await db.transaction('rw', [db.drafts, db.projects], async () => {
    await db.drafts.add(draft);
    await touchProject(input.projectId);
  });

  return draft;
}

export async function updateDraft(
  draftId: string,
  updates: { title?: string; markdownContent?: string }
): Promise<void> {
  const existing = await db.drafts.get(draftId);
  if (!existing) return;

  await db.transaction('rw', [db.drafts, db.projects], async () => {
    await db.drafts.update(draftId, {
      title:
        updates.title !== undefined
          ? updates.title.trim() || 'Informe sin título'
          : existing.title,
      markdownContent:
        updates.markdownContent !== undefined
          ? updates.markdownContent
          : existing.markdownContent,
      updatedAt: nowIso(),
      syncStatus: 'modified',
    });
    await touchProject(existing.projectId);
  });
}

export async function deleteDraft(draftId: string): Promise<void> {
  const existing = await db.drafts.get(draftId);
  if (!existing) return;

  await db.transaction('rw', [db.drafts, db.projects], async () => {
    await db.drafts.delete(draftId);
    await touchProject(existing.projectId);
  });
}

export async function createDraftFolder(input: {
  projectId: string;
  name: string;
  parentId?: string;
}): Promise<DraftFolder> {
  const trimmed = input.name.trim();
  if (!trimmed) {
    throw new Error('Ingresá un nombre para la carpeta.');
  }

  const projectFolders = await db.draftFolders
    .where('projectId')
    .equals(input.projectId)
    .toArray();
  const normalizedParentId = input.parentId || undefined;
  const check = canCreateDraftSubfolder(normalizedParentId, projectFolders);
  if (!check.allowed) {
    throw new Error(check.reason || 'No se pudo crear la subcarpeta.');
  }

  const siblings = projectFolders.filter(
    (f) => (f.parentId ?? undefined) === normalizedParentId
  );
  const maxOrder = siblings.reduce(
    (max, f, idx) => Math.max(max, f.order ?? idx),
    -1
  );

  const ts = nowIso();
  const folder: DraftFolder = {
    id: createUuid(),
    projectId: input.projectId,
    name: trimmed,
    parentId: normalizedParentId,
    order: maxOrder + 1,
    createdAt: ts,
    updatedAt: ts,
    syncStatus: 'modified',
  };

  await db.transaction('rw', [db.draftFolders, db.projects], async () => {
    await db.draftFolders.add(folder);
    await touchProject(input.projectId);
  });

  return folder;
}

export async function updateDraftFolder(
  folderId: string,
  updates: { name?: string; parentId?: string | null }
): Promise<void> {
  const existing = await db.draftFolders.get(folderId);
  if (!existing) return;

  const projectFolders = await db.draftFolders
    .where('projectId')
    .equals(existing.projectId)
    .toArray();

  const nextParentId =
    updates.parentId === undefined
      ? existing.parentId
      : updates.parentId || undefined;

  const existingParentId = existing.parentId || undefined;
  if (nextParentId !== existingParentId) {
    const check = canMoveDraftFolderToParent(
      folderId,
      nextParentId,
      projectFolders
    );
    if (!check.allowed) {
      throw new Error(check.reason || 'No se pudo mover la carpeta.');
    }
  }

  let nextOrder = existing.order;
  if (nextParentId !== existingParentId) {
    const targetSiblings = projectFolders.filter(
      (f) => f.id !== folderId && (f.parentId || undefined) === nextParentId
    );
    nextOrder =
      targetSiblings.reduce((max, f, idx) => Math.max(max, f.order ?? idx), -1) +
      1;
  }

  await db.transaction('rw', [db.draftFolders, db.projects], async () => {
    await db.draftFolders.update(folderId, {
      name:
        updates.name !== undefined
          ? updates.name.trim() || existing.name
          : existing.name,
      parentId: nextParentId,
      order: nextOrder,
      updatedAt: nowIso(),
      syncStatus: 'modified',
    });
    await touchProject(existing.projectId);
  });
}

export async function deleteDraftFolder(folderId: string): Promise<void> {
  const existing = await db.draftFolders.get(folderId);
  if (!existing) return;

  const ts = nowIso();
  await db.transaction(
    'rw',
    [db.draftFolders, db.drafts, db.projects],
    async () => {
      const childFolders = await db.draftFolders
        .where('projectId')
        .equals(existing.projectId)
        .and((f) => f.parentId === folderId)
        .toArray();

      for (const child of childFolders) {
        await db.draftFolders.update(child.id, {
          parentId: existing.parentId,
          updatedAt: ts,
          syncStatus: 'modified',
        });
      }

      const childDrafts = await db.drafts
        .where('projectId')
        .equals(existing.projectId)
        .and((d) => d.folderId === folderId)
        .toArray();

      for (const d of childDrafts) {
        await db.drafts.update(d.id, {
          folderId: existing.parentId,
          updatedAt: ts,
          syncStatus: 'modified',
        });
      }

      await db.draftFolders.delete(folderId);
      await touchProject(existing.projectId);
    }
  );
}

export async function moveDraftToPosition(input: {
  projectId: string;
  draftId: string;
  targetFolderId?: string;
  targetIndex?: number;
}): Promise<void> {
  const [projectDrafts, projectFolders] = await Promise.all([
    db.drafts.where('projectId').equals(input.projectId).toArray(),
    db.draftFolders.where('projectId').equals(input.projectId).toArray(),
  ]);

  const moving = projectDrafts.find((d) => d.id === input.draftId);
  if (!moving) return;

  const folderIds = new Set(projectFolders.map((f) => f.id));
  const originalFolderId =
    moving.folderId && folderIds.has(moving.folderId)
      ? moving.folderId
      : undefined;
  const resolvedFolderId =
    input.targetFolderId && folderIds.has(input.targetFolderId)
      ? input.targetFolderId
      : undefined;

  const targetSiblings = sortDraftsByOrder(
    projectDrafts.filter(
      (d) =>
        d.id !== input.draftId &&
        (d.folderId && folderIds.has(d.folderId) ? d.folderId : undefined) ===
          resolvedFolderId
    )
  );

  const insertAt =
    input.targetIndex === undefined
      ? targetSiblings.length
      : Math.max(0, Math.min(input.targetIndex, targetSiblings.length));

  targetSiblings.splice(insertAt, 0, moving);

  const oldSiblings =
    originalFolderId !== resolvedFolderId
      ? sortDraftsByOrder(
          projectDrafts.filter(
            (d) =>
              d.id !== input.draftId &&
              (d.folderId && folderIds.has(d.folderId)
                ? d.folderId
                : undefined) === originalFolderId
          )
        )
      : [];

  const ts = nowIso();
  await db.transaction('rw', [db.drafts, db.projects], async () => {
    for (let i = 0; i < targetSiblings.length; i++) {
      const d = targetSiblings[i];
      const isMoving = d.id === moving.id;
      const currentStoredFolderId =
        d.folderId && folderIds.has(d.folderId) ? d.folderId : undefined;
      const nextFolderId = isMoving ? resolvedFolderId : currentStoredFolderId;
      if (
        d.order !== i ||
        currentStoredFolderId !== nextFolderId ||
        (isMoving && originalFolderId !== resolvedFolderId)
      ) {
        await db.drafts.update(d.id, {
          folderId: nextFolderId,
          order: i,
          updatedAt: ts,
          syncStatus: 'modified',
        });
      }
    }

    for (let i = 0; i < oldSiblings.length; i++) {
      const d = oldSiblings[i];
      if (d.order !== i) {
        await db.drafts.update(d.id, {
          order: i,
          updatedAt: ts,
          syncStatus: 'modified',
        });
      }
    }

    await touchProject(input.projectId);
  });
}

export async function moveDraftStep(
  draftId: string,
  direction: 'up' | 'down'
): Promise<boolean> {
  const draft = await db.drafts.get(draftId);
  if (!draft) return false;

  const [projectDrafts, projectFolders] = await Promise.all([
    db.drafts.where('projectId').equals(draft.projectId).toArray(),
    db.draftFolders.where('projectId').equals(draft.projectId).toArray(),
  ]);

  const maps = buildDraftFolderMaps(projectFolders, projectDrafts);
  const resolvedFolderId =
    draft.folderId && maps.folderById.has(draft.folderId)
      ? draft.folderId
      : undefined;
  const siblings = resolvedFolderId
    ? maps.draftsByFolder.get(resolvedFolderId) ?? []
    : maps.rootDrafts;

  const idx = siblings.findIndex((d) => d.id === draftId);
  if (idx === -1) return false;

  const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
  if (targetIdx < 0 || targetIdx >= siblings.length) return false;

  await moveDraftToPosition({
    projectId: draft.projectId,
    draftId,
    targetFolderId: resolvedFolderId,
    targetIndex: targetIdx,
  });
  return true;
}

export async function moveDraftFolderStep(
  folderId: string,
  direction: 'up' | 'down'
): Promise<boolean> {
  const folder = await db.draftFolders.get(folderId);
  if (!folder) return false;

  const projectFolders = await db.draftFolders
    .where('projectId')
    .equals(folder.projectId)
    .toArray();

  const folderById = new Map(projectFolders.map((f) => [f.id, f]));
  const resolvedParentId =
    folder.parentId && folderById.has(folder.parentId)
      ? folder.parentId
      : undefined;

  const siblings = sortDraftFoldersByOrder(
    projectFolders.filter(
      (f) =>
        (f.parentId && folderById.has(f.parentId) ? f.parentId : undefined) ===
        resolvedParentId
    )
  );

  const idx = siblings.findIndex((f) => f.id === folderId);
  if (idx === -1) return false;

  const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
  if (targetIdx < 0 || targetIdx >= siblings.length) return false;

  const reordered = [...siblings];
  const [item] = reordered.splice(idx, 1);
  reordered.splice(targetIdx, 0, item);

  const ts = nowIso();
  await db.transaction('rw', [db.draftFolders, db.projects], async () => {
    for (let i = 0; i < reordered.length; i++) {
      await db.draftFolders.update(reordered[i].id, {
        order: i,
        updatedAt: ts,
        syncStatus: 'modified',
      });
    }
    await touchProject(folder.projectId);
  });
  return true;
}

export async function seedSampleProject(): Promise<Project> {
  const ts = nowIso();
  const projectId = createUuid();

  const project: Project = {
    id: projectId,
    name: 'Trabajo Híbrido y Bienestar Docente',
    description:
      'Estudio cualitativo exploratorio sobre estrategias de adaptación, carga cognitiva y redes de apoyo en equipos universitarios.',
    createdAt: ts,
    updatedAt: ts,
    syncStatus: 'modified',
  };

  const interviewText = `# Entrevista Semiestructurada — Participante 04 (P04)

Fecha: 12 de noviembre de 2026
Rol: Docente investigadora · Facultad de Ciencias Sociales

## Bloque 1: Transición al esquema híbrido

Entrevistador: ¿Cómo describirías tu rutina semanal desde que se implementó el formato híbrido?

P04: Al principio sentía que estaba disponible las veinticuatro horas. Como los mensajes de estudiantes y colegas llegaban por la tarde o los sábados, me costaba cerrar la jornada. Con el tiempo tuve que establecer acuerdos explícitos con mi cátedra: responder consultas únicamente en la franja de la mañana y reservar los martes para escritura sin notificaciones.

Entrevistador: ¿Qué cambios notaste en tu concentración al investigar?

P04: Cuando alterno entre clases presenciales y reuniones virtuales el mismo día, la fatiga aparece mucho antes. Sin embargo, trabajar desde casa los días dedicados a lectura profunda y análisis de datos me permitió recuperar bloques de dos o tres horas continuas sin interrupciones.

## Bloque 2: Redes de apoyo y herramientas locales

Entrevistador: ¿Cómo coordinan materiales con el resto del equipo?

P04: Lo que mejor nos funcionó fue tener notas compartidas breves después de cada clase y evitar reuniones largas para temas operativos. Cuando logramos documentar los acuerdos por escrito, disminuye muchísimo la ansiedad de sentir que se nos escapa algo importante.`;

  const fieldNoteText = `Nota de Campo — Observación de Taller Departamental

Durante el encuentro del jueves se observó un consenso claro entre docentes jóvenes y titulares: la flexibilidad horaria es valorada positivamente, pero exige límites digitales claros para evitar el agotamiento.

Tres participantes mencionaron espontáneamente la importancia de contar con espacios silenciosos para tareas de lectura y análisis cualitativo.`;

  const source1Id = createUuid();
  const source2Id = createUuid();

  const source1: Source = {
    id: source1Id,
    projectId,
    title: 'Entrevista P04 — Docencia e Investigación.md',
    type: 'md',
    content: interviewText,
    fileSize: new Blob([interviewText]).size,
    syncable: true,
    createdAt: ts,
    updatedAt: ts,
    syncStatus: 'modified',
  };

  const source2: Source = {
    id: source2Id,
    projectId,
    title: 'Nota de campo — Taller departamental.txt',
    type: 'txt',
    content: fieldNoteText,
    fileSize: new Blob([fieldNoteText]).size,
    syncable: true,
    createdAt: ts,
    updatedAt: ts,
    syncStatus: 'modified',
  };

  const code1Id = createUuid();
  const code2Id = createUuid();
  const code3Id = createUuid();

  const codes: Code[] = [
    {
      id: code1Id,
      projectId,
      name: 'Desconexión digital',
      color: '#2563EB',
      description: 'Acuerdos y límites horarios frente a la hiperconectividad.',
      createdAt: ts,
      updatedAt: ts,
      syncStatus: 'modified',
    },
    {
      id: code2Id,
      projectId,
      name: 'Concentración profunda',
      color: '#059669',
      description: 'Condiciones espaciales y temporales para lectura o análisis.',
      createdAt: ts,
      updatedAt: ts,
      syncStatus: 'modified',
    },
    {
      id: code3Id,
      projectId,
      name: 'Fatiga de cambio de contexto',
      color: '#D97706',
      description: 'Desgaste al combinar presencialidad y virtualidad en un mismo día.',
      createdAt: ts,
      updatedAt: ts,
      syncStatus: 'modified',
    },
  ];

  const q1Phrase =
    'establecer acuerdos explícitos con mi cátedra: responder consultas únicamente en la franja de la mañana y reservar los martes para escritura sin notificaciones.';
  const q1Start = interviewText.indexOf(q1Phrase);

  const q2Phrase =
    'trabajar desde casa los días dedicados a lectura profunda y análisis de datos me permitió recuperar bloques de dos o tres horas continuas sin interrupciones.';
  const q2Start = interviewText.indexOf(q2Phrase);

  const q3Phrase =
    'Cuando alterno entre clases presenciales y reuniones virtuales el mismo día, la fatiga aparece mucho antes.';
  const q3Start = interviewText.indexOf(q3Phrase);

  const q1Id = createUuid();
  const q2Id = createUuid();
  const q3Id = createUuid();

  const quotations: Quotation[] = [
    {
      id: q1Id,
      projectId,
      sourceId: source1Id,
      selectedText: q1Phrase,
      color: 'sky',
      location: { startOffset: q1Start, endOffset: q1Start + q1Phrase.length },
      createdAt: ts,
      updatedAt: ts,
      syncStatus: 'modified',
    },
    {
      id: q2Id,
      projectId,
      sourceId: source1Id,
      selectedText: q2Phrase,
      color: 'emerald',
      location: { startOffset: q2Start, endOffset: q2Start + q2Phrase.length },
      createdAt: ts,
      updatedAt: ts,
      syncStatus: 'modified',
    },
    {
      id: q3Id,
      projectId,
      sourceId: source1Id,
      selectedText: q3Phrase,
      color: 'amber',
      location: { startOffset: q3Start, endOffset: q3Start + q3Phrase.length },
      createdAt: ts,
      updatedAt: ts,
      syncStatus: 'modified',
    },
  ];

  const links: QuotationCode[] = [
    {
      id: createUuid(),
      projectId,
      quotationId: q1Id,
      codeId: code1Id,
      createdAt: ts,
      updatedAt: ts,
      syncStatus: 'modified',
    },
    {
      id: createUuid(),
      projectId,
      quotationId: q2Id,
      codeId: code2Id,
      createdAt: ts,
      updatedAt: ts,
      syncStatus: 'modified',
    },
    {
      id: createUuid(),
      projectId,
      quotationId: q3Id,
      codeId: code3Id,
      createdAt: ts,
      updatedAt: ts,
      syncStatus: 'modified',
    },
  ];

  const memo1: Memo = {
    id: createUuid(),
    projectId,
    targetType: 'project',
    targetId: projectId,
    title: 'Hipótesis inicial de codificación',
    content:
      'Patrón emergente: el bienestar en modalidad híbrida no depende solo de trabajar desde casa, sino de proteger bloques temporales continuos sin alternancia presencial/virtual en la misma jornada.',
    createdAt: ts,
    updatedAt: ts,
    syncStatus: 'modified',
  };

  await db.transaction(
    'rw',
    [db.projects, db.sources, db.codes, db.quotations, db.quotationCodes, db.memos],
    async () => {
      await db.projects.add(project);
      await db.sources.bulkAdd([source1, source2]);
      await db.codes.bulkAdd(codes);
      await db.quotations.bulkAdd(quotations);
      await db.quotationCodes.bulkAdd(links);
      await db.memos.add(memo1);
    }
  );

  return project;
}

export async function getProjectLocalSyncSummary(
  projectId: string
): Promise<LocalSyncSummary | null> {
  const project = await db.projects.get(projectId);
  if (!project) return null;

  const [sources, sourceFolders, quotations, codes, quotationCodes, memos, graphNodes, graphEdges, drafts, draftFolders] =
    await Promise.all([
      db.sources.where('projectId').equals(projectId).toArray(),
      db.sourceFolders.where('projectId').equals(projectId).toArray(),
      db.quotations.where('projectId').equals(projectId).toArray(),
      db.codes.where('projectId').equals(projectId).toArray(),
      db.quotationCodes.where('projectId').equals(projectId).toArray(),
      db.memos.where('projectId').equals(projectId).toArray(),
      db.graphNodes.where('projectId').equals(projectId).toArray(),
      db.graphEdges.where('projectId').equals(projectId).toArray(),
      db.drafts.where('projectId').equals(projectId).toArray(),
      db.draftFolders.where('projectId').equals(projectId).toArray(),
    ]);

  const oversizedSources = sources
    .filter((s) => !s.syncable || s.fileSize > MAX_SYNCABLE_BYTES)
    .map((s) => ({ id: s.id, title: s.title, fileSize: s.fileSize }));

  const modifiedSources =
    sources.filter(
      (s) => s.syncable && s.fileSize <= MAX_SYNCABLE_BYTES && s.syncStatus === 'modified'
    ).length + sourceFolders.filter((f) => f.syncStatus === 'modified').length;
  const modifiedQuotations = quotations.filter((q) => q.syncStatus === 'modified').length;
  const modifiedCodes = codes.filter((c) => c.syncStatus === 'modified').length;
  const modifiedMemos = memos.filter((m) => m.syncStatus === 'modified').length;
  const modifiedLinks = quotationCodes.filter((l) => l.syncStatus === 'modified').length;
  const modifiedGraph =
    graphNodes.filter((n) => n.syncStatus === 'modified').length +
    graphEdges.filter((e) => e.syncStatus === 'modified').length;
  const modifiedDrafts =
    drafts.filter((d) => d.syncStatus === 'modified').length +
    draftFolders.filter((f) => f.syncStatus === 'modified').length;

  const projectModified = project.syncStatus === 'modified';
  const isFirstPush = !project.lastSyncSha;
  const totalModifiedItems =
    modifiedSources +
    modifiedQuotations +
    modifiedCodes +
    modifiedMemos +
    modifiedLinks +
    modifiedGraph +
    modifiedDrafts;

  const hasChanges = isFirstPush || projectModified || totalModifiedItems > 0;

  return {
    hasChanges,
    isFirstPush,
    projectModified,
    modifiedSources,
    modifiedQuotations,
    modifiedCodes,
    modifiedMemos,
    totalModifiedItems,
    oversizedSources,
    lastSyncSha: project.lastSyncSha,
  };
}

export async function markProjectAsSynced(
  projectId: string,
  commitSha: string,
  githubPath: string
): Promise<void> {
  await db.transaction(
    'rw',
    [
      db.projects,
      db.sources,
      db.sourceFolders,
      db.quotations,
      db.codes,
      db.quotationCodes,
      db.memos,
      db.graphNodes,
      db.graphEdges,
      db.drafts,
      db.draftFolders,
    ],
    async () => {
      await db.projects.update(projectId, {
        lastSyncSha: commitSha,
        githubPath,
        syncStatus: 'synced',
      });

      await db.sources
        .where('projectId')
        .equals(projectId)
        .modify((s) => {
          if (s.syncable && s.fileSize <= MAX_SYNCABLE_BYTES) {
            s.syncStatus = 'synced';
          }
        });
      await db.sourceFolders
        .where('projectId')
        .equals(projectId)
        .modify({ syncStatus: 'synced' });
      await db.quotations
        .where('projectId')
        .equals(projectId)
        .modify({ syncStatus: 'synced' });
      await db.codes
        .where('projectId')
        .equals(projectId)
        .modify({ syncStatus: 'synced' });
      await db.quotationCodes
        .where('projectId')
        .equals(projectId)
        .modify({ syncStatus: 'synced' });
      await db.memos
        .where('projectId')
        .equals(projectId)
        .modify({ syncStatus: 'synced' });
      await db.graphNodes
        .where('projectId')
        .equals(projectId)
        .modify({ syncStatus: 'synced' });
      await db.graphEdges
        .where('projectId')
        .equals(projectId)
        .modify({ syncStatus: 'synced' });
      await db.drafts
        .where('projectId')
        .equals(projectId)
        .modify({ syncStatus: 'synced' });
      await db.draftFolders
        .where('projectId')
        .equals(projectId)
        .modify({ syncStatus: 'synced' });
    }
  );
}

export async function resetProjectSyncBaseline(
  projectId: string
): Promise<void> {
  await db.projects.update(projectId, {
    lastSyncSha: undefined,
    syncStatus: 'modified',
  });
}

export interface PulledProjectPayload {
  project: Project;
  sources: Source[];
  sourceFolders?: SourceFolder[];
  mediaBlobs?: MediaBlobRecord[];
  quotations: Quotation[];
  codes: Code[];
  quotationCodes: QuotationCode[];
  memos: Memo[];
  graphNodes: GraphNode[];
  graphEdges: GraphEdge[];
  drafts: Draft[];
  draftFolders?: DraftFolder[];
}

export async function applyPulledProjectSnapshot(
  payload: PulledProjectPayload
): Promise<{ preservedOversizedCount: number }> {
  const projectId = payload.project.id;

  let preservedOversizedCount = 0;

  await db.transaction(
    'rw',
    [
      db.projects,
      db.sources,
      db.sourceFolders,
      db.quotations,
      db.codes,
      db.quotationCodes,
      db.memos,
      db.graphNodes,
      db.graphEdges,
      db.drafts,
      db.draftFolders,
      db.mediaBlobs,
    ],
    async () => {
      const existingSources = await db.sources
        .where('projectId')
        .equals(projectId)
        .toArray();
      const oversizedLocalSources = existingSources.filter(
        (s) => !s.syncable || s.fileSize > MAX_SYNCABLE_BYTES
      );
      const oversizedIds = new Set(oversizedLocalSources.map((s) => s.id));
      preservedOversizedCount = oversizedLocalSources.length;

      const existingBlobs = await db.mediaBlobs
        .where('projectId')
        .equals(projectId)
        .toArray();
      const preservedBlobs = existingBlobs.filter((b) =>
        oversizedIds.has(b.sourceId)
      );

      // Preserve local quotations tied to local-only >25MB sources if any
      const existingQuotations = await db.quotations
        .where('projectId')
        .equals(projectId)
        .toArray();
      const preservedQuotations = existingQuotations.filter((q) =>
        oversizedIds.has(q.sourceId)
      );

      await db.sources.where('projectId').equals(projectId).delete();
      await db.sourceFolders.where('projectId').equals(projectId).delete();
      await db.mediaBlobs.where('projectId').equals(projectId).delete();
      await db.quotations.where('projectId').equals(projectId).delete();
      await db.codes.where('projectId').equals(projectId).delete();
      await db.quotationCodes.where('projectId').equals(projectId).delete();
      await db.memos.where('projectId').equals(projectId).delete();
      await db.graphNodes.where('projectId').equals(projectId).delete();
      await db.graphEdges.where('projectId').equals(projectId).delete();
      await db.drafts.where('projectId').equals(projectId).delete();
      await db.draftFolders.where('projectId').equals(projectId).delete();

      await db.projects.put(payload.project);

      if ((payload.sourceFolders ?? []).length > 0) {
        await db.sourceFolders.bulkPut(payload.sourceFolders!);
      }

      const mergedSources = [
        ...payload.sources.filter((s) => !oversizedIds.has(s.id)),
        ...oversizedLocalSources,
      ];
      if (mergedSources.length > 0) await db.sources.bulkPut(mergedSources);

      const pulledBlobs = (payload.mediaBlobs ?? []).filter(
        (b) => !oversizedIds.has(b.sourceId)
      );
      const mergedBlobs = [...pulledBlobs, ...preservedBlobs];
      if (mergedBlobs.length > 0) await db.mediaBlobs.bulkPut(mergedBlobs);

      const remoteQuotationIds = new Set(payload.quotations.map((q) => q.id));
      const mergedQuotations = [
        ...payload.quotations,
        ...preservedQuotations.filter((q) => !remoteQuotationIds.has(q.id)),
      ];
      if (mergedQuotations.length > 0)
        await db.quotations.bulkPut(mergedQuotations);

      if (payload.codes.length > 0) await db.codes.bulkPut(payload.codes);
      if (payload.quotationCodes.length > 0)
        await db.quotationCodes.bulkPut(payload.quotationCodes);
      if (payload.memos.length > 0) await db.memos.bulkPut(payload.memos);
      if (payload.graphNodes.length > 0)
        await db.graphNodes.bulkPut(payload.graphNodes);
      if (payload.graphEdges.length > 0)
        await db.graphEdges.bulkPut(payload.graphEdges);
      if ((payload.draftFolders ?? []).length > 0)
        await db.draftFolders.bulkPut(payload.draftFolders!);
      if (payload.drafts.length > 0) await db.drafts.bulkPut(payload.drafts);
    }
  );

  return { preservedOversizedCount };
}

