import type { Source, SourceFolder } from '../types/qda';

export const MAX_SOURCE_FOLDER_DEPTH = 5;

export function sortSourcesByOrder(sources: Source[]): Source[] {
  return [...sources].sort((a, b) => {
    const orderA = a.order ?? Number.MAX_SAFE_INTEGER;
    const orderB = b.order ?? Number.MAX_SAFE_INTEGER;
    if (orderA !== orderB) return orderA - orderB;
    return a.createdAt.localeCompare(b.createdAt);
  });
}

export function sortFoldersByOrder(folders: SourceFolder[]): SourceFolder[] {
  return [...folders].sort((a, b) => {
    const orderA = a.order ?? Number.MAX_SAFE_INTEGER;
    const orderB = b.order ?? Number.MAX_SAFE_INTEGER;
    if (orderA !== orderB) return orderA - orderB;
    return a.createdAt.localeCompare(b.createdAt);
  });
}

export interface SourceFolderMaps {
  folderById: Map<string, SourceFolder>;
  childrenByParent: Map<string, SourceFolder[]>;
  rootFolders: SourceFolder[];
  sourcesByFolder: Map<string, Source[]>;
  rootSources: Source[];
}

export function buildSourceFolderMaps(
  folders: SourceFolder[],
  sources: Source[]
): SourceFolderMaps {
  const folderById = new Map<string, SourceFolder>();
  for (const f of folders) {
    folderById.set(f.id, f);
  }

  const childrenByParent = new Map<string, SourceFolder[]>();
  const rootFolders: SourceFolder[] = [];

  for (const f of sortFoldersByOrder(folders)) {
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

  const sourcesByFolder = new Map<string, Source[]>();
  const rootSources: Source[] = [];

  for (const s of sortSourcesByOrder(sources)) {
    const validFolderId =
      s.folderId && folderById.has(s.folderId) ? s.folderId : undefined;
    if (validFolderId) {
      const list = sourcesByFolder.get(validFolderId) ?? [];
      list.push(s);
      sourcesByFolder.set(validFolderId, list);
    } else {
      rootSources.push(s);
    }
  }

  return {
    folderById,
    childrenByParent,
    rootFolders,
    sourcesByFolder,
    rootSources,
  };
}

export function getFolderDepth(
  folderId: string,
  folderById: Map<string, SourceFolder>
): number {
  let depth = 1;
  let current = folderById.get(folderId);
  const visited = new Set<string>([folderId]);

  while (current?.parentId && folderById.has(current.parentId)) {
    if (visited.has(current.parentId)) break;
    visited.add(current.parentId);
    depth += 1;
    current = folderById.get(current.parentId);
    if (depth >= MAX_SOURCE_FOLDER_DEPTH + 5) break;
  }

  return depth;
}

export function getFolderSubtreeDepth(
  folderId: string,
  childrenByParent: Map<string, SourceFolder[]>,
  visited = new Set<string>()
): number {
  if (visited.has(folderId)) return 0;
  visited.add(folderId);
  const children = childrenByParent.get(folderId) ?? [];
  if (children.length === 0) return 1;

  let maxChild = 0;
  for (const child of children) {
    const d = getFolderSubtreeDepth(child.id, childrenByParent, visited);
    if (d > maxChild) maxChild = d;
  }
  return 1 + maxChild;
}

export function getDescendantFolderIds(
  folderId: string,
  childrenByParent: Map<string, SourceFolder[]>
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

export function getFolderAncestorIds(
  folderId: string,
  folderById: Map<string, SourceFolder>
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

export function canCreateSubfolder(
  parentId: string | undefined | null,
  folders: SourceFolder[]
): { allowed: boolean; reason?: string } {
  if (!parentId) return { allowed: true };
  const folderById = new Map(folders.map((f) => [f.id, f]));
  if (!folderById.has(parentId)) {
    return { allowed: false, reason: 'La carpeta padre ya no existe.' };
  }
  const parentDepth = getFolderDepth(parentId, folderById);
  if (parentDepth >= MAX_SOURCE_FOLDER_DEPTH) {
    return {
      allowed: false,
      reason: `Se alcanzó el máximo de ${MAX_SOURCE_FOLDER_DEPTH} niveles de subcarpetas.`,
    };
  }
  return { allowed: true };
}

export function canMoveFolderToParent(
  folderId: string,
  targetParentId: string | undefined | null,
  folders: SourceFolder[]
): { allowed: boolean; reason?: string } {
  if (!targetParentId) return { allowed: true };
  if (targetParentId === folderId) {
    return {
      allowed: false,
      reason: 'Una carpeta no puede estar dentro de sí misma.',
    };
  }
  const { folderById, childrenByParent } = buildSourceFolderMaps(folders, []);
  if (!folderById.has(folderId)) {
    return { allowed: false, reason: 'La carpeta no existe.' };
  }
  if (!folderById.has(targetParentId)) {
    return { allowed: false, reason: 'La carpeta destino no existe.' };
  }
  const descendants = getDescendantFolderIds(folderId, childrenByParent);
  if (descendants.has(targetParentId)) {
    return {
      allowed: false,
      reason: 'No podés mover una carpeta dentro de una de sus propias subcarpetas.',
    };
  }
  const parentDepth = getFolderDepth(targetParentId, folderById);
  const subtreeDepth = getFolderSubtreeDepth(folderId, childrenByParent);
  if (parentDepth + subtreeDepth > MAX_SOURCE_FOLDER_DEPTH) {
    return {
      allowed: false,
      reason: `Superaría el máximo de ${MAX_SOURCE_FOLDER_DEPTH} niveles de subcarpetas.`,
    };
  }
  return { allowed: true };
}

export interface FlatFolderOption {
  folder: SourceFolder;
  depthIndex: number;
  pathLabel: string;
}

export function flattenFolderOptions(folders: SourceFolder[]): FlatFolderOption[] {
  const { childrenByParent, rootFolders } = buildSourceFolderMaps(folders, []);
  const result: FlatFolderOption[] = [];
  const visited = new Set<string>();

  const walk = (folder: SourceFolder, depthIndex: number, parts: string[]) => {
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
  for (const f of sortFoldersByOrder(folders)) {
    if (!visited.has(f.id)) walk(f, 0, []);
  }
  return result;
}

export function countRecursiveSourcesInFolder(
  folderId: string,
  maps: SourceFolderMaps,
  visited = new Set<string>()
): number {
  if (visited.has(folderId)) return 0;
  visited.add(folderId);
  let total = (maps.sourcesByFolder.get(folderId) ?? []).length;
  for (const child of maps.childrenByParent.get(folderId) ?? []) {
    total += countRecursiveSourcesInFolder(child.id, maps, visited);
  }
  return total;
}
