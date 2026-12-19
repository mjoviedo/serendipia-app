import { db } from '../db/database';
import { saveTextFilePlatform } from '../services/platform';
import type {
  Code,
  Draft,
  DraftFolder,
  GraphEdge,
  GraphNode,
  Memo,
  Project,
  Quotation,
  QuotationCode,
  Source,
  SourceFolder,
  WebSourceMetadata,
} from '../types/qda';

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

function slugifyFilename(input: string): string {
  return (
    input
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'proyecto'
  );
}

export const BACKUP_FORMAT_VERSION = 1;
const MAX_BACKUP_IMPORT_BYTES = 100 * 1024 * 1024; // 100 MB guard

interface SerializedMediaBlob {
  sourceId: string;
  mimeType: string;
  base64: string;
}

export interface ProjectBackupBundle {
  format: 'serendipia-project-backup';
  version: number;
  exportedAt: string;
  project: Project;
  sources: Source[];
  sourceFolders: SourceFolder[];
  quotations: Quotation[];
  codes: Code[];
  quotationCodes: QuotationCode[];
  memos: Memo[];
  graphNodes: GraphNode[];
  graphEdges: GraphEdge[];
  drafts: Draft[];
  draftFolders: DraftFolder[];
  mediaBlobs: SerializedMediaBlob[];
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const idx = result.indexOf('base64,');
      resolve(idx >= 0 ? result.slice(idx + 7) : result);
    };
    reader.onerror = () => reject(new Error('No se pudo leer el archivo multimedia.'));
    reader.readAsDataURL(blob);
  });
}

function base64ToBlob(b64: string, mimeType: string): Blob {
  const clean = b64.replace(/\s/g, '');
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType || 'application/octet-stream' });
}

function sanitizeWebMeta(meta?: WebSourceMetadata): WebSourceMetadata | undefined {
  if (!meta || typeof meta !== 'object') return undefined;
  const safeUrl = (raw: unknown): string | undefined => {
    if (typeof raw !== 'string') return undefined;
    try {
      const u = new URL(raw);
      return u.protocol === 'http:' || u.protocol === 'https:' ? u.toString() : undefined;
    } catch {
      return undefined;
    }
  };
  return {
    canonicalUrl: safeUrl(meta.canonicalUrl),
    siteName: typeof meta.siteName === 'string' ? meta.siteName : undefined,
    author: typeof meta.author === 'string' ? meta.author : undefined,
    publishedAt: typeof meta.publishedAt === 'string' ? meta.publishedAt : undefined,
    capturedAt: typeof meta.capturedAt === 'string' ? meta.capturedAt : undefined,
    excerpt: typeof meta.excerpt === 'string' ? meta.excerpt : undefined,
    imageUrl: safeUrl(meta.imageUrl),
  };
}

export async function exportProjectBackup(projectId: string): Promise<{
  filename: string;
  sizeBytes: number;
  canceled?: boolean;
}> {
  const project = await db.projects.get(projectId);
  if (!project) {
    throw new Error('No se encontró el proyecto solicitado.');
  }

  const [
    sources,
    sourceFolders,
    quotations,
    codes,
    quotationCodes,
    memos,
    graphNodes,
    graphEdges,
    drafts,
    draftFolders,
    blobs,
  ] = await Promise.all([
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
    db.mediaBlobs.where('projectId').equals(projectId).toArray(),
  ]);

  const mediaBlobs: SerializedMediaBlob[] = [];
  for (const record of blobs) {
    if (!record.blob) continue;
    const base64 = await blobToBase64(record.blob);
    mediaBlobs.push({
      sourceId: record.sourceId,
      mimeType: record.mimeType || record.blob.type || 'application/octet-stream',
      base64,
    });
  }

  const bundle: ProjectBackupBundle = {
    format: 'serendipia-project-backup',
    version: BACKUP_FORMAT_VERSION,
    exportedAt: new Date().toISOString(),
    project: {
      ...project,
      lastSyncSha: undefined,
      githubPath: undefined,
      syncStatus: 'modified',
    },
    sources,
    sourceFolders,
    quotations,
    codes,
    quotationCodes,
    memos,
    graphNodes,
    graphEdges,
    drafts,
    draftFolders,
    mediaBlobs,
  };

  const json = JSON.stringify(bundle);
  const sizeBytes = new TextEncoder().encode(json).byteLength;
  const dateStamp = new Date().toISOString().slice(0, 10);
  const filename = `${slugifyFilename(project.name || 'proyecto')}-${dateStamp}.serendipia.json`;

  const saveRes = await saveTextFilePlatform({
    filename,
    content: json,
    mimeType: 'application/json;charset=utf-8',
    filters: [{ name: 'Respaldo Serendipia', extensions: ['json'] }],
  });

  return { filename, sizeBytes, canceled: saveRes.canceled };
}

export async function importProjectBackup(file: File): Promise<{
  projectId: string;
  projectName: string;
  sourcesCount: number;
  quotationsCount: number;
  codesCount: number;
}> {
  if (file.size > MAX_BACKUP_IMPORT_BYTES) {
    throw new Error('El respaldo supera el límite máximo permitido de 100 MB.');
  }

  let parsed: Partial<ProjectBackupBundle>;
  try {
    parsed = JSON.parse(await file.text()) as Partial<ProjectBackupBundle>;
  } catch {
    throw new Error('El archivo no es un respaldo JSON válido de Serendipia.');
  }

  if (
    parsed.format !== 'serendipia-project-backup' ||
    !parsed.project ||
    typeof parsed.project.name !== 'string'
  ) {
    throw new Error('El formato del archivo no corresponde a un respaldo de Serendipia.');
  }

  const now = new Date().toISOString();
  const newProjectId = createUuid();
  const existingProjects = await db.projects.toArray();
  const nameTaken = existingProjects.some(
    (p) => p.name.trim().toLowerCase() === parsed.project!.name.trim().toLowerCase()
  );
  const resolvedName = nameTaken
    ? `${parsed.project.name.trim()} (importado)`
    : parsed.project.name.trim() || 'Proyecto importado';

  const sourceFolderMap = new Map<string, string>();
  const draftFolderMap = new Map<string, string>();
  const sourceMap = new Map<string, string>();
  const codeMap = new Map<string, string>();
  const quotationMap = new Map<string, string>();
  const nodeMap = new Map<string, string>();

  for (const f of parsed.sourceFolders ?? []) {
    if (f?.id) sourceFolderMap.set(f.id, createUuid());
  }
  for (const f of parsed.draftFolders ?? []) {
    if (f?.id) draftFolderMap.set(f.id, createUuid());
  }
  for (const s of parsed.sources ?? []) {
    if (s?.id) sourceMap.set(s.id, createUuid());
  }
  for (const c of parsed.codes ?? []) {
    if (c?.id) codeMap.set(c.id, createUuid());
  }
  for (const q of parsed.quotations ?? []) {
    if (q?.id) quotationMap.set(q.id, createUuid());
  }
  for (const n of parsed.graphNodes ?? []) {
    if (n?.id) nodeMap.set(n.id, createUuid());
  }

  const newProject: Project = {
    id: newProjectId,
    name: resolvedName,
    description: parsed.project.description ?? '',
    createdAt: parsed.project.createdAt ?? now,
    updatedAt: now,
    syncStatus: 'modified',
  };

  const newSourceFolders: SourceFolder[] = (parsed.sourceFolders ?? [])
    .filter((f) => Boolean(f?.id && sourceFolderMap.has(f.id)))
    .map((f) => ({
      ...f,
      id: sourceFolderMap.get(f.id)!,
      projectId: newProjectId,
      parentId: f.parentId ? sourceFolderMap.get(f.parentId) : undefined,
      syncStatus: 'modified',
    }));

  const newDraftFolders: DraftFolder[] = (parsed.draftFolders ?? [])
    .filter((f) => Boolean(f?.id && draftFolderMap.has(f.id)))
    .map((f) => ({
      ...f,
      id: draftFolderMap.get(f.id)!,
      projectId: newProjectId,
      parentId: f.parentId ? draftFolderMap.get(f.parentId) : undefined,
      syncStatus: 'modified',
    }));

  const newSources: Source[] = (parsed.sources ?? [])
    .filter((s) => Boolean(s?.id && sourceMap.has(s.id)))
    .map((s) => ({
      ...s,
      id: sourceMap.get(s.id)!,
      projectId: newProjectId,
      folderId: s.folderId ? sourceFolderMap.get(s.folderId) : undefined,
      url:
        typeof s.url === 'string' && /^https?:\/\//i.test(s.url)
          ? s.url
          : undefined,
      webMeta: sanitizeWebMeta(s.webMeta),
      syncStatus: 'modified',
    }));

  const newCodes: Code[] = (parsed.codes ?? [])
    .filter((c) => Boolean(c?.id && codeMap.has(c.id)))
    .map((c) => ({
      ...c,
      id: codeMap.get(c.id)!,
      projectId: newProjectId,
      parentId: c.parentId ? codeMap.get(c.parentId) : undefined,
      syncStatus: 'modified',
    }));

  const newQuotations: Quotation[] = (parsed.quotations ?? [])
    .filter((q) => Boolean(q?.id && quotationMap.has(q.id) && sourceMap.has(q.sourceId)))
    .map((q) => ({
      ...q,
      id: quotationMap.get(q.id)!,
      projectId: newProjectId,
      sourceId: sourceMap.get(q.sourceId)!,
      syncStatus: 'modified',
    }));

  const newLinks: QuotationCode[] = (parsed.quotationCodes ?? [])
    .filter(
      (l) =>
        Boolean(l?.id) &&
        quotationMap.has(l.quotationId) &&
        codeMap.has(l.codeId)
    )
    .map((l) => ({
      ...l,
      id: createUuid(),
      projectId: newProjectId,
      quotationId: quotationMap.get(l.quotationId)!,
      codeId: codeMap.get(l.codeId)!,
      syncStatus: 'modified',
    }));

  const memoTargetMap = (targetType: Memo['targetType'], oldTargetId: string): string => {
    if (targetType === 'project') return newProjectId;
    if (targetType === 'source') return sourceMap.get(oldTargetId) ?? oldTargetId;
    if (targetType === 'quotation') return quotationMap.get(oldTargetId) ?? oldTargetId;
    if (targetType === 'code') return codeMap.get(oldTargetId) ?? oldTargetId;
    return oldTargetId;
  };

  const memoIdMap = new Map<string, string>();
  for (const m of parsed.memos ?? []) {
    if (m?.id) memoIdMap.set(m.id, createUuid());
  }

  const newMemos: Memo[] = (parsed.memos ?? [])
    .filter((m) => Boolean(m?.id && memoIdMap.has(m.id)))
    .map((m) => ({
      ...m,
      id: memoIdMap.get(m.id)!,
      projectId: newProjectId,
      targetId: memoTargetMap(m.targetType, m.targetId),
      syncStatus: 'modified',
    }));

  const remapGraphReferenceId = (
    referenceType: GraphNode['referenceType'],
    oldId: string
  ): string => {
    if (referenceType === 'code') return codeMap.get(oldId) ?? oldId;
    if (referenceType === 'quotation') return quotationMap.get(oldId) ?? oldId;
    if (referenceType === 'memo') return memoIdMap.get(oldId) ?? oldId;
    return oldId;
  };

  const newGraphNodes: GraphNode[] = (parsed.graphNodes ?? [])
    .filter((n) => Boolean(n?.id && nodeMap.has(n.id)))
    .map((n) => ({
      ...n,
      id: nodeMap.get(n.id)!,
      projectId: newProjectId,
      referenceId: remapGraphReferenceId(n.referenceType, n.referenceId),
      syncStatus: 'modified',
    }));

  const newGraphEdges: GraphEdge[] = (parsed.graphEdges ?? [])
    .filter(
      (e) =>
        Boolean(e?.id) &&
        nodeMap.has(e.sourceNodeId) &&
        nodeMap.has(e.targetNodeId)
    )
    .map((e) => ({
      ...e,
      id: createUuid(),
      projectId: newProjectId,
      sourceNodeId: nodeMap.get(e.sourceNodeId)!,
      targetNodeId: nodeMap.get(e.targetNodeId)!,
      syncStatus: 'modified',
    }));

  const remapEmbeddedImages = (md: string): string =>
    md.replace(/serendipia-img:\/\/([a-zA-Z0-9-]+)/g, (full, oldId: string) => {
      const nextId = sourceMap.get(oldId);
      return nextId ? `serendipia-img://${nextId}` : full;
    });

  const newDrafts: Draft[] = (parsed.drafts ?? [])
    .filter((d) => Boolean(d?.id))
    .map((d) => ({
      ...d,
      id: createUuid(),
      projectId: newProjectId,
      folderId: d.folderId ? draftFolderMap.get(d.folderId) : undefined,
      markdownContent: remapEmbeddedImages(d.markdownContent ?? ''),
      syncStatus: 'modified',
    }));

  const newBlobs = (parsed.mediaBlobs ?? [])
    .filter((b) => Boolean(b?.sourceId && b?.base64 && sourceMap.has(b.sourceId)))
    .map((b) => ({
      sourceId: sourceMap.get(b.sourceId)!,
      projectId: newProjectId,
      mimeType: b.mimeType || 'application/octet-stream',
      blob: base64ToBlob(b.base64, b.mimeType || 'application/octet-stream'),
    }));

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
      await db.projects.add(newProject);
      if (newSourceFolders.length) await db.sourceFolders.bulkAdd(newSourceFolders);
      if (newDraftFolders.length) await db.draftFolders.bulkAdd(newDraftFolders);
      if (newSources.length) await db.sources.bulkAdd(newSources);
      if (newCodes.length) await db.codes.bulkAdd(newCodes);
      if (newQuotations.length) await db.quotations.bulkAdd(newQuotations);
      if (newLinks.length) await db.quotationCodes.bulkAdd(newLinks);
      if (newMemos.length) await db.memos.bulkAdd(newMemos);
      if (newGraphNodes.length) await db.graphNodes.bulkAdd(newGraphNodes);
      if (newGraphEdges.length) await db.graphEdges.bulkAdd(newGraphEdges);
      if (newDrafts.length) await db.drafts.bulkAdd(newDrafts);
      if (newBlobs.length) await db.mediaBlobs.bulkAdd(newBlobs);
    }
  );

  return {
    projectId: newProjectId,
    projectName: resolvedName,
    sourcesCount: newSources.length,
    quotationsCount: newQuotations.length,
    codesCount: newCodes.length,
  };
}
