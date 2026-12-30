import '@xyflow/react/dist/style.css';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Background,
  BackgroundVariant,
  BaseEdge,
  ConnectionMode,
  Controls,
  EdgeLabelRenderer,
  Handle,
  MarkerType,
  MiniMap,
  Panel,
  Position,
  ReactFlow,
  ReactFlowProvider,
  getBezierPath,
  useEdgesState,
  useNodesState,
  useReactFlow,
  type Connection,
  type Edge,
  type EdgeProps,
  type Node,
  type NodeProps,
} from '@xyflow/react';
import {
  ArrowRight,
  Compass,
  ExternalLink,
  FileText,
  GitFork,
  Layers,
  LayoutGrid,
  Maximize2,
  Network,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Search,
  StickyNote,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import {
  clearProjectGraph,
  createGraphEdge,
  createGraphNode,
  createOrUpdateMemo,
  deleteGraphEdge,
  deleteGraphNode,
  updateGraphEdgeConnection,
  updateGraphEdgeLabel,
  updateGraphNodePosition,
  updateGraphNodePositionsBatch,
} from '../db/database';
import {
  getHighlightColorOption,
  isImageLocation,
  isMediaLocation,
  isPdfLocation,
  isTextLocation,
  type Code,
  type GraphEdge,
  type GraphNode,
  type Memo,
  type Quotation,
  type QuotationCode,
  type Source,
} from '../types/qda';
import { flattenCodeTree } from '../utils/codeHierarchy';
import { formatTimestamp } from '../utils/formatters';
import { ConceptMapExplorer } from './ConceptMapExplorer';
import { ConfirmDialog } from './ConfirmDialog';
import { useTheme } from './ThemeProvider';
import { useToast } from './ToastProvider';

type RefType = 'code' | 'quotation' | 'memo';
type LibraryFilter = 'all' | RefType;

const RELATION_PRESETS = [
  'causa',
  'contradice',
  'parte de',
  'evidencia de',
  'influye en',
  'condiciona',
  'asociado a',
];

const DND_MIME = 'application/serendipia-graph-item';

interface DragPayload {
  referenceType: RefType;
  referenceId: string;
  label: string;
  color: string;
}

interface ConceptNodeData extends Record<string, unknown> {
  graphNodeId: string;
  referenceType: RefType;
  referenceId: string;
  label: string;
  sublabel: string;
  color: string;
  missingReference?: boolean;
  onRemoveNode: (nodeId: string) => void;
}

type ConceptFlowNode = Node<ConceptNodeData, 'concept'>;

interface RelationEdgeData extends Record<string, unknown> {
  graphEdgeId: string;
  relationLabel: string;
  onSelectEdge: (edgeId: string) => void;
}

type RelationFlowEdge = Edge<RelationEdgeData, 'relation'>;

function formatLocationShort(q: Quotation): string {
  if (isMediaLocation(q.location)) {
    return `[${formatTimestamp(q.location.startTime)} - ${formatTimestamp(q.location.endTime)}]`;
  }
  if (isPdfLocation(q.location)) {
    return `Pág. ${q.location.page}`;
  }
  if (isImageLocation(q.location)) {
    return `Zona (${Math.round(q.location.x * 100)}%, ${Math.round(q.location.y * 100)}%)`;
  }
  if (isTextLocation(q.location)) {
    return `car. ${q.location.startOffset}–${q.location.endOffset}`;
  }
  return '';
}

function truncateText(text: string, maxLen: number): string {
  const clean = text.trim().replace(/\s+/g, ' ');
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1)}…`;
}

function inferBestHandles(
  sourceNode: GraphNode | undefined,
  targetNode: GraphNode | undefined
): { sourceHandle: string; targetHandle: string } {
  if (!sourceNode || !targetNode) {
    return { sourceHandle: 'right', targetHandle: 'left' };
  }
  const dx = targetNode.x - sourceNode.x;
  const dy = targetNode.y - sourceNode.y;
  if (Math.abs(dx) >= Math.abs(dy)) {
    return dx >= 0
      ? { sourceHandle: 'right', targetHandle: 'left' }
      : { sourceHandle: 'left', targetHandle: 'right' };
  }
  return dy >= 0
    ? { sourceHandle: 'bottom', targetHandle: 'top' }
    : { sourceHandle: 'top', targetHandle: 'bottom' };
}

const ConceptNodeCard = React.memo(function ConceptNodeCard({
  data,
  selected,
}: NodeProps<ConceptFlowNode>) {
  const typeLabel =
    data.referenceType === 'code'
      ? 'Código'
      : data.referenceType === 'quotation'
        ? 'Cita'
        : 'Memo';

  const handleClass = `!w-3 !h-3 !z-10 !bg-white dark:!bg-slate-900 !border-2 !border-blue-500 dark:!border-blue-400 hover:!ring-4 hover:!ring-blue-500/20 transition-[opacity,box-shadow] duration-150 ${
    selected
      ? '!opacity-100 !pointer-events-auto'
      : '!opacity-0 !pointer-events-none [.concept-connecting_&]:!opacity-100 [.concept-connecting_&]:!pointer-events-auto'
  }`;

  return (
    <div
      className={`group relative w-[232px] rounded-xl border bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 transition-shadow ${
        selected
          ? 'border-blue-500 dark:border-blue-400 ring-2 ring-blue-500/20 shadow-md'
          : 'border-slate-200 dark:border-slate-700 shadow-xs hover:border-slate-300 dark:hover:border-slate-600'
      }`}
    >
      <Handle type="source" position={Position.Top} id="top" className={handleClass} />
      <Handle type="source" position={Position.Right} id="right" className={handleClass} />
      <Handle type="source" position={Position.Bottom} id="bottom" className={handleClass} />
      <Handle type="source" position={Position.Left} id="left" className={handleClass} />

      <div className="p-3 space-y-1.5">
        <div className="flex items-center justify-between gap-2 min-w-0">
          <div className="flex items-center gap-1.5 min-w-0 text-[11px] text-slate-500 dark:text-slate-400">
            <span
              className="w-2.5 h-2.5 rounded-[3px] shrink-0 border border-black/10 dark:border-white/20"
              style={{ backgroundColor: data.color }}
            />
            <span className="font-medium text-slate-600 dark:text-slate-300 shrink-0">
              {typeLabel}
            </span>
            {data.sublabel && (
              <>
                <span aria-hidden="true">·</span>
                <span className="truncate tabular-nums">{data.sublabel}</span>
              </>
            )}
          </div>

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              data.onRemoveNode(data.graphNodeId);
            }}
            title="Quitar del mapa"
            aria-label="Quitar nodo del mapa"
            className="nodrag nopan p-1 -mr-1 -mt-1 text-slate-400 hover:text-red-600 dark:hover:text-red-400 rounded opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity shrink-0"
          >
            <X className="w-3 h-3" />
          </button>
        </div>

        <p
          className={`text-xs leading-snug break-words line-clamp-3 ${
            data.referenceType === 'quotation'
              ? 'italic text-slate-700 dark:text-slate-200'
              : 'font-semibold text-slate-900 dark:text-slate-100'
          }`}
        >
          {data.referenceType === 'quotation' ? `«${data.label}»` : data.label}
        </p>

        {data.missingReference && (
          <p className="text-[10px] text-amber-600 dark:text-amber-400">
            Elemento original no disponible
          </p>
        )}
      </div>
    </div>
  );
});

function RelationEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  markerEnd,
  selected,
  data,
}: EdgeProps<RelationFlowEdge>) {
  const [edgePath, labelX, labelY] = getBezierPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
  });

  const label = data?.relationLabel || 'asociado a';

  return (
    <>
      <BaseEdge
        id={id}
        path={edgePath}
        markerEnd={markerEnd}
        style={{
          stroke: selected ? '#2563EB' : '#94A3B8',
          strokeWidth: selected ? 2.2 : 1.6,
        }}
      />
      <EdgeLabelRenderer>
        <div
          style={{
            position: 'absolute',
            transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
            pointerEvents: 'all',
          }}
          className="nodrag nopan"
        >
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              data?.onSelectEdge(id);
            }}
            className={`px-2 py-0.5 text-[11px] font-medium rounded-md border shadow-2xs transition-colors whitespace-nowrap ${
              selected
                ? 'bg-blue-600 text-white border-blue-600'
                : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:border-blue-400 dark:hover:border-blue-500'
            }`}
          >
            {label}
          </button>
        </div>
      </EdgeLabelRenderer>
    </>
  );
}

const NODE_TYPES = { concept: ConceptNodeCard };
const EDGE_TYPES = { relation: RelationEdge };

interface ConceptMapViewProps {
  projectId: string;
  projectName: string;
  sources: Source[];
  codes: Code[];
  quotations: Quotation[];
  quotationCodes: QuotationCode[];
  memos: Memo[];
  graphNodes: GraphNode[];
  graphEdges: GraphEdge[];
  onNavigateToQuotation: (sourceId: string, quotationId: string) => void;
  onNavigateToSource: (sourceId: string) => void;
}

function ConceptMapCanvas({
  projectId,
  projectName,
  sources,
  codes,
  quotations,
  quotationCodes,
  memos,
  graphNodes,
  graphEdges,
  onNavigateToQuotation,
  onNavigateToSource,
}: ConceptMapViewProps) {
  const { showToast } = useToast();
  const { theme } = useTheme();
  const { screenToFlowPosition, fitView, setCenter } = useReactFlow<
    ConceptFlowNode,
    RelationFlowEdge
  >();

  const wrapperRef = useRef<HTMLDivElement>(null);
  const draggingNodeIdRef = useRef<string | null>(null);

  const [libraryOpen, setLibraryOpen] = useState(true);
  const [librarySearch, setLibrarySearch] = useState('');
  const [libraryFilter, setLibraryFilter] = useState<LibraryFilter>('all');

  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [isConnecting, setIsConnecting] = useState(false);
  const [edgeLabelDraft, setEdgeLabelDraft] = useState('');
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const [exploreOpen, setExploreOpen] = useState(false);

  useEffect(() => {
    if (!isConnecting) return;
    const resetConnecting = () => setIsConnecting(false);
    window.addEventListener('blur', resetConnecting);
    return () => window.removeEventListener('blur', resetConnecting);
  }, [isConnecting]);

  const [showNewMemoForm, setShowNewMemoForm] = useState(false);
  const [newMemoTarget, setNewMemoTarget] = useState('project');
  const [newMemoTitle, setNewMemoTitle] = useState('');
  const [newMemoContent, setNewMemoContent] = useState('');
  const [addNewMemoToMap, setAddNewMemoToMap] = useState(true);
  const [savingNewMemo, setSavingNewMemo] = useState(false);

  const [flowNodes, setFlowNodes, onNodesChange] =
    useNodesState<ConceptFlowNode>([]);
  const [flowEdges, setFlowEdges, onEdgesChange] =
    useEdgesState<RelationFlowEdge>([]);

  // Lookup maps
  const codeById = useMemo(() => {
    const map = new Map<string, Code>();
    codes.forEach((c) => map.set(c.id, c));
    return map;
  }, [codes]);

  const quotationById = useMemo(() => {
    const map = new Map<string, Quotation>();
    quotations.forEach((q) => map.set(q.id, q));
    return map;
  }, [quotations]);

  const memoById = useMemo(() => {
    const map = new Map<string, Memo>();
    memos.forEach((m) => map.set(m.id, m));
    return map;
  }, [memos]);

  const sourceById = useMemo(() => {
    const map = new Map<string, Source>();
    sources.forEach((s) => map.set(s.id, s));
    return map;
  }, [sources]);

  const quotationCountByCode = useMemo(() => {
    const map = new Map<string, number>();
    for (const link of quotationCodes) {
      map.set(link.codeId, (map.get(link.codeId) ?? 0) + 1);
    }
    return map;
  }, [quotationCodes]);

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

  const placedNodeByRefKey = useMemo(() => {
    const map = new Map<string, GraphNode>();
    for (const n of graphNodes) {
      map.set(`${n.referenceType}:${n.referenceId}`, n);
    }
    return map;
  }, [graphNodes]);

  const handleRemoveNode = useCallback(
    async (nodeId: string) => {
      try {
        await deleteGraphNode(nodeId);
        setSelectedNodeId((prev) => (prev === nodeId ? null : prev));
      } catch {
        showToast('No se pudo quitar el nodo del mapa', { variant: 'error' });
      }
    },
    [showToast]
  );

  const handleSelectEdge = useCallback((edgeId: string) => {
    setSelectedEdgeId(edgeId);
    setSelectedNodeId(null);
  }, []);

  // Resolve live visual metadata for each stored GraphNode
  const resolvedGraphNodes = useMemo(() => {
    return graphNodes.map((gn): ConceptFlowNode => {
      let label = gn.label;
      let sublabel = '';
      let color = gn.color;
      let missingReference = false;

      if (gn.referenceType === 'code') {
        const code = codeById.get(gn.referenceId);
        if (code) {
          label = code.name;
          color = code.color;
          const count = quotationCountByCode.get(code.id) ?? 0;
          sublabel = `${count} ${count === 1 ? 'cita' : 'citas'}`;
        } else {
          missingReference = true;
        }
      } else if (gn.referenceType === 'quotation') {
        const q = quotationById.get(gn.referenceId);
        if (q) {
          label = truncateText(q.selectedText, 110);
          color = getHighlightColorOption(q.color).underlineHex;
          const srcTitle = sourceById.get(q.sourceId)?.title ?? '';
          const loc = formatLocationShort(q);
          sublabel = [loc, srcTitle].filter(Boolean).join(' · ');
        } else {
          missingReference = true;
        }
      } else if (gn.referenceType === 'memo') {
        const memo = memoById.get(gn.referenceId);
        if (memo) {
          label = memo.title?.trim() || truncateText(memo.content, 95);
          color = '#475569';
          if (memo.targetType === 'project') {
            sublabel = projectName;
          } else if (memo.targetType === 'source') {
            sublabel = sourceById.get(memo.targetId)?.title ?? 'Fuente';
          } else if (memo.targetType === 'code') {
            sublabel = codeById.get(memo.targetId)?.name ?? 'Código';
          } else {
            sublabel = 'Sobre cita';
          }
        } else {
          missingReference = true;
        }
      }

      return {
        id: gn.id,
        type: 'concept',
        position: { x: gn.x, y: gn.y },
        selected: gn.id === selectedNodeId,
        data: {
          graphNodeId: gn.id,
          referenceType: gn.referenceType,
          referenceId: gn.referenceId,
          label,
          sublabel,
          color,
          missingReference,
          onRemoveNode: handleRemoveNode,
        },
      };
    });
  }, [
    graphNodes,
    codeById,
    quotationById,
    memoById,
    sourceById,
    quotationCountByCode,
    projectName,
    selectedNodeId,
    handleRemoveNode,
  ]);

  const resolvedGraphEdges = useMemo(() => {
    const nodeById = new Map(graphNodes.map((n) => [n.id, n]));
    return graphEdges
      .filter((ge) => nodeById.has(ge.sourceNodeId) && nodeById.has(ge.targetNodeId))
      .map((ge): RelationFlowEdge => {
        const fallback = inferBestHandles(
          nodeById.get(ge.sourceNodeId),
          nodeById.get(ge.targetNodeId)
        );
        return {
          id: ge.id,
          source: ge.sourceNodeId,
          target: ge.targetNodeId,
          sourceHandle: ge.sourceHandle || fallback.sourceHandle,
          targetHandle: ge.targetHandle || fallback.targetHandle,
          type: 'relation',
          selected: ge.id === selectedEdgeId,
          markerEnd: {
            type: MarkerType.ArrowClosed,
            width: 16,
            height: 16,
            color: ge.id === selectedEdgeId ? '#2563EB' : '#94A3B8',
          },
          data: {
            graphEdgeId: ge.id,
            relationLabel: ge.relationLabel,
            onSelectEdge: handleSelectEdge,
          },
        };
      });
  }, [graphNodes, graphEdges, selectedEdgeId, handleSelectEdge]);

  useEffect(() => {
    setFlowNodes((prev) => {
      const prevMap = new Map(prev.map((n) => [n.id, n]));
      return resolvedGraphNodes.map((next) => {
        if (draggingNodeIdRef.current === next.id) {
          const current = prevMap.get(next.id);
          if (current) {
            return { ...next, position: current.position };
          }
        }
        return next;
      });
    });
  }, [resolvedGraphNodes, setFlowNodes]);

  useEffect(() => {
    setFlowEdges(resolvedGraphEdges);
  }, [resolvedGraphEdges, setFlowEdges]);

  // Clear selection if node/edge was deleted
  useEffect(() => {
    if (selectedNodeId && !graphNodes.some((n) => n.id === selectedNodeId)) {
      setSelectedNodeId(null);
    }
  }, [graphNodes, selectedNodeId]);

  useEffect(() => {
    if (selectedEdgeId && !graphEdges.some((e) => e.id === selectedEdgeId)) {
      setSelectedEdgeId(null);
    }
  }, [graphEdges, selectedEdgeId]);

  const selectedGraphNode = useMemo(
    () => graphNodes.find((n) => n.id === selectedNodeId) ?? null,
    [graphNodes, selectedNodeId]
  );

  const selectedGraphEdge = useMemo(
    () => graphEdges.find((e) => e.id === selectedEdgeId) ?? null,
    [graphEdges, selectedEdgeId]
  );

  useEffect(() => {
    setEdgeLabelDraft(selectedGraphEdge?.relationLabel ?? '');
  }, [selectedGraphEdge?.id, selectedGraphEdge?.relationLabel]);

  const focusNodeOnCanvas = useCallback(
    (node: GraphNode) => {
      setSelectedNodeId(node.id);
      setSelectedEdgeId(null);
      setCenter(node.x + 116, node.y + 44, { zoom: 1, duration: 280 });
    },
    [setCenter]
  );

  const getNextAvailablePosition = useCallback(() => {
    const count = graphNodes.length;
    const cols = 4;
    const col = count % cols;
    const row = Math.floor(count / cols);
    return {
      x: 80 + col * 280,
      y: 80 + row * 160,
    };
  }, [graphNodes.length]);

  const handleAddItem = useCallback(
    async (payload: DragPayload, position?: { x: number; y: number }) => {
      const key = `${payload.referenceType}:${payload.referenceId}`;
      const existing = placedNodeByRefKey.get(key);
      if (existing && !position) {
        focusNodeOnCanvas(existing);
        return;
      }

      const pos = position ?? getNextAvailablePosition();
      try {
        const { node, created } = await createGraphNode({
          projectId,
          referenceType: payload.referenceType,
          referenceId: payload.referenceId,
          label: payload.label,
          color: payload.color,
          x: pos.x,
          y: pos.y,
          repositionIfExists: Boolean(position),
        });
        setSelectedNodeId(node.id);
        setSelectedEdgeId(null);
        if (!created && !position) {
          focusNodeOnCanvas(node);
        }
      } catch {
        showToast('No se pudo agregar el elemento al mapa', { variant: 'error' });
      }
    },
    [
      placedNodeByRefKey,
      focusNodeOnCanvas,
      getNextAvailablePosition,
      projectId,
      showToast,
    ]
  );

  const handleCreateLibraryMemo = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      const trimmedContent = newMemoContent.trim();
      if (!trimmedContent || savingNewMemo) return;

      let targetType: 'project' | 'source' | 'code' = 'project';
      let targetId = projectId;
      if (newMemoTarget.startsWith('source:')) {
        targetType = 'source';
        targetId = newMemoTarget.slice('source:'.length);
      } else if (newMemoTarget.startsWith('code:')) {
        targetType = 'code';
        targetId = newMemoTarget.slice('code:'.length);
      }

      setSavingNewMemo(true);
      try {
        const created = await createOrUpdateMemo({
          projectId,
          targetType,
          targetId,
          title: newMemoTitle.trim(),
          content: trimmedContent,
        });

        if (addNewMemoToMap) {
          const title = created.title?.trim() || truncateText(created.content, 60);
          await handleAddItem({
            referenceType: 'memo',
            referenceId: created.id,
            label: title,
            color: '#475569',
          });
        }

        setNewMemoTitle('');
        setNewMemoContent('');
        setNewMemoTarget('project');
        setShowNewMemoForm(false);
        showToast(
          addNewMemoToMap ? 'Memo creado y agregado al mapa' : 'Memo creado',
          { variant: 'success' }
        );
      } catch {
        showToast('No se pudo crear el memo', { variant: 'error' });
      } finally {
        setSavingNewMemo(false);
      }
    },
    [
      newMemoContent,
      savingNewMemo,
      newMemoTarget,
      projectId,
      newMemoTitle,
      addNewMemoToMap,
      handleAddItem,
      showToast,
    ]
  );

  const handleConnect = useCallback(
    async (connection: Connection) => {
      if (!connection.source || !connection.target) return;
      if (connection.source === connection.target) {
        showToast('No podés conectar un nodo consigo mismo', { variant: 'error' });
        return;
      }
      try {
        const edge = await createGraphEdge({
          projectId,
          sourceNodeId: connection.source,
          targetNodeId: connection.target,
          sourceHandle: connection.sourceHandle ?? undefined,
          targetHandle: connection.targetHandle ?? undefined,
          relationLabel: 'asociado a',
        });
        setSelectedEdgeId(edge.id);
        setSelectedNodeId(null);
      } catch (err) {
        showToast(
          err instanceof Error ? err.message : 'No se pudo crear la relación',
          { variant: 'error' }
        );
      }
    },
    [projectId, showToast]
  );

  const handleReconnect = useCallback(
    async (oldEdge: RelationFlowEdge, newConnection: Connection) => {
      if (!newConnection.source || !newConnection.target) return;
      if (newConnection.source === newConnection.target) {
        showToast('No podés conectar un nodo consigo mismo', { variant: 'error' });
        return;
      }
      try {
        await updateGraphEdgeConnection(oldEdge.id, {
          sourceNodeId: newConnection.source,
          targetNodeId: newConnection.target,
          sourceHandle: newConnection.sourceHandle ?? undefined,
          targetHandle: newConnection.targetHandle ?? undefined,
        });
        setSelectedEdgeId(oldEdge.id);
        setSelectedNodeId(null);
      } catch (err) {
        showToast(
          err instanceof Error ? err.message : 'No se pudo reubicar la relación',
          { variant: 'error' }
        );
      }
    },
    [showToast]
  );

  const handleDragOver = useCallback((event: React.DragEvent) => {
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
  }, []);

  const handleDrop = useCallback(
    (event: React.DragEvent) => {
      event.preventDefault();
      const raw = event.dataTransfer.getData(DND_MIME);
      if (!raw) return;
      try {
        const payload = JSON.parse(raw) as DragPayload;
        const pos = screenToFlowPosition({
          x: event.clientX,
          y: event.clientY,
        });
        void handleAddItem(payload, { x: pos.x - 116, y: pos.y - 36 });
      } catch {
        // ignore invalid drag data
      }
    },
    [screenToFlowPosition, handleAddItem]
  );

  const handleSaveEdgeLabel = async (customLabel?: string) => {
    if (!selectedGraphEdge) return;
    const nextLabel = (customLabel ?? edgeLabelDraft).trim() || 'asociado a';
    try {
      await updateGraphEdgeLabel(selectedGraphEdge.id, nextLabel);
      setEdgeLabelDraft(nextLabel);
      showToast('Etiqueta de relación actualizada', { variant: 'success' });
    } catch {
      showToast('No se pudo actualizar la relación', { variant: 'error' });
    }
  };

  const handleDeleteSelectedEdge = async () => {
    if (!selectedGraphEdge) return;
    try {
      await deleteGraphEdge(selectedGraphEdge.id);
      setSelectedEdgeId(null);
    } catch {
      showToast('No se pudo eliminar la relación', { variant: 'error' });
    }
  };

  // Import all codes + hierarchical "parte de" edges onto the canvas
  const handleImportAllCodes = async () => {
    if (codes.length === 0) {
      showToast('Todavía no hay códigos creados en este proyecto', {
        variant: 'info',
      });
      return;
    }

    try {
      const flat = flattenCodeTree(codes);
      const colOffsets = new Map<number, number>();
      const codeNodeIdByCodeId = new Map<string, string>();
      let addedCount = 0;

      for (const item of flat) {
        const levelIndex = item.level - 1;
        const row = colOffsets.get(levelIndex) ?? 0;
        colOffsets.set(levelIndex, row + 1);

        const existing = placedNodeByRefKey.get(`code:${item.code.id}`);
        if (existing) {
          codeNodeIdByCodeId.set(item.code.id, existing.id);
          continue;
        }

        const { node, created } = await createGraphNode({
          projectId,
          referenceType: 'code',
          referenceId: item.code.id,
          label: item.code.name,
          color: item.code.color,
          x: 80 + levelIndex * 290,
          y: 70 + row * 145,
        });
        codeNodeIdByCodeId.set(item.code.id, node.id);
        if (created) addedCount++;
      }

      let edgesCreated = 0;
      for (const c of codes) {
        if (!c.parentId) continue;
        const childNodeId = codeNodeIdByCodeId.get(c.id);
        const parentNodeId = codeNodeIdByCodeId.get(c.parentId);
        if (!childNodeId || !parentNodeId) continue;

        const alreadyExists = graphEdges.some(
          (e) =>
            (e.sourceNodeId === childNodeId && e.targetNodeId === parentNodeId) ||
            (e.sourceNodeId === parentNodeId && e.targetNodeId === childNodeId)
        );
        if (!alreadyExists) {
          await createGraphEdge({
            projectId,
            sourceNodeId: childNodeId,
            targetNodeId: parentNodeId,
            relationLabel: 'parte de',
          });
          edgesCreated++;
        }
      }

      window.setTimeout(() => {
        void fitView({ padding: 0.2, duration: 300 });
      }, 60);

      if (addedCount === 0 && edgesCreated === 0) {
        showToast('Todos los códigos del proyecto ya están en el mapa');
      } else {
        showToast(
          `Mapa actualizado: ${addedCount} ${addedCount === 1 ? 'código' : 'códigos'} y ${edgesCreated} ${edgesCreated === 1 ? 'relación' : 'relaciones'}`,
          { variant: 'success' }
        );
      }
    } catch {
      showToast('No se pudieron importar los códigos al mapa', {
        variant: 'error',
      });
    }
  };

  // Add quotations linked to a selected code node around it
  const handleAddCodeQuotationsToMap = async (code: Code, codeNode: GraphNode) => {
    const qIds = quotationIdsByCode.get(code.id) ?? [];
    if (qIds.length === 0) {
      showToast('Este código todavía no tiene citas asociadas');
      return;
    }

    try {
      let added = 0;
      let edgeCount = 0;
      for (let i = 0; i < qIds.length; i++) {
        const q = quotationById.get(qIds[i]);
        if (!q) continue;
        const { node: qNode, created } = await createGraphNode({
          projectId,
          referenceType: 'quotation',
          referenceId: q.id,
          label: truncateText(q.selectedText, 90),
          color: getHighlightColorOption(q.color).underlineHex,
          x: codeNode.x + 300,
          y: codeNode.y + i * 135 - Math.min(qIds.length - 1, 3) * 45,
        });
        if (created) added++;

        const hasEdge = graphEdges.some(
          (e) =>
            (e.sourceNodeId === qNode.id && e.targetNodeId === codeNode.id) ||
            (e.sourceNodeId === codeNode.id && e.targetNodeId === qNode.id)
        );
        if (!hasEdge) {
          await createGraphEdge({
            projectId,
            sourceNodeId: qNode.id,
            targetNodeId: codeNode.id,
            relationLabel: 'evidencia de',
          });
          edgeCount++;
        }
      }

      window.setTimeout(() => {
        void fitView({ padding: 0.2, duration: 280 });
      }, 60);

      showToast(
        added > 0 || edgeCount > 0
          ? `Se vincularon ${qIds.length} citas de "${code.name}"`
          : 'Todas las citas de este código ya están conectadas',
        { variant: 'success' }
      );
    } catch {
      showToast('No se pudieron agregar las citas al mapa', { variant: 'error' });
    }
  };

  // Auto-layout placed nodes cleanly
  const handleAutoLayout = async () => {
    if (graphNodes.length === 0) return;

    const codeNodes = graphNodes.filter((n) => n.referenceType === 'code');
    const quoteNodes = graphNodes.filter((n) => n.referenceType === 'quotation');
    const memoNodes = graphNodes.filter((n) => n.referenceType === 'memo');

    const positions: Array<{ id: string; x: number; y: number }> = [];

    // Column 0+: codes ordered by hierarchy
    const flatCodes = flattenCodeTree(codes);
    const codeOrder = new Map<string, number>();
    flatCodes.forEach((n, idx) => codeOrder.set(n.code.id, idx));

    const sortedCodes = [...codeNodes].sort(
      (a, b) =>
        (codeOrder.get(a.referenceId) ?? 9999) -
        (codeOrder.get(b.referenceId) ?? 9999)
    );
    sortedCodes.forEach((n, idx) => {
      const col = Math.floor(idx / 5);
      const row = idx % 5;
      positions.push({ id: n.id, x: 80 + col * 290, y: 80 + row * 145 });
    });

    const codeCols = Math.max(1, Math.ceil(sortedCodes.length / 5));
    const quoteBaseX = sortedCodes.length > 0 ? 80 + codeCols * 290 + 40 : 80;

    quoteNodes.forEach((n, idx) => {
      const col = Math.floor(idx / 5);
      const row = idx % 5;
      positions.push({
        id: n.id,
        x: quoteBaseX + col * 290,
        y: 80 + row * 150,
      });
    });

    const quoteCols = Math.max(0, Math.ceil(quoteNodes.length / 5));
    const memoBaseX = quoteBaseX + quoteCols * 290 + (quoteCols > 0 ? 40 : 0);

    memoNodes.forEach((n, idx) => {
      const col = Math.floor(idx / 5);
      const row = idx % 5;
      positions.push({
        id: n.id,
        x: memoBaseX + col * 290,
        y: 80 + row * 150,
      });
    });

    try {
      await updateGraphNodePositionsBatch(projectId, positions);
      window.setTimeout(() => {
        void fitView({ padding: 0.2, duration: 280 });
      }, 60);
    } catch {
      showToast('No se pudo reordenar el mapa', { variant: 'error' });
    }
  };

  // Filtered Library Items
  const flatCodes = useMemo(() => flattenCodeTree(codes), [codes]);
  const qSearch = librarySearch.trim().toLowerCase();

  const filteredCodeItems = useMemo(() => {
    if (libraryFilter !== 'all' && libraryFilter !== 'code') return [];
    if (!qSearch) return flatCodes;
    return flatCodes.filter(
      (n) =>
        n.code.name.toLowerCase().includes(qSearch) ||
        n.code.description.toLowerCase().includes(qSearch)
    );
  }, [flatCodes, libraryFilter, qSearch]);

  const filteredQuotationItems = useMemo(() => {
    if (libraryFilter !== 'all' && libraryFilter !== 'quotation') return [];
    if (!qSearch) return quotations;
    return quotations.filter((q) => {
      const src = sourceById.get(q.sourceId)?.title ?? '';
      return (
        q.selectedText.toLowerCase().includes(qSearch) ||
        src.toLowerCase().includes(qSearch)
      );
    });
  }, [quotations, sourceById, libraryFilter, qSearch]);

  const filteredMemoItems = useMemo(() => {
    if (libraryFilter !== 'all' && libraryFilter !== 'memo') return [];
    if (!qSearch) return memos;
    return memos.filter(
      (m) =>
        (m.title ?? '').toLowerCase().includes(qSearch) ||
        m.content.toLowerCase().includes(qSearch)
    );
  }, [memos, libraryFilter, qSearch]);

  const startDragItem = (e: React.DragEvent, payload: DragPayload) => {
    e.dataTransfer.setData(DND_MIME, JSON.stringify(payload));
    e.dataTransfer.effectAllowed = 'copy';
  };

  const totalLibraryMatches =
    filteredCodeItems.length +
    filteredQuotationItems.length +
    filteredMemoItems.length;

  const showMemosSection =
    libraryFilter === 'memo' ||
    (libraryFilter === 'all' && (filteredMemoItems.length > 0 || showNewMemoForm || totalLibraryMatches === 0));

  if (exploreOpen) {
    return (
      <ConceptMapExplorer
        projectName={projectName}
        sources={sources}
        codes={codes}
        quotations={quotations}
        quotationCodes={quotationCodes}
        onClose={() => setExploreOpen(false)}
        onNavigateToQuotation={(sourceId, quotationId) => {
          setExploreOpen(false);
          onNavigateToQuotation(sourceId, quotationId);
        }}
        onNavigateToSource={(sourceId) => {
          setExploreOpen(false);
          onNavigateToSource(sourceId);
        }}
      />
    );
  }

  return (
    <div className="flex-1 flex min-h-0 overflow-hidden bg-slate-50 dark:bg-slate-950">
      {/* Left Collapsible Library Sidebar */}
      {libraryOpen && (
        <aside className="absolute md:static inset-y-0 left-0 z-20 w-[280px] xl:w-[300px] shrink-0 h-full min-h-0 flex flex-col bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 shadow-lg md:shadow-none">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 space-y-2.5 shrink-0">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h2 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  Elementos del proyecto
                </h2>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Arrastrá al lienzo o hacé clic en agregar
                </p>
              </div>
              <button
                type="button"
                onClick={() => setLibraryOpen(false)}
                title="Ocultar biblioteca"
                aria-label="Ocultar biblioteca del mapa"
                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <PanelLeftClose className="w-4 h-4" />
              </button>
            </div>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={librarySearch}
                onChange={(e) => setLibrarySearch(e.target.value)}
                placeholder="Buscar códigos, citas o memos..."
                className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
              />
            </div>

            <div className="grid grid-cols-4 gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg text-[11px] font-medium">
              {(
                [
                  ['all', 'Todos'],
                  ['code', 'Códigos'],
                  ['quotation', 'Citas'],
                  ['memo', 'Memos'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setLibraryFilter(id)}
                  className={`py-1 px-1 rounded transition-colors truncate ${
                    libraryFilter === id
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-2xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex-1 overflow-y-auto qda-scroll p-3 space-y-4">
            {totalLibraryMatches === 0 && !showMemosSection ? (
              <div className="text-center py-8 px-3">
                <Layers className="w-7 h-7 text-slate-300 dark:text-slate-600 mx-auto" />
                <p className="text-xs font-medium text-slate-700 dark:text-slate-300 mt-2">
                  Sin elementos para mostrar
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                  Creá códigos, citas o memos en la sección Fuentes para mapearlos acá.
                </p>
              </div>
            ) : (
              <>
                {filteredCodeItems.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between px-1 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      <span className="inline-flex items-center gap-1.5">
                        <Tag className="w-3 h-3" />
                        Códigos
                      </span>
                      <span className="tabular-nums">{filteredCodeItems.length}</span>
                    </div>
                    <div className="space-y-1.5">
                      {filteredCodeItems.map((item) => {
                        const placed = placedNodeByRefKey.get(`code:${item.code.id}`);
                        const count = quotationCountByCode.get(item.code.id) ?? 0;
                        const payload: DragPayload = {
                          referenceType: 'code',
                          referenceId: item.code.id,
                          label: item.code.name,
                          color: item.code.color,
                        };
                        return (
                          <div
                            key={item.code.id}
                            draggable
                            onDragStart={(e) => startDragItem(e, payload)}
                            className="flex items-center justify-between gap-2 p-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950/50 hover:border-slate-300 dark:hover:border-slate-700 cursor-grab active:cursor-grabbing transition-colors"
                            style={{
                              marginLeft: `${Math.min(item.level - 1, 3) * 10}px`,
                            }}
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <span
                                className="w-2.5 h-2.5 rounded-[3px] shrink-0"
                                style={{ backgroundColor: item.code.color }}
                              />
                              <div className="min-w-0">
                                <p className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                                  {item.code.name}
                                </p>
                                <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                                  {count} {count === 1 ? 'cita' : 'citas'}
                                </p>
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => void handleAddItem(payload)}
                              className={`px-2 py-1 text-[11px] font-medium rounded shrink-0 transition-colors ${
                                placed
                                  ? 'text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700'
                                  : 'text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/60 hover:bg-blue-100 dark:hover:bg-blue-900/60'
                              }`}
                            >
                              {placed ? 'Ubicar' : '+ Agregar'}
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {filteredQuotationItems.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between px-1 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      <span className="inline-flex items-center gap-1.5">
                        <FileText className="w-3 h-3" />
                        Citas
                      </span>
                      <span className="tabular-nums">
                        {filteredQuotationItems.length}
                      </span>
                    </div>
                    <div className="space-y-1.5">
                      {filteredQuotationItems.map((q) => {
                        const placed = placedNodeByRefKey.get(`quotation:${q.id}`);
                        const colorOpt = getHighlightColorOption(q.color);
                        const srcTitle = sourceById.get(q.sourceId)?.title ?? '';
                        const loc = formatLocationShort(q);
                        const payload: DragPayload = {
                          referenceType: 'quotation',
                          referenceId: q.id,
                          label: truncateText(q.selectedText, 110),
                          color: colorOpt.underlineHex,
                        };
                        return (
                          <div
                            key={q.id}
                            draggable
                            onDragStart={(e) => startDragItem(e, payload)}
                            className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950/50 hover:border-slate-300 dark:hover:border-slate-700 cursor-grab active:cursor-grabbing space-y-1.5 transition-colors"
                          >
                            <div className="flex items-center justify-between gap-2 min-w-0">
                              <div className="flex items-center gap-1.5 min-w-0 text-[11px] text-slate-500 dark:text-slate-400">
                                <span
                                  className="w-2.5 h-2.5 rounded-[3px] shrink-0 border border-black/10 dark:border-white/20"
                                  style={{ backgroundColor: colorOpt.swatchHex }}
                                />
                                <span className="font-mono shrink-0">{loc}</span>
                                {srcTitle && (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span className="truncate">{srcTitle}</span>
                                  </>
                                )}
                              </div>
                              <button
                                type="button"
                                onClick={() => void handleAddItem(payload)}
                                className={`px-2 py-0.5 text-[11px] font-medium rounded shrink-0 transition-colors ${
                                  placed
                                    ? 'text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700'
                                    : 'text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/60 hover:bg-blue-100 dark:hover:bg-blue-900/60'
                                }`}
                              >
                                {placed ? 'Ubicar' : '+ Agregar'}
                              </button>
                            </div>
                            <p className="text-xs text-slate-700 dark:text-slate-300 line-clamp-2 break-words">
                              «{q.selectedText}»
                            </p>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {showMemosSection && (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2 px-1 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      <span className="inline-flex items-center gap-1.5 min-w-0">
                        <StickyNote className="w-3 h-3 shrink-0" />
                        <span>Memos</span>
                        <span className="tabular-nums text-slate-400 dark:text-slate-500">
                          {filteredMemoItems.length}
                        </span>
                      </span>
                      <button
                        type="button"
                        onClick={() => setShowNewMemoForm((v) => !v)}
                        className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/60 hover:bg-blue-100 dark:hover:bg-blue-900/60 rounded transition-colors shrink-0"
                      >
                        {showNewMemoForm ? (
                          <>
                            <X className="w-3 h-3" />
                            Cerrar
                          </>
                        ) : (
                          <>
                            <Plus className="w-3 h-3" />
                            Nuevo memo
                          </>
                        )}
                      </button>
                    </div>

                    {showNewMemoForm && (
                      <form
                        onSubmit={(e) => void handleCreateLibraryMemo(e)}
                        className="p-2.5 rounded-lg border border-blue-200 dark:border-blue-800/80 bg-blue-50/40 dark:bg-slate-800/70 space-y-2"
                      >
                        <input
                          type="text"
                          value={newMemoTitle}
                          onChange={(e) => setNewMemoTitle(e.target.value)}
                          placeholder="Título del memo (opcional)..."
                          className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                        />

                        <div>
                          <label className="block text-[10px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                            Asociar a
                          </label>
                          <select
                            value={newMemoTarget}
                            onChange={(e) => setNewMemoTarget(e.target.value)}
                            className="w-full px-2 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                          >
                            <option value="project">Proyecto ({projectName})</option>
                            {sources.length > 0 && (
                              <optgroup label="Fuentes">
                                {sources.map((s) => (
                                  <option key={s.id} value={`source:${s.id}`}>
                                    Fuente: {s.title}
                                  </option>
                                ))}
                              </optgroup>
                            )}
                            {flatCodes.length > 0 && (
                              <optgroup label="Códigos">
                                {flatCodes.map((n) => (
                                  <option key={n.code.id} value={`code:${n.code.id}`}>
                                    Código: {n.code.name}
                                  </option>
                                ))}
                              </optgroup>
                            )}
                          </select>
                        </div>

                        <textarea
                          rows={3}
                          value={newMemoContent}
                          onChange={(e) => setNewMemoContent(e.target.value)}
                          placeholder="Escribí tu nota analítica o hipótesis..."
                          required
                          className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 resize-y"
                        />

                        <label className="flex items-center gap-2 text-[11px] text-slate-600 dark:text-slate-300 cursor-pointer select-none">
                          <input
                            type="checkbox"
                            checked={addNewMemoToMap}
                            onChange={(e) => setAddNewMemoToMap(e.target.checked)}
                            className="rounded border-slate-300 dark:border-slate-600 text-blue-600 focus:ring-blue-500"
                          />
                          <span>Agregar automáticamente al lienzo</span>
                        </label>

                        <div className="flex items-center justify-end gap-1.5 pt-0.5">
                          <button
                            type="button"
                            onClick={() => setShowNewMemoForm(false)}
                            className="px-2.5 py-1 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-700 rounded-md transition-colors"
                          >
                            Cancelar
                          </button>
                          <button
                            type="submit"
                            disabled={!newMemoContent.trim() || savingNewMemo}
                            className="px-2.5 py-1 text-[11px] font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-md transition-colors"
                          >
                            {savingNewMemo ? 'Guardando...' : 'Guardar memo'}
                          </button>
                        </div>
                      </form>
                    )}

                    {filteredMemoItems.length === 0 ? (
                      !showNewMemoForm && (
                        <div className="text-center py-6 px-3 rounded-lg border border-dashed border-slate-200 dark:border-slate-800">
                          <StickyNote className="w-6 h-6 text-slate-300 dark:text-slate-600 mx-auto" />
                          <p className="text-xs font-medium text-slate-700 dark:text-slate-300 mt-1.5">
                            {qSearch
                              ? 'Sin memos que coincidan'
                              : 'Todavía no hay memos en el proyecto'}
                          </p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                            Creá un memo analítico acá y sumalo al mapa conceptual.
                          </p>
                          <button
                            type="button"
                            onClick={() => setShowNewMemoForm(true)}
                            className="mt-2.5 inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/60 hover:bg-blue-100 dark:hover:bg-blue-900/60 rounded-md transition-colors"
                          >
                            <Plus className="w-3 h-3" />
                            Nuevo memo
                          </button>
                        </div>
                      )
                    ) : (
                      <div className="space-y-1.5">
                        {filteredMemoItems.map((m) => {
                          const placed = placedNodeByRefKey.get(`memo:${m.id}`);
                          const title =
                            m.title?.trim() || truncateText(m.content, 60);
                          const payload: DragPayload = {
                            referenceType: 'memo',
                            referenceId: m.id,
                            label: title,
                            color: '#475569',
                          };
                          return (
                            <div
                              key={m.id}
                              draggable
                              onDragStart={(e) => startDragItem(e, payload)}
                              className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950/50 hover:border-slate-300 dark:hover:border-slate-700 cursor-grab active:cursor-grabbing space-y-1 transition-colors"
                            >
                              <div className="flex items-center justify-between gap-2 min-w-0">
                                <p className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                                  {title}
                                </p>
                                <button
                                  type="button"
                                  onClick={() => void handleAddItem(payload)}
                                  className={`px-2 py-0.5 text-[11px] font-medium rounded shrink-0 transition-colors ${
                                    placed
                                      ? 'text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700'
                                      : 'text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/60 hover:bg-blue-100 dark:hover:bg-blue-900/60'
                                  }`}
                                >
                                  {placed ? 'Ubicar' : '+ Agregar'}
                                </button>
                              </div>
                              <p className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-2 break-words">
                                {m.content}
                              </p>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        </aside>
      )}

      {/* Main Interactive React Flow Canvas */}
      <div
        ref={wrapperRef}
        className={`flex-1 relative min-w-0 h-full ${isConnecting ? 'concept-connecting' : ''}`}
        onDragOver={handleDragOver}
        onDrop={handleDrop}
      >
        <ReactFlow<ConceptFlowNode, RelationFlowEdge>
          nodes={flowNodes}
          edges={flowEdges}
          nodeTypes={NODE_TYPES}
          edgeTypes={EDGE_TYPES}
          style={{ colorScheme: theme }}
          connectionMode={ConnectionMode.Loose}
          connectionRadius={28}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onConnect={handleConnect}
          onConnectStart={() => setIsConnecting(true)}
          onConnectEnd={() => setIsConnecting(false)}
          onReconnect={handleReconnect}
          onReconnectStart={() => setIsConnecting(true)}
          onReconnectEnd={() => setIsConnecting(false)}
          onNodeDragStart={(_, node) => {
            draggingNodeIdRef.current = node.id;
            setSelectedNodeId(node.id);
            setSelectedEdgeId(null);
          }}
          onNodeDragStop={(_, node) => {
            draggingNodeIdRef.current = null;
            void updateGraphNodePosition(node.id, node.position.x, node.position.y);
          }}
          onNodeClick={(_, node) => {
            setSelectedNodeId(node.id);
            setSelectedEdgeId(null);
          }}
          onEdgeClick={(_, edge) => {
            setSelectedEdgeId(edge.id);
            setSelectedNodeId(null);
          }}
          onPaneClick={() => {
            setSelectedNodeId(null);
            setSelectedEdgeId(null);
          }}
          onNodesDelete={(deleted) => {
            for (const n of deleted) {
              void deleteGraphNode(n.id);
            }
          }}
          onEdgesDelete={(deleted) => {
            for (const e of deleted) {
              void deleteGraphEdge(e.id);
            }
          }}
          fitView
          fitViewOptions={{ padding: 0.25 }}
          minZoom={0.25}
          maxZoom={2}
          proOptions={{ hideAttribution: true }}
        >
          <Background
            variant={BackgroundVariant.Dots}
            gap={20}
            size={1.2}
            color={theme === 'dark' ? '#334155' : '#CBD5E1'}
          />
          <Controls
            showInteractive={false}
            className="!bg-white dark:!bg-slate-900 !border !border-slate-200 dark:!border-slate-800 !rounded-lg !shadow-xs"
          />
          <MiniMap
            pannable
            zoomable
            nodeColor={(n) =>
              typeof n.data?.color === 'string' ? n.data.color : '#64748B'
            }
            maskColor={
              theme === 'dark'
                ? 'rgba(2, 6, 23, 0.72)'
                : 'rgba(241, 245, 249, 0.72)'
            }
            className="!bg-white dark:!bg-slate-900 !border !border-slate-200 dark:!border-slate-800 !rounded-lg !shadow-xs"
          />

          {/* Top Left Canvas Toolbar */}
          <Panel position="top-left" className="!m-3">
            <div className="flex flex-wrap items-center gap-1.5 bg-white/95 dark:bg-slate-900/95 backdrop-blur-xs border border-slate-200 dark:border-slate-800 rounded-xl p-1.5 shadow-xs">
              {!libraryOpen && (
                <button
                  type="button"
                  onClick={() => setLibraryOpen(true)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap"
                >
                  <PanelLeftOpen className="w-3.5 h-3.5" />
                  Biblioteca
                </button>
              )}

              <button
                type="button"
                onClick={() => void handleImportAllCodes()}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap"
              >
                <GitFork className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                Importar códigos
              </button>

              <button
                type="button"
                onClick={() => setExploreOpen(true)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-blue-700 dark:text-blue-300 bg-blue-50/90 dark:bg-blue-950/60 hover:bg-blue-100 dark:hover:bg-blue-900/60 rounded-lg transition-colors whitespace-nowrap"
              >
                <Compass className="w-3.5 h-3.5" />
                Explorar
              </button>

              {graphNodes.length > 0 && (
                <>
                  <button
                    type="button"
                    onClick={() => void handleAutoLayout()}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap"
                  >
                    <LayoutGrid className="w-3.5 h-3.5" />
                    Auto-ordenar
                  </button>

                  <button
                    type="button"
                    onClick={() => void fitView({ padding: 0.2, duration: 250 })}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap"
                  >
                    <Maximize2 className="w-3.5 h-3.5" />
                    Encuadrar
                  </button>

                  <button
                    type="button"
                    onClick={() => setConfirmClearOpen(true)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 rounded-lg transition-colors whitespace-nowrap"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Vaciar mapa
                  </button>
                </>
              )}

              <span className="hidden sm:inline-block px-2 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums border-l border-slate-200 dark:border-slate-800">
                {graphNodes.length} {graphNodes.length === 1 ? 'nodo' : 'nodos'} ·{' '}
                {graphEdges.length}{' '}
                {graphEdges.length === 1 ? 'relación' : 'relaciones'}
              </span>
            </div>
          </Panel>

          {/* Top Right Contextual Inspector (Selected Node or Edge) */}
          {(selectedGraphNode || selectedGraphEdge) && (
            <Panel position="top-right" className="!m-3 w-[290px] sm:w-[320px] max-w-[calc(100vw-24px)]">
              <div className="bg-white/95 dark:bg-slate-900/95 backdrop-blur-xs border border-slate-200 dark:border-slate-800 rounded-xl p-4 shadow-sm space-y-3">
                {selectedGraphEdge ? (
                  <>
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-slate-100">
                        <ArrowRight className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                        Relación seleccionada
                      </span>
                      <button
                        type="button"
                        onClick={() => setSelectedEdgeId(null)}
                        aria-label="Cerrar inspector de relación"
                        className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        void handleSaveEdgeLabel();
                      }}
                      className="space-y-2.5"
                    >
                      <div>
                        <label
                          htmlFor="edge-relation-label"
                          className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1"
                        >
                          Etiqueta de la relación
                        </label>
                        <div className="flex gap-1.5">
                          <input
                            id="edge-relation-label"
                            type="text"
                            value={edgeLabelDraft}
                            onChange={(e) => setEdgeLabelDraft(e.target.value)}
                            placeholder="Ej: causa, contradice, parte de..."
                            className="flex-1 min-w-0 px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                          />
                          <button
                            type="submit"
                            className="px-3 py-1.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg shrink-0"
                          >
                            Guardar
                          </button>
                        </div>
                      </div>

                      <div className="flex flex-wrap gap-1">
                        {RELATION_PRESETS.map((preset) => (
                          <button
                            key={preset}
                            type="button"
                            onClick={() => void handleSaveEdgeLabel(preset)}
                            className={`px-2 py-1 text-[11px] font-medium rounded border transition-colors ${
                              selectedGraphEdge.relationLabel === preset
                                ? 'bg-slate-900 dark:bg-blue-600 text-white border-slate-900 dark:border-blue-600'
                                : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700'
                            }`}
                          >
                            {preset}
                          </button>
                        ))}
                      </div>
                    </form>

                    <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex justify-end">
                      <button
                        type="button"
                        onClick={() => void handleDeleteSelectedEdge()}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 rounded-md"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Eliminar relación
                      </button>
                    </div>
                  </>
                ) : selectedGraphNode ? (
                  <SelectedNodeInspector
                    graphNode={selectedGraphNode}
                    code={
                      selectedGraphNode.referenceType === 'code'
                        ? codeById.get(selectedGraphNode.referenceId) ?? null
                        : null
                    }
                    quotation={
                      selectedGraphNode.referenceType === 'quotation'
                        ? quotationById.get(selectedGraphNode.referenceId) ?? null
                        : null
                    }
                    memo={
                      selectedGraphNode.referenceType === 'memo'
                        ? memoById.get(selectedGraphNode.referenceId) ?? null
                        : null
                    }
                    sourceById={sourceById}
                    codeById={codeById}
                    codeIdsByQuotation={codeIdsByQuotation}
                    quotationCountByCode={quotationCountByCode}
                    onClose={() => setSelectedNodeId(null)}
                    onRemoveNode={() => void handleRemoveNode(selectedGraphNode.id)}
                    onAddCodeQuotations={(c) =>
                      void handleAddCodeQuotationsToMap(c, selectedGraphNode)
                    }
                    onNavigateToQuotation={onNavigateToQuotation}
                    onNavigateToSource={onNavigateToSource}
                  />
                ) : null}
              </div>
            </Panel>
          )}
        </ReactFlow>

        {/* Empty State Overlay */}
        {graphNodes.length === 0 && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-6">
            <div className="pointer-events-auto max-w-md w-full bg-white/95 dark:bg-slate-900/95 backdrop-blur-xs border border-slate-200 dark:border-slate-800 rounded-xl p-6 text-center shadow-sm space-y-3">
              <div className="w-10 h-10 rounded-xl bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-800 text-blue-600 dark:text-blue-400 flex items-center justify-center mx-auto">
                <Network className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Tu mapa conceptual está vacío
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  Arrastrá códigos, citas o memos desde el panel izquierdo al lienzo y conectá sus bordes para trazar relaciones teóricas.
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                {codes.length > 0 && (
                  <button
                    type="button"
                    onClick={() => void handleImportAllCodes()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Cargar códigos del proyecto
                  </button>
                )}
                {!libraryOpen && (
                  <button
                    type="button"
                    onClick={() => setLibraryOpen(true)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg transition-colors"
                  >
                    Abrir biblioteca
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      <ConfirmDialog
        open={confirmClearOpen}
        title="Vaciar mapa conceptual"
        description="Se quitarán todos los nodos y flechas de relación de este mapa. Tus códigos, citas y memos del proyecto permanecerán intactos."
        confirmLabel="Vaciar mapa"
        danger
        onCancel={() => setConfirmClearOpen(false)}
        onConfirm={async () => {
          setConfirmClearOpen(false);
          await clearProjectGraph(projectId);
          setSelectedNodeId(null);
          setSelectedEdgeId(null);
          showToast('Mapa conceptual vaciado');
        }}
      />
    </div>
  );
}

function SelectedNodeInspector({
  graphNode,
  code,
  quotation,
  memo,
  sourceById,
  codeById,
  codeIdsByQuotation,
  quotationCountByCode,
  onClose,
  onRemoveNode,
  onAddCodeQuotations,
  onNavigateToQuotation,
  onNavigateToSource,
}: {
  graphNode: GraphNode;
  code: Code | null;
  quotation: Quotation | null;
  memo: Memo | null;
  sourceById: Map<string, Source>;
  codeById: Map<string, Code>;
  codeIdsByQuotation: Map<string, string[]>;
  quotationCountByCode: Map<string, number>;
  onClose: () => void;
  onRemoveNode: () => void;
  onAddCodeQuotations: (code: Code) => void;
  onNavigateToQuotation: (sourceId: string, quotationId: string) => void;
  onNavigateToSource: (sourceId: string) => void;
}) {
  return (
    <div className="space-y-3">
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span
            className="w-3 h-3 rounded-[3px] shrink-0"
            style={{ backgroundColor: code?.color ?? graphNode.color }}
          />
          <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
            {graphNode.referenceType === 'code'
              ? 'Código'
              : graphNode.referenceType === 'quotation'
                ? 'Cita'
                : 'Memo'}
          </span>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Cerrar inspector"
          className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      {graphNode.referenceType === 'code' && code && (
        <div className="space-y-2">
          <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 break-words">
            {code.name}
          </p>
          {code.description && (
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed break-words">
              {code.description}
            </p>
          )}
          <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums space-y-0.5">
            <p>
              {quotationCountByCode.get(code.id) ?? 0} citas asociadas en el proyecto
            </p>
            {code.parentId && codeById.get(code.parentId) && (
              <p>Código padre: {codeById.get(code.parentId)?.name}</p>
            )}
          </div>
          {(quotationCountByCode.get(code.id) ?? 0) > 0 && (
            <button
              type="button"
              onClick={() => onAddCodeQuotations(code)}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/60 hover:bg-blue-100 dark:hover:bg-blue-900/60 rounded-lg transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              Agregar sus citas al mapa
            </button>
          )}
        </div>
      )}

      {graphNode.referenceType === 'quotation' && quotation && (
        <div className="space-y-2">
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            <span className="font-mono">{formatLocationShort(quotation)}</span>
            {sourceById.get(quotation.sourceId) && (
              <>
                {' · '}
                <span>{sourceById.get(quotation.sourceId)?.title}</span>
              </>
            )}
          </p>
          <p className="text-xs text-slate-800 dark:text-slate-200 bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 rounded-lg p-2.5 leading-relaxed italic max-h-36 overflow-y-auto qda-scroll break-words">
            «{quotation.selectedText}»
          </p>
          {(codeIdsByQuotation.get(quotation.id) ?? []).length > 0 && (
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Códigos:{' '}
              {(codeIdsByQuotation.get(quotation.id) ?? [])
                .map((cid) => codeById.get(cid)?.name)
                .filter(Boolean)
                .join(' · ')}
            </p>
          )}
          <button
            type="button"
            onClick={() => onNavigateToQuotation(quotation.sourceId, quotation.id)}
            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/60 hover:bg-blue-100 dark:hover:bg-blue-900/60 rounded-lg transition-colors"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            Ir a la cita en el lector
          </button>
        </div>
      )}

      {graphNode.referenceType === 'memo' && memo && (
        <div className="space-y-2">
          {memo.title && (
            <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 break-words">
              {memo.title}
            </p>
          )}
          <p className="text-xs text-slate-700 dark:text-slate-300 bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 rounded-lg p-2.5 leading-relaxed max-h-36 overflow-y-auto qda-scroll whitespace-pre-wrap break-words">
            {memo.content}
          </p>
          {memo.targetType === 'source' && sourceById.get(memo.targetId) && (
            <button
              type="button"
              onClick={() => onNavigateToSource(memo.targetId)}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/60 hover:bg-blue-100 dark:hover:bg-blue-900/60 rounded-lg transition-colors"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              Abrir documento vinculado
            </button>
          )}
        </div>
      )}

      <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
        <span className="text-[11px] text-slate-400 dark:text-slate-500">
          Arrastrá desde los bordes para conectar
        </span>
        <button
          type="button"
          onClick={onRemoveNode}
          className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 rounded-md shrink-0"
        >
          <Trash2 className="w-3.5 h-3.5" />
          Quitar
        </button>
      </div>
    </div>
  );
}

export function ConceptMapView(props: ConceptMapViewProps) {
  return (
    <ReactFlowProvider>
      <ConceptMapCanvas {...props} />
    </ReactFlowProvider>
  );
}
