import type { Draft, DraftFolder } from '../types/qda';

export const MAX_DRAFT_FOLDER_DEPTH = 5;

export function sortDraftsByOrder(drafts: Draft[]): Draft[] {
  return [...drafts].sort((a, b) => {
    const orderA = a.order ?? Number.MAX_SAFE_INTEGER;
    const orderB = b.order ?? Number.MAX_SAFE_INTEGER;
    if (orderA !== orderB) return orderA - orderB;
    return a.createdAt.localeCompare(b.createdAt);
  });
}

export function sortDraftFoldersByOrder(folders: DraftFolder[]): DraftFolder[] {
  return [...folders].sort((a, b) => {
    const orderA = a.order ?? Number.MAX_SAFE_INTEGER;
    const orderB = b.order ?? Number.MAX_SAFE_INTEGER;
    if (orderA !== orderB) return orderA - orderB;
    return a.createdAt.localeCompare(b.createdAt);
  });
}

export interface DraftFolderMaps {
  folderById: Map<string, DraftFolder>;
  childrenByParent: Map<string, DraftFolder[]>;
  rootFolders: DraftFolder[];
  draftsByFolder: Map<string, Draft[]>;
  rootDrafts: Draft[];
}

export function buildDraftFolderMaps(
  folders: DraftFolder[],
  drafts: Draft[]
): DraftFolderMaps {
  const folderById = new Map<string, DraftFolder>();
  for (const f of folders) {
    folderById.set(f.id, f);
  }

  const childrenByParent = new Map<string, DraftFolder[]>();
  const rootFolders: DraftFolder[] = [];

  for (const f of sortDraftFoldersByOrder(folders)) {
    const validParentId =
      f.parentId && f.parentId !== f.id && folderById.has(f.parentId)
        ? f.parentId
        : undefined;
    if (validParentId) {
      const list = childrenByParent.get(validParentId) ?? [];
      list.push(f);
      childrenByParent.set(validParentId, list);
    } else {
      rootFolders.push(f);
    }
  }

  const draftsByFolder = new Map<string, Draft[]>();
  const rootDrafts: Draft[] = [];

  for (const d of sortDraftsByOrder(drafts)) {
    const validFolderId =
      d.folderId && folderById.has(d.folderId) ? d.folderId : undefined;
    if (validFolderId) {
      const list = draftsByFolder.get(validFolderId) ?? [];
      list.push(d);
      draftsByFolder.set(validFolderId, list);
    } else {
      rootDrafts.push(d);
    }
  }

  return {
    folderById,
    childrenByParent,
    rootFolders,
    draftsByFolder,
    rootDrafts,
  };
}

export function getDraftFolderDepth(
  folderId: string,
  folderById: Map<string, DraftFolder>
): number {
  let depth = 1;
  let current = folderById.get(folderId);
  const visited = new Set<string>([folderId]);

  while (current?.parentId && folderById.has(current.parentId)) {
    if (visited.has(current.parentId)) break;
    visited.add(current.parentId);
    depth += 1;
    current = folderById.get(current.parentId);
    if (depth >= MAX_DRAFT_FOLDER_DEPTH + 5) break;
  }

  return depth;
}

export function getDraftFolderSubtreeDepth(
  folderId: string,
  childrenByParent: Map<string, DraftFolder[]>,
  visited = new Set<string>()
): number {
  if (visited.has(folderId)) return 0;
  visited.add(folderId);
  const children = childrenByParent.get(folderId) ?? [];
  if (children.length === 0) return 1;

  let maxChild = 0;
  for (const child of children) {
    const d = getDraftFolderSubtreeDepth(child.id, childrenByParent, visited);
    if (d > maxChild) maxChild = d;
  }
  return 1 + maxChild;
}

export function getDescendantDraftFolderIds(
  folderId: string,
  childrenByParent: Map<string, DraftFolder[]>
): Set<string> {
  const result = new Set<string>();
  const stack = [...(childrenByParent.get(folderId) ?? [])];
  while (stack.length > 0) {
    const current = stack.pop()!;
    if (result.has(current.id)) continue;
    result.add(current.id);
    const kids = childrenByParent.get(current.id);
    if (kids) stack.push(...kids);
  }
  return result;
}

export function getDraftFolderAncestorIds(
  folderId: string,
  folderById: Map<string, DraftFolder>
): string[] {
  const ancestors: string[] = [];
  let current = folderById.get(folderId);
  const visited = new Set<string>([folderId]);
  while (current?.parentId && folderById.has(current.parentId)) {
    if (visited.has(current.parentId)) break;
    visited.add(current.parentId);
    ancestors.push(current.parentId);
    current = folderById.get(current.parentId);
  }
  return ancestors;
}

export function canCreateDraftSubfolder(
  parentId: string | undefined | null,
  folders: DraftFolder[]
): { allowed: boolean; reason?: string } {
  if (!parentId) return { allowed: true };
  const folderById = new Map(folders.map((f) => [f.id, f]));
  if (!folderById.has(parentId)) {
    return { allowed: false, reason: 'La carpeta padre ya no existe.' };
  }
  const parentDepth = getDraftFolderDepth(parentId, folderById);
  if (parentDepth >= MAX_DRAFT_FOLDER_DEPTH) {
    return {
      allowed: false,
      reason: `Se alcanzó el máximo de ${MAX_DRAFT_FOLDER_DEPTH} niveles de subcarpetas.`,
    };
  }
  return { allowed: true };
}

export function canMoveDraftFolderToParent(
  folderId: string,
  targetParentId: string | undefined | null,
  folders: DraftFolder[]
): { allowed: boolean; reason?: string } {
  if (!targetParentId) return { allowed: true };
  if (targetParentId === folderId) {
    return {
      allowed: false,
      reason: 'Una carpeta no puede estar dentro de sí misma.',
    };
  }
  const { folderById, childrenByParent } = buildDraftFolderMaps(folders, []);
  if (!folderById.has(folderId)) {
    return { allowed: false, reason: 'La carpeta no existe.' };
  }
  if (!folderById.has(targetParentId)) {
    return { allowed: false, reason: 'La carpeta destino no existe.' };
  }
  const descendants = getDescendantDraftFolderIds(folderId, childrenByParent);
  if (descendants.has(targetParentId)) {
    return {
      allowed: false,
      reason:
        'No podés mover una carpeta dentro de una de sus propias subcarpetas.',
    };
  }
  const parentDepth = getDraftFolderDepth(targetParentId, folderById);
  const subtreeDepth = getDraftFolderSubtreeDepth(folderId, childrenByParent);
  if (parentDepth + subtreeDepth > MAX_DRAFT_FOLDER_DEPTH) {
    return {
      allowed: false,
      reason: `Superaría el máximo de ${MAX_DRAFT_FOLDER_DEPTH} niveles de subcarpetas.`,
    };
  }
  return { allowed: true };
}

export interface FlatDraftFolderOption {
  folder: DraftFolder;
  depthIndex: number;
  pathLabel: string;
}

export function flattenDraftFolderOptions(
  folders: DraftFolder[]
): FlatDraftFolderOption[] {
  const { childrenByParent, rootFolders } = buildDraftFolderMaps(folders, []);
  const result: FlatDraftFolderOption[] = [];
  const visited = new Set<string>();

  const walk = (folder: DraftFolder, depthIndex: number, parts: string[]) => {
    if (visited.has(folder.id)) return;
    visited.add(folder.id);
    const nextParts = [...parts, folder.name];
    result.push({
      folder,
      depthIndex,
      pathLabel: nextParts.join(' / '),
    });
    for (const child of childrenByParent.get(folder.id) ?? []) {
      walk(child, depthIndex + 1, nextParts);
    }
  };

  for (const root of rootFolders) {
    walk(root, 0, []);
  }
  for (const f of sortDraftFoldersByOrder(folders)) {
    if (!visited.has(f.id)) walk(f, 0, []);
  }
  return result;
}

export function countRecursiveDraftsInFolder(
  folderId: string,
  maps: DraftFolderMaps,
  visited = new Set<string>()
): number {
  if (visited.has(folderId)) return 0;
  visited.add(folderId);
  let total = (maps.draftsByFolder.get(folderId) ?? []).length;
  for (const child of maps.childrenByParent.get(folderId) ?? []) {
    total += countRecursiveDraftsInFolder(child.id, maps, visited);
  }
  return total;
}
