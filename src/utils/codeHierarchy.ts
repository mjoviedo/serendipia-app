import type { Code } from '../types/qda';

export const MAX_CODE_NESTING_LEVEL = 5;

export interface FlatCodeNode {
  code: Code;
  level: number; // 1..5 (1 = root)
  depthIndex: number; // 0..4 (for visual indentation)
  hasChildren: boolean;
  childrenCount: number;
  descendantCount: number;
  parentName?: string;
  pathLabel: string;
}

export interface CodeHierarchyMaps {
  codeById: Map<string, Code>;
  childrenByParent: Map<string, Code[]>;
  rootCodes: Code[];
}

export function buildCodeMaps(codes: Code[]): CodeHierarchyMaps {
  const codeById = new Map<string, Code>();
  for (const c of codes) {
    codeById.set(c.id, c);
  }

  const childrenByParent = new Map<string, Code[]>();
  const rootCodes: Code[] = [];

  for (const c of codes) {
    const validParentId =
      c.parentId && c.parentId !== c.id && codeById.has(c.parentId)
        ? c.parentId
        : undefined;

    if (validParentId) {
      const list = childrenByParent.get(validParentId) ?? [];
      list.push(c);
      childrenByParent.set(validParentId, list);
    } else {
      rootCodes.push(c);
    }
  }

  const sortByName = (a: Code, b: Code) =>
    a.name.localeCompare(b.name, 'es', { sensitivity: 'base' });

  rootCodes.sort(sortByName);
  for (const list of childrenByParent.values()) {
    list.sort(sortByName);
  }

  return { codeById, childrenByParent, rootCodes };
}

export function getCodeLevel(
  codeId: string,
  codeById: Map<string, Code>
): number {
  let level = 1;
  let current = codeById.get(codeId);
  const visited = new Set<string>([codeId]);

  while (current?.parentId && codeById.has(current.parentId)) {
    if (visited.has(current.parentId)) break;
    visited.add(current.parentId);
    level += 1;
    current = codeById.get(current.parentId);
    if (level >= MAX_CODE_NESTING_LEVEL + 5) break;
  }

  return level;
}

export function getSubtreeDepth(
  codeId: string,
  childrenByParent: Map<string, Code[]>,
  visited = new Set<string>()
): number {
  if (visited.has(codeId)) return 0;
  visited.add(codeId);
  const children = childrenByParent.get(codeId) ?? [];
  if (children.length === 0) return 1;

  let maxChild = 0;
  for (const child of children) {
    const d = getSubtreeDepth(child.id, childrenByParent, visited);
    if (d > maxChild) maxChild = d;
  }
  return 1 + maxChild;
}

export function getDescendantIds(
  codeId: string,
  childrenByParent: Map<string, Code[]>
): Set<string> {
  const result = new Set<string>();
  const stack = [...(childrenByParent.get(codeId) ?? [])];

  while (stack.length > 0) {
    const current = stack.pop()!;
    if (result.has(current.id)) continue;
    result.add(current.id);
    const children = childrenByParent.get(current.id);
    if (children) {
      stack.push(...children);
    }
  }

  return result;
}

export function canCreateChildCode(
  parentId: string | undefined | null,
  codes: Code[]
): { allowed: boolean; nextLevel: number; reason?: string } {
  if (!parentId) {
    return { allowed: true, nextLevel: 1 };
  }
  const { codeById } = buildCodeMaps(codes);
  if (!codeById.has(parentId)) {
    return {
      allowed: false,
      nextLevel: 1,
      reason: 'El código padre seleccionado ya no existe.',
    };
  }
  const parentLevel = getCodeLevel(parentId, codeById);
  if (parentLevel >= MAX_CODE_NESTING_LEVEL) {
    return {
      allowed: false,
      nextLevel: parentLevel,
      reason: `Se alcanzó el máximo de ${MAX_CODE_NESTING_LEVEL} niveles de anidamiento.`,
    };
  }
  return { allowed: true, nextLevel: parentLevel + 1 };
}

export function canAssignCodeParent(
  codeId: string,
  targetParentId: string | undefined | null,
  codes: Code[]
): { allowed: boolean; reason?: string } {
  if (!targetParentId) {
    return { allowed: true };
  }
  if (targetParentId === codeId) {
    return {
      allowed: false,
      reason: 'Un código no puede ser padre de sí mismo.',
    };
  }

  const { codeById, childrenByParent } = buildCodeMaps(codes);
  if (!codeById.has(codeId)) {
    return { allowed: false, reason: 'El código no existe.' };
  }
  if (!codeById.has(targetParentId)) {
    return {
      allowed: false,
      reason: 'El código padre seleccionado no existe.',
    };
  }

  const descendants = getDescendantIds(codeId, childrenByParent);
  if (descendants.has(targetParentId)) {
    return {
      allowed: false,
      reason: 'No podés mover un código dentro de uno de sus propios subcódigos.',
    };
  }

  const parentLevel = getCodeLevel(targetParentId, codeById);
  const subtreeDepth = getSubtreeDepth(codeId, childrenByParent);
  if (parentLevel + subtreeDepth > MAX_CODE_NESTING_LEVEL) {
    return {
      allowed: false,
      reason: `No se puede mover ahí porque superaría el máximo de ${MAX_CODE_NESTING_LEVEL} niveles de anidamiento.`,
    };
  }

  return { allowed: true };
}

export function flattenCodeTree(
  codes: Code[],
  options?: {
    collapsedIds?: Set<string>;
    visibleIds?: Set<string>;
  }
): FlatCodeNode[] {
  const { codeById, childrenByParent, rootCodes } = buildCodeMaps(codes);
  const result: FlatCodeNode[] = [];
  const visited = new Set<string>();

  const countDescendants = (id: string, seen = new Set<string>()): number => {
    if (seen.has(id)) return 0;
    seen.add(id);
    const kids = childrenByParent.get(id) ?? [];
    let count = kids.length;
    for (const k of kids) {
      count += countDescendants(k.id, seen);
    }
    return count;
  };

  const walk = (node: Code, depthIndex: number, pathParts: string[]) => {
    if (visited.has(node.id)) return;
    visited.add(node.id);

    if (options?.visibleIds && !options.visibleIds.has(node.id)) {
      return;
    }

    const nextPath = [...pathParts, node.name];
    const rawChildren = childrenByParent.get(node.id) ?? [];
    const visibleChildren = options?.visibleIds
      ? rawChildren.filter((c) => options.visibleIds!.has(c.id))
      : rawChildren;

    const parentName = node.parentId
      ? codeById.get(node.parentId)?.name
      : undefined;

    result.push({
      code: node,
      level: depthIndex + 1,
      depthIndex,
      hasChildren: visibleChildren.length > 0,
      childrenCount: visibleChildren.length,
      descendantCount: countDescendants(node.id),
      parentName,
      pathLabel: nextPath.join(' › '),
    });

    if (options?.collapsedIds?.has(node.id)) {
      return;
    }

    for (const child of visibleChildren) {
      walk(child, depthIndex + 1, nextPath);
    }
  };

  for (const root of rootCodes) {
    walk(root, 0, []);
  }

  // Safety fallback for any orphaned cycle nodes in imported data
  for (const c of codes) {
    if (!visited.has(c.id) && (!options?.visibleIds || options.visibleIds.has(c.id))) {
      walk(c, 0, []);
    }
  }

  return result;
}

export function getAncestorIds(
  codeId: string,
  codeById: Map<string, Code>
): string[] {
  const ancestors: string[] = [];
  let current = codeById.get(codeId);
  const visited = new Set<string>([codeId]);

  while (current?.parentId && codeById.has(current.parentId)) {
    if (visited.has(current.parentId)) break;
    visited.add(current.parentId);
    ancestors.push(current.parentId);
    current = codeById.get(current.parentId);
  }

  return ancestors;
}

export function formatIndentedCodeLabel(node: FlatCodeNode): string {
  if (node.depthIndex === 0) return node.code.name;
  return `${'— '.repeat(node.depthIndex)}${node.code.name}`;
}
