import '@xyflow/react/dist/style.css';
import React, { useEffect, useMemo, useState } from 'react';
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
  type Edge,
  type EdgeProps,
  type Node,
  type NodeProps,
} from '@xyflow/react';
import {
  ArrowLeft,
  BarChart3,
  Compass,
  ExternalLink,
  FileText,
  GitFork,
  Layers,
  Maximize2,
  Network,
  X,
} from 'lucide-react';
import {
  isImageLocation,
  isMediaLocation,
  isPdfLocation,
  isTextLocation,
  type Code,
  type Quotation,
  type QuotationCode,
  type Source,
} from '../types/qda';
import { flattenCodeTree } from '../utils/codeHierarchy';
import { formatTimestamp } from '../utils/formatters';
import { useTheme } from './ThemeProvider';

export type ExploreMode = 'docs-codes' | 'code-network' | 'density';

interface ExploreNodeData extends Record<string, unknown> {
  kind: 'source' | 'code';
  entityId: string;
  label: string;
  sublabel: string;
  color: string;
  dimmed?: boolean;
}

type ExploreFlowNode = Node<ExploreNodeData, 'exploreNode'>;

interface ExploreEdgeData extends Record<string, unknown> {
  label: string;
  color: string;
  strokeWidth: number;
  dashed?: boolean;
  dimmed?: boolean;
  sourceEntityId: string;
  targetEntityId: string;
  quotationIds: string[];
  isHierarchy?: boolean;
}

type ExploreFlowEdge = Edge<ExploreEdgeData, 'exploreEdge'>;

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

const ExploreNodeCard = React.memo(function ExploreNodeCard({
  data,
  selected,
}: NodeProps<ExploreFlowNode>) {
  const handleClass = '!w-2 !h-2 !opacity-0 !pointer-events-none';
  return (
    <div
      className={`w-[228px] rounded-xl border bg-white dark:bg-slate-900 px-3 py-2.5 transition-all ${
        selected
          ? 'border-blue-500 dark:border-blue-400 ring-2 ring-blue-500/20 shadow-md'
          : 'border-slate-200 dark:border-slate-700 shadow-xs hover:border-slate-300 dark:hover:border-slate-600'
      } ${data.dimmed ? 'opacity-30' : 'opacity-100'}`}
    >
      <Handle type="source" position={Position.Top} id="top" className={handleClass} />
      <Handle type="source" position={Position.Right} id="right" className={handleClass} />
      <Handle type="source" position={Position.Bottom} id="bottom" className={handleClass} />
      <Handle type="source" position={Position.Left} id="left" className={handleClass} />

      <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400 min-w-0">
        {data.kind === 'code' ? (
          <span
            className="w-2.5 h-2.5 rounded-[3px] shrink-0"
            style={{ backgroundColor: data.color }}
          />
        ) : (
          <FileText className="w-3 h-3 text-blue-600 dark:text-blue-400 shrink-0" />
        )}
        <span className="truncate tabular-nums">{data.sublabel}</span>
      </div>
      <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 mt-1 line-clamp-2 break-words leading-snug">
        {data.label}
      </p>
    </div>
  );
});

function ExploreGraphEdge({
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
}: EdgeProps<ExploreFlowEdge>) {
  const [edgePath, labelX, labelY] = getBezierPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
  });

  const dimmed = Boolean(data?.dimmed);
  const strokeColor = selected
    ? '#2563EB'
    : data?.color || '#94A3B8';

  return (
    <>
      <BaseEdge
        id={id}
        path={edgePath}
        markerEnd={markerEnd}
        style={{
          stroke: strokeColor,
          strokeWidth: selected ? (data?.strokeWidth ?? 1.8) + 1 : (data?.strokeWidth ?? 1.6),
          strokeDasharray: data?.dashed ? '5 4' : undefined,
          opacity: dimmed ? 0.16 : 0.9,
        }}
      />
      {data?.label && !dimmed && (
        <EdgeLabelRenderer>
          <div
            style={{
              position: 'absolute',
              transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
              pointerEvents: 'all',
            }}
            className="nodrag nopan"
          >
            <span
              className={`px-1.5 py-0.5 text-[10px] font-medium rounded border shadow-2xs whitespace-nowrap ${
                selected
                  ? 'bg-blue-600 text-white border-blue-600'
                  : 'bg-white/95 dark:bg-slate-900/95 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
              }`}
            >
              {data.label}
            </span>
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
}

const EXPLORE_NODE_TYPES = { exploreNode: ExploreNodeCard };
const EXPLORE_EDGE_TYPES = { exploreEdge: ExploreGraphEdge };

interface ConceptMapExplorerProps {
  projectName: string;
  sources: Source[];
  codes: Code[];
  quotations: Quotation[];
  quotationCodes: QuotationCode[];
  onClose: () => void;
  onNavigateToQuotation: (sourceId: string, quotationId: string) => void;
  onNavigateToSource: (sourceId: string) => void;
}

export function ConceptMapExplorer({
  projectName,
  sources,
  codes,
  quotations,
  quotationCodes,
  onClose,
  onNavigateToQuotation,
  onNavigateToSource,
}: ConceptMapExplorerProps) {
  const [mode, setMode] = useState<ExploreMode>('docs-codes');

  return (
    <div className="flex-1 flex flex-col min-h-0 overflow-hidden bg-slate-50 dark:bg-slate-950">
      {/* Explorer Subheader */}
      <div className="bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-7 h-7 rounded-lg bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-800 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
            <Compass className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h2 className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
              Explorar relaciones · {projectName}
            </h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
              Visualizaciones automáticas basadas en las fuentes, citas y códigos del proyecto
            </p>
          </div>
        </div>

        {/* 3 Visualization Mode Tabs */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg text-xs font-medium">
            <button
              type="button"
              onClick={() => setMode('docs-codes')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md transition-colors whitespace-nowrap shrink-0 ${
                mode === 'docs-codes'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-2xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              Documentos y códigos
            </button>
            <button
              type="button"
              onClick={() => setMode('code-network')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md transition-colors whitespace-nowrap shrink-0 ${
                mode === 'code-network'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-2xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <Network className="w-3.5 h-3.5" />
              Red de códigos
            </button>
            <button
              type="button"
              onClick={() => setMode('density')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md transition-colors whitespace-nowrap shrink-0 ${
                mode === 'density'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-2xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <BarChart3 className="w-3.5 h-3.5" />
              Densidad por documento
            </button>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Volver al lienzo
          </button>
        </div>
      </div>

      {/* Mode Body */}
      {mode === 'docs-codes' && (
        <ReactFlowProvider>
          <DocumentsCodesGraph
            sources={sources}
            codes={codes}
            quotations={quotations}
            quotationCodes={quotationCodes}
            onNavigateToQuotation={onNavigateToQuotation}
            onNavigateToSource={onNavigateToSource}
          />
        </ReactFlowProvider>
      )}

      {mode === 'code-network' && (
        <ReactFlowProvider>
          <CodeNetworkGraph
            sources={sources}
            codes={codes}
            quotations={quotations}
            quotationCodes={quotationCodes}
            onNavigateToQuotation={onNavigateToQuotation}
          />
        </ReactFlowProvider>
      )}

      {mode === 'density' && (
        <DocumentDensityView
          sources={sources}
          codes={codes}
          quotations={quotations}
          quotationCodes={quotationCodes}
          onNavigateToSource={onNavigateToSource}
        />
      )}
    </div>
  );
}

/* ============================================================================
 * 1. DOCUMENTOS Y CÓDIGOS (Interactive Bipartite Graph)
 * ==========================================================================*/

function DocumentsCodesGraph({
  sources,
  codes,
  quotations,
  quotationCodes,
  onNavigateToQuotation,
  onNavigateToSource,
}: {
  sources: Source[];
  codes: Code[];
  quotations: Quotation[];
  quotationCodes: QuotationCode[];
  onNavigateToQuotation: (sourceId: string, quotationId: string) => void;
  onNavigateToSource: (sourceId: string) => void;
}) {
  const { theme } = useTheme();
  const { fitView } = useReactFlow<ExploreFlowNode, ExploreFlowEdge>();
  const [onlyCoded, setOnlyCoded] = useState(false);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);

  const quotationById = useMemo(() => {
    const map = new Map<string, Quotation>();
    quotations.forEach((q) => map.set(q.id, q));
    return map;
  }, [quotations]);

  const sourceById = useMemo(() => {
    const map = new Map<string, Source>();
    sources.forEach((s) => map.set(s.id, s));
    return map;
  }, [sources]);

  const codeById = useMemo(() => {
    const map = new Map<string, Code>();
    codes.forEach((c) => map.set(c.id, c));
    return map;
  }, [codes]);

  // Build Source <-> Code aggregation
  const pairQuotations = useMemo(() => {
    const map = new Map<string, Set<string>>();
    for (const link of quotationCodes) {
      const q = quotationById.get(link.quotationId);
      if (!q) continue;
      const key = `${q.sourceId}::${link.codeId}`;
      const set = map.get(key) ?? new Set<string>();
      set.add(q.id);
      map.set(key, set);
    }
    return map;
  }, [quotationCodes, quotationById]);

  const flatCodes = useMemo(() => flattenCodeTree(codes), [codes]);

  const baseGraph = useMemo(() => {
    const codedSourceIds = new Set<string>();
    const codedCodeIds = new Set<string>();
    for (const key of pairQuotations.keys()) {
      const [sId, cId] = key.split('::');
      codedSourceIds.add(sId);
      codedCodeIds.add(cId);
    }

    const visibleSources = onlyCoded
      ? sources.filter((s) => codedSourceIds.has(s.id))
      : sources;
    const visibleCodes = onlyCoded
      ? flatCodes.filter((n) => codedCodeIds.has(n.code.id))
      : flatCodes;

    const nodes: ExploreFlowNode[] = [];

    visibleSources.forEach((s, idx) => {
      const docQuotes = quotations.filter((q) => q.sourceId === s.id).length;
      nodes.push({
        id: `src:${s.id}`,
        type: 'exploreNode',
        position: { x: 60, y: 60 + idx * 112 },
        data: {
          kind: 'source',
          entityId: s.id,
          label: s.title,
          sublabel: `${s.type === 'image' ? 'IMAGEN' : s.type.toUpperCase()} · ${docQuotes} ${docQuotes === 1 ? 'cita' : 'citas'}`,
          color: '#2563EB',
        },
      });
    });

    visibleCodes.forEach((item, idx) => {
      const codeQuoteCount = quotationCodes.filter(
        (l) => l.codeId === item.code.id
      ).length;
      nodes.push({
        id: `code:${item.code.id}`,
        type: 'exploreNode',
        position: {
          x: 540 + Math.min(item.level - 1, 3) * 32,
          y: 60 + idx * 104,
        },
        data: {
          kind: 'code',
          entityId: item.code.id,
          label: item.code.name,
          sublabel: `Código · ${codeQuoteCount} ${codeQuoteCount === 1 ? 'cita' : 'citas'}`,
          color: item.code.color,
        },
      });
    });

    const nodeSet = new Set(nodes.map((n) => n.id));
    const edges: ExploreFlowEdge[] = [];

    for (const [key, qSet] of pairQuotations.entries()) {
      const [sId, cId] = key.split('::');
      const sourceNodeId = `src:${sId}`;
      const targetNodeId = `code:${cId}`;
      if (!nodeSet.has(sourceNodeId) || !nodeSet.has(targetNodeId)) continue;
      const code = codeById.get(cId);
      const count = qSet.size;
      edges.push({
        id: `edge:${sId}:${cId}`,
        source: sourceNodeId,
        target: targetNodeId,
        sourceHandle: 'right',
        targetHandle: 'left',
        type: 'exploreEdge',
        markerEnd: {
          type: MarkerType.ArrowClosed,
          width: 14,
          height: 14,
          color: code?.color ?? '#64748B',
        },
        data: {
          label: `${count} ${count === 1 ? 'cita' : 'citas'}`,
          color: code?.color ?? '#64748B',
          strokeWidth: Math.min(3.8, 1.3 + count * 0.45),
          sourceEntityId: sId,
          targetEntityId: cId,
          quotationIds: Array.from(qSet),
        },
      });
    }

    return { nodes, edges };
  }, [
    sources,
    flatCodes,
    quotations,
    quotationCodes,
    pairQuotations,
    onlyCoded,
    codeById,
  ]);

  const highlightedNodesAndEdges = useMemo(() => {
    if (!selectedNodeId && !selectedEdgeId) {
      return baseGraph;
    }

    const activeNodeIds = new Set<string>();
    const activeEdgeIds = new Set<string>();

    if (selectedEdgeId) {
      const edge = baseGraph.edges.find((e) => e.id === selectedEdgeId);
      if (edge) {
        activeEdgeIds.add(edge.id);
        activeNodeIds.add(edge.source);
        activeNodeIds.add(edge.target);
      }
    } else if (selectedNodeId) {
      activeNodeIds.add(selectedNodeId);
      for (const e of baseGraph.edges) {
        if (e.source === selectedNodeId || e.target === selectedNodeId) {
          activeEdgeIds.add(e.id);
          activeNodeIds.add(e.source);
          activeNodeIds.add(e.target);
        }
      }
    }

    return {
      nodes: baseGraph.nodes.map((n) => ({
        ...n,
        selected: n.id === selectedNodeId,
        data: { ...n.data, dimmed: !activeNodeIds.has(n.id) },
      })),
      edges: baseGraph.edges.map((e) => ({
        ...e,
        selected: e.id === selectedEdgeId,
        data: e.data ? { ...e.data, dimmed: !activeEdgeIds.has(e.id) } : e.data,
      })),
    };
  }, [baseGraph, selectedNodeId, selectedEdgeId]);

  const [flowNodes, setFlowNodes, onNodesChange] =
    useNodesState<ExploreFlowNode>([]);
  const [flowEdges, setFlowEdges, onEdgesChange] =
    useEdgesState<ExploreFlowEdge>([]);

  useEffect(() => {
    setFlowNodes(highlightedNodesAndEdges.nodes);
    setFlowEdges(highlightedNodesAndEdges.edges);
  }, [highlightedNodesAndEdges, setFlowNodes, setFlowEdges]);

  const selectedEdge = baseGraph.edges.find((e) => e.id === selectedEdgeId) ?? null;
  const selectedNode = baseGraph.nodes.find((n) => n.id === selectedNodeId) ?? null;

  if (sources.length === 0 && codes.length === 0) {
    return (
      <div className="flex-1 flex items-center justify-center p-6">
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Agregá documentos y códigos al proyecto para explorar su relación.
        </p>
      </div>
    );
  }

  return (
    <div className="flex-1 relative min-h-0">
      <ReactFlow<ExploreFlowNode, ExploreFlowEdge>
        nodes={flowNodes}
        edges={flowEdges}
        nodeTypes={EXPLORE_NODE_TYPES}
        edgeTypes={EXPLORE_EDGE_TYPES}
        style={{ colorScheme: theme }}
        connectionMode={ConnectionMode.Loose}
        nodesConnectable={false}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onNodeClick={(_, n) => {
          setSelectedNodeId(n.id);
          setSelectedEdgeId(null);
        }}
        onEdgeClick={(_, e) => {
          setSelectedEdgeId(e.id);
          setSelectedNodeId(null);
        }}
        onPaneClick={() => {
          setSelectedNodeId(null);
          setSelectedEdgeId(null);
        }}
        fitView
        fitViewOptions={{ padding: 0.2 }}
        minZoom={0.2}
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
            theme === 'dark' ? 'rgba(2, 6, 23, 0.72)' : 'rgba(241, 245, 249, 0.72)'
          }
          className="!bg-white dark:!bg-slate-900 !border !border-slate-200 dark:!border-slate-800 !rounded-lg !shadow-xs"
        />

        <Panel position="top-left" className="!m-3">
          <div className="flex flex-wrap items-center gap-2 bg-white/95 dark:bg-slate-900/95 backdrop-blur-xs border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-1.5 shadow-xs text-xs">
            <label className="inline-flex items-center gap-1.5 text-slate-700 dark:text-slate-300 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={onlyCoded}
                onChange={(e) => setOnlyCoded(e.target.checked)}
                className="rounded border-slate-300 dark:border-slate-600 text-blue-600 focus:ring-blue-500"
              />
              Solo elementos con citas codificadas
            </label>
            <button
              type="button"
              onClick={() => void fitView({ padding: 0.2, duration: 250 })}
              className="inline-flex items-center gap-1 px-2 py-1 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md"
            >
              <Maximize2 className="w-3.5 h-3.5" />
              Encuadrar
            </button>
            <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums border-l border-slate-200 dark:border-slate-800 pl-2">
              {baseGraph.edges.length}{' '}
              {baseGraph.edges.length === 1 ? 'vínculo' : 'vínculos'}
            </span>
          </div>
        </Panel>

        {(selectedNode || selectedEdge) && (
          <Panel position="top-right" className="!m-3 w-[300px] sm:w-[330px] max-w-[calc(100vw-24px)]">
            <div className="bg-white/95 dark:bg-slate-900/95 backdrop-blur-xs border border-slate-200 dark:border-slate-800 rounded-xl p-4 shadow-sm space-y-3 max-h-[70vh] overflow-y-auto qda-scroll">
              <div className="flex items-start justify-between gap-2">
                <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  {selectedEdge
                    ? 'Citas que conectan documento y código'
                    : selectedNode?.data.kind === 'source'
                      ? 'Documento seleccionado'
                      : 'Código seleccionado'}
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedNodeId(null);
                    setSelectedEdgeId(null);
                  }}
                  aria-label="Cerrar detalle"
                  className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>

              {selectedEdge?.data && (
                <div className="space-y-2">
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {sourceById.get(selectedEdge.data.sourceEntityId)?.title} ·{' '}
                    <strong>{codeById.get(selectedEdge.data.targetEntityId)?.name}</strong>
                  </p>
                  <div className="space-y-1.5">
                    {selectedEdge.data.quotationIds.map((qId) => {
                      const q = quotationById.get(qId);
                      if (!q) return null;
                      return (
                        <button
                          key={q.id}
                          type="button"
                          onClick={() => onNavigateToQuotation(q.sourceId, q.id)}
                          className="w-full text-left p-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 hover:border-blue-400 dark:hover:border-blue-500 transition-colors space-y-1"
                        >
                          <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                            <span>{formatLocationShort(q)}</span>
                            <ExternalLink className="w-3 h-3 text-blue-600 dark:text-blue-400" />
                          </div>
                          <p className="text-xs text-slate-800 dark:text-slate-200 italic line-clamp-3 break-words">
                            «{q.selectedText}»
                          </p>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {selectedNode && selectedNode.data.kind === 'source' && (
                <div className="space-y-2.5">
                  <p className="text-xs font-medium text-slate-900 dark:text-slate-100 break-words">
                    {selectedNode.data.label}
                  </p>
                  <div className="space-y-1">
                    {baseGraph.edges
                      .filter((e) => e.source === selectedNode.id)
                      .map((e) => {
                        const code = e.data
                          ? codeById.get(e.data.targetEntityId)
                          : undefined;
                        if (!code || !e.data) return null;
                        return (
                          <div
                            key={e.id}
                            className="flex items-center justify-between text-xs py-1 border-b border-slate-100 dark:border-slate-800 last:border-b-0"
                          >
                            <span className="inline-flex items-center gap-1.5 min-w-0">
                              <span
                                className="w-2 h-2 rounded-[2px] shrink-0"
                                style={{ backgroundColor: code.color }}
                              />
                              <span className="truncate text-slate-800 dark:text-slate-200">
                                {code.name}
                              </span>
                            </span>
                            <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                              {e.data.label}
                            </span>
                          </div>
                        );
                      })}
                  </div>
                  <button
                    type="button"
                    onClick={() => onNavigateToSource(selectedNode.data.entityId)}
                    className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/60 hover:bg-blue-100 dark:hover:bg-blue-900/60 rounded-lg"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    Abrir documento en el lector
                  </button>
                </div>
              )}

              {selectedNode && selectedNode.data.kind === 'code' && (
                <div className="space-y-2.5">
                  <div className="flex items-center gap-2">
                    <span
                      className="w-3 h-3 rounded-[3px] shrink-0"
                      style={{ backgroundColor: selectedNode.data.color }}
                    />
                    <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 break-words">
                      {selectedNode.data.label}
                    </p>
                  </div>
                  <div className="space-y-1.5">
                    {baseGraph.edges
                      .filter((e) => e.target === selectedNode.id)
                      .map((e) => {
                        const src = e.data
                          ? sourceById.get(e.data.sourceEntityId)
                          : undefined;
                        if (!src || !e.data) return null;
                        return (
                          <button
                            key={e.id}
                            type="button"
                            onClick={() => setSelectedEdgeId(e.id)}
                            className="w-full flex items-center justify-between gap-2 text-left text-xs px-2 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-800/60 hover:bg-slate-100 dark:hover:bg-slate-800"
                          >
                            <span className="truncate text-slate-800 dark:text-slate-200">
                              {src.title}
                            </span>
                            <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                              {e.data.label}
                            </span>
                          </button>
                        );
                      })}
                  </div>
                </div>
              )}
            </div>
          </Panel>
        )}
      </ReactFlow>
    </div>
  );
}

/* ============================================================================
 * 2. RED DE CÓDIGOS (Interactive Co-occurrence & Hierarchy Code Graph)
 * ==========================================================================*/

function CodeNetworkGraph({
  sources,
  codes,
  quotations,
  quotationCodes,
  onNavigateToQuotation,
}: {
  sources: Source[];
  codes: Code[];
  quotations: Quotation[];
  quotationCodes: QuotationCode[];
  onNavigateToQuotation: (sourceId: string, quotationId: string) => void;
}) {
  const { theme } = useTheme();
  const { fitView } = useReactFlow<ExploreFlowNode, ExploreFlowEdge>();
  const [showHierarchy, setShowHierarchy] = useState(true);
  const [onlyConnected, setOnlyConnected] = useState(false);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);

  const quotationById = useMemo(() => {
    const map = new Map<string, Quotation>();
    quotations.forEach((q) => map.set(q.id, q));
    return map;
  }, [quotations]);

  const sourceById = useMemo(() => {
    const map = new Map<string, Source>();
    sources.forEach((s) => map.set(s.id, s));
    return map;
  }, [sources]);

  const codeById = useMemo(() => {
    const map = new Map<string, Code>();
    codes.forEach((c) => map.set(c.id, c));
    return map;
  }, [codes]);

  // Compute co-occurring quotation sets per unordered code pair (c1 < c2)
  const coOccurrencePairs = useMemo(() => {
    const codesByQuote = new Map<string, string[]>();
    for (const link of quotationCodes) {
      const arr = codesByQuote.get(link.quotationId) ?? [];
      arr.push(link.codeId);
      codesByQuote.set(link.quotationId, arr);
    }

    const pairs = new Map<
      string,
      { a: string; b: string; quotationIds: string[] }
    >();

    for (const [qId, cIds] of codesByQuote.entries()) {
      const unique = Array.from(new Set(cIds)).sort();
      for (let i = 0; i < unique.length; i++) {
        for (let j = i + 1; j < unique.length; j++) {
          const key = `${unique[i]}::${unique[j]}`;
          const entry = pairs.get(key) ?? {
            a: unique[i],
            b: unique[j],
            quotationIds: [],
          };
          entry.quotationIds.push(qId);
          pairs.set(key, entry);
        }
      }
    }
    return pairs;
  }, [quotationCodes]);

  const baseGraph = useMemo(() => {
    const edges: ExploreFlowEdge[] = [];
    const connectedIds = new Set<string>();

    for (const [key, pair] of coOccurrencePairs.entries()) {
      if (!codeById.has(pair.a) || !codeById.has(pair.b)) continue;
      connectedIds.add(pair.a);
      connectedIds.add(pair.b);
      const count = pair.quotationIds.length;
      edges.push({
        id: `co:${key}`,
        source: pair.a,
        target: pair.b,
        type: 'exploreEdge',
        data: {
          label: `${count} co-oc.`,
          color: '#2563EB',
          strokeWidth: Math.min(4.2, 1.4 + count * 0.6),
          sourceEntityId: pair.a,
          targetEntityId: pair.b,
          quotationIds: pair.quotationIds,
          isHierarchy: false,
        },
      });
    }

    if (showHierarchy) {
      for (const c of codes) {
        if (!c.parentId || !codeById.has(c.parentId)) continue;
        connectedIds.add(c.id);
        connectedIds.add(c.parentId);
        edges.push({
          id: `hier:${c.id}->${c.parentId}`,
          source: c.id,
          target: c.parentId,
          type: 'exploreEdge',
          markerEnd: {
            type: MarkerType.ArrowClosed,
            width: 14,
            height: 14,
            color: '#94A3B8',
          },
          data: {
            label: 'parte de',
            color: '#94A3B8',
            strokeWidth: 1.5,
            dashed: true,
            sourceEntityId: c.id,
            targetEntityId: c.parentId,
            quotationIds: [],
            isHierarchy: true,
          },
        });
      }
    }

    const visibleCodes = onlyConnected
      ? codes.filter((c) => connectedIds.has(c.id))
      : codes;

    const total = visibleCodes.length;
    const radius = Math.max(220, Math.min(460, total * 34));
    const nodes: ExploreFlowNode[] = visibleCodes.map((c, idx) => {
      const angle = (2 * Math.PI * idx) / Math.max(1, total) - Math.PI / 2;
      const x = Math.round(480 + radius * Math.cos(angle));
      const y = Math.round(340 + radius * Math.sin(angle));
      const count = quotationCodes.filter((l) => l.codeId === c.id).length;
      return {
        id: c.id,
        type: 'exploreNode',
        position: { x, y },
        data: {
          kind: 'code',
          entityId: c.id,
          label: c.name,
          sublabel: `${count} ${count === 1 ? 'cita' : 'citas'}`,
          color: c.color,
        },
      };
    });

    const nodeSet = new Set(nodes.map((n) => n.id));
    return {
      nodes,
      edges: edges.filter((e) => nodeSet.has(e.source) && nodeSet.has(e.target)),
    };
  }, [codes, codeById, coOccurrencePairs, showHierarchy, onlyConnected, quotationCodes]);

  const highlighted = useMemo(() => {
    if (!selectedNodeId && !selectedEdgeId) return baseGraph;
    const activeNodes = new Set<string>();
    const activeEdges = new Set<string>();

    if (selectedEdgeId) {
      const edge = baseGraph.edges.find((e) => e.id === selectedEdgeId);
      if (edge) {
        activeEdges.add(edge.id);
        activeNodes.add(edge.source);
        activeNodes.add(edge.target);
      }
    } else if (selectedNodeId) {
      activeNodes.add(selectedNodeId);
      for (const e of baseGraph.edges) {
        if (e.source === selectedNodeId || e.target === selectedNodeId) {
          activeEdges.add(e.id);
          activeNodes.add(e.source);
          activeNodes.add(e.target);
        }
      }
    }

    return {
      nodes: baseGraph.nodes.map((n) => ({
        ...n,
        selected: n.id === selectedNodeId,
        data: { ...n.data, dimmed: !activeNodes.has(n.id) },
      })),
      edges: baseGraph.edges.map((e) => ({
        ...e,
        selected: e.id === selectedEdgeId,
        data: e.data ? { ...e.data, dimmed: !activeEdges.has(e.id) } : e.data,
      })),
    };
  }, [baseGraph, selectedNodeId, selectedEdgeId]);

  const [flowNodes, setFlowNodes, onNodesChange] =
    useNodesState<ExploreFlowNode>([]);
  const [flowEdges, setFlowEdges, onEdgesChange] =
    useEdgesState<ExploreFlowEdge>([]);

  useEffect(() => {
    setFlowNodes(highlighted.nodes);
    setFlowEdges(highlighted.edges);
  }, [highlighted, setFlowNodes, setFlowEdges]);

  const selectedNode = baseGraph.nodes.find((n) => n.id === selectedNodeId) ?? null;
  const selectedEdge = baseGraph.edges.find((e) => e.id === selectedEdgeId) ?? null;

  if (codes.length === 0) {
    return (
      <div className="flex-1 flex items-center justify-center p-6">
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Todavía no hay códigos creados en este proyecto.
        </p>
      </div>
    );
  }

  return (
    <div className="flex-1 relative min-h-0">
      <ReactFlow<ExploreFlowNode, ExploreFlowEdge>
        nodes={flowNodes}
        edges={flowEdges}
        nodeTypes={EXPLORE_NODE_TYPES}
        edgeTypes={EXPLORE_EDGE_TYPES}
        style={{ colorScheme: theme }}
        connectionMode={ConnectionMode.Loose}
        nodesConnectable={false}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onNodeClick={(_, n) => {
          setSelectedNodeId(n.id);
          setSelectedEdgeId(null);
        }}
        onEdgeClick={(_, e) => {
          setSelectedEdgeId(e.id);
          setSelectedNodeId(null);
        }}
        onPaneClick={() => {
          setSelectedNodeId(null);
          setSelectedEdgeId(null);
        }}
        fitView
        fitViewOptions={{ padding: 0.2 }}
        minZoom={0.2}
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
            theme === 'dark' ? 'rgba(2, 6, 23, 0.72)' : 'rgba(241, 245, 249, 0.72)'
          }
          className="!bg-white dark:!bg-slate-900 !border !border-slate-200 dark:!border-slate-800 !rounded-lg !shadow-xs"
        />

        <Panel position="top-left" className="!m-3">
          <div className="flex flex-wrap items-center gap-3 bg-white/95 dark:bg-slate-900/95 backdrop-blur-xs border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-1.5 shadow-xs text-xs">
            <label className="inline-flex items-center gap-1.5 text-slate-700 dark:text-slate-300 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={showHierarchy}
                onChange={(e) => setShowHierarchy(e.target.checked)}
                className="rounded border-slate-300 dark:border-slate-600 text-blue-600 focus:ring-blue-500"
              />
              Incluir jerarquía
            </label>
            <label className="inline-flex items-center gap-1.5 text-slate-700 dark:text-slate-300 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={onlyConnected}
                onChange={(e) => setOnlyConnected(e.target.checked)}
                className="rounded border-slate-300 dark:border-slate-600 text-blue-600 focus:ring-blue-500"
              />
              Solo códigos conectados
            </label>
            <button
              type="button"
              onClick={() => void fitView({ padding: 0.2, duration: 250 })}
              className="inline-flex items-center gap-1 px-2 py-1 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md"
            >
              <Maximize2 className="w-3.5 h-3.5" />
              Encuadrar
            </button>
            <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums border-l border-slate-200 dark:border-slate-800 pl-2">
              {coOccurrencePairs.size}{' '}
              {coOccurrencePairs.size === 1 ? 'co-ocurrencia' : 'co-ocurrencias'}
            </span>
          </div>
        </Panel>

        {(selectedNode || selectedEdge) && (
          <Panel position="top-right" className="!m-3 w-[300px] sm:w-[330px] max-w-[calc(100vw-24px)]">
            <div className="bg-white/95 dark:bg-slate-900/95 backdrop-blur-xs border border-slate-200 dark:border-slate-800 rounded-xl p-4 shadow-sm space-y-3 max-h-[70vh] overflow-y-auto qda-scroll">
              <div className="flex items-start justify-between gap-2">
                <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  {selectedEdge
                    ? selectedEdge.data?.isHierarchy
                      ? 'Relación jerárquica'
                      : 'Citas con co-ocurrencia'
                    : 'Conexiones del código'}
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedNodeId(null);
                    setSelectedEdgeId(null);
                  }}
                  aria-label="Cerrar detalle"
                  className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>

              {selectedEdge?.data && (
                <div className="space-y-2">
                  <p className="text-[11px] text-slate-600 dark:text-slate-300">
                    <strong>{codeById.get(selectedEdge.data.sourceEntityId)?.name}</strong>
                    {' · '}
                    <span className="text-slate-500 dark:text-slate-400">
                      {selectedEdge.data.label}
                    </span>
                    {' · '}
                    <strong>{codeById.get(selectedEdge.data.targetEntityId)?.name}</strong>
                  </p>
                  {selectedEdge.data.quotationIds.map((qId) => {
                    const q = quotationById.get(qId);
                    if (!q) return null;
                    return (
                      <button
                        key={q.id}
                        type="button"
                        onClick={() => onNavigateToQuotation(q.sourceId, q.id)}
                        className="w-full text-left p-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 hover:border-blue-400 dark:hover:border-blue-500 transition-colors space-y-1"
                      >
                        <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                          <span className="truncate">
                            {sourceById.get(q.sourceId)?.title} ·{' '}
                            <span className="font-mono">{formatLocationShort(q)}</span>
                          </span>
                          <ExternalLink className="w-3 h-3 text-blue-600 dark:text-blue-400 shrink-0" />
                        </div>
                        <p className="text-xs text-slate-800 dark:text-slate-200 italic line-clamp-3 break-words">
                          «{q.selectedText}»
                        </p>
                      </button>
                    );
                  })}
                </div>
              )}

              {selectedNode && (
                <div className="space-y-2">
                  <div className="flex items-center gap-2">
                    <span
                      className="w-3 h-3 rounded-[3px] shrink-0"
                      style={{ backgroundColor: selectedNode.data.color }}
                    />
                    <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      {selectedNode.data.label}
                    </p>
                  </div>
                  {baseGraph.edges.filter(
                    (e) => e.source === selectedNode.id || e.target === selectedNode.id
                  ).length === 0 ? (
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Este código aún no comparte citas ni jerarquía con otros códigos.
                    </p>
                  ) : (
                    <div className="space-y-1.5">
                      {baseGraph.edges
                        .filter(
                          (e) =>
                            e.source === selectedNode.id ||
                            e.target === selectedNode.id
                        )
                        .map((e) => {
                          const otherId =
                            e.source === selectedNode.id ? e.target : e.source;
                          const otherCode = codeById.get(otherId);
                          if (!otherCode || !e.data) return null;
                          return (
                            <button
                              key={e.id}
                              type="button"
                              onClick={() => setSelectedEdgeId(e.id)}
                              className="w-full flex items-center justify-between gap-2 text-left text-xs px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-800/60 hover:bg-slate-100 dark:hover:bg-slate-800"
                            >
                              <span className="inline-flex items-center gap-1.5 min-w-0">
                                <span
                                  className="w-2 h-2 rounded-[2px] shrink-0"
                                  style={{ backgroundColor: otherCode.color }}
                                />
                                <span className="truncate text-slate-800 dark:text-slate-200">
                                  {otherCode.name}
                                </span>
                              </span>
                              <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                                {e.data.label}
                              </span>
                            </button>
                          );
                        })}
                    </div>
                  )}
                </div>
              )}
            </div>
          </Panel>
        )}
      </ReactFlow>
    </div>
  );
}

/* ============================================================================
 * 3. DENSIDAD POR DOCUMENTO (Co-occurrence & Coding Density Percentage Bars)
 * ==========================================================================*/

function DocumentDensityView({
  sources,
  codes,
  quotations,
  quotationCodes,
  onNavigateToSource,
}: {
  sources: Source[];
  codes: Code[];
  quotations: Quotation[];
  quotationCodes: QuotationCode[];
  onNavigateToSource: (sourceId: string) => void;
}) {
  const codeById = useMemo(() => {
    const map = new Map<string, Code>();
    codes.forEach((c) => map.set(c.id, c));
    return map;
  }, [codes]);

  const codeIdsByQuotation = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const link of quotationCodes) {
      const arr = map.get(link.quotationId) ?? [];
      arr.push(link.codeId);
      map.set(link.quotationId, arr);
    }
    return map;
  }, [quotationCodes]);

  const analytics = useMemo(() => {
    const totalLinks = quotationCodes.length;
    const totalCodes = codes.length;

    let totalCoOccurringQuotes = 0;
    const pairCounts = new Map<
      string,
      { a: string; b: string; count: number; sourceIds: Set<string> }
    >();

    const perDoc = sources.map((source) => {
      const docQuotes = quotations.filter((q) => q.sourceId === source.id);
      const codeCounts = new Map<string, number>();
      let docLinks = 0;
      let docCoOccurringQuotes = 0;

      for (const q of docQuotes) {
        const assigned = Array.from(new Set(codeIdsByQuotation.get(q.id) ?? []));
        docLinks += assigned.length;
        for (const cId of assigned) {
          codeCounts.set(cId, (codeCounts.get(cId) ?? 0) + 1);
        }
        if (assigned.length >= 2) {
          docCoOccurringQuotes++;
          totalCoOccurringQuotes++;
          const sorted = [...assigned].sort();
          for (let i = 0; i < sorted.length; i++) {
            for (let j = i + 1; j < sorted.length; j++) {
              const key = `${sorted[i]}::${sorted[j]}`;
              const entry = pairCounts.get(key) ?? {
                a: sorted[i],
                b: sorted[j],
                count: 0,
                sourceIds: new Set<string>(),
              };
              entry.count++;
              entry.sourceIds.add(source.id);
              pairCounts.set(key, entry);
            }
          }
        }
      }

      const distinctCodes = codeCounts.size;
      const densitySharePct =
        totalLinks > 0 ? Math.round((docLinks / totalLinks) * 100) : 0;
      const codeCoveragePct =
        totalCodes > 0 ? Math.round((distinctCodes / totalCodes) * 100) : 0;
      const coOccurrencePct =
        docQuotes.length > 0
          ? Math.round((docCoOccurringQuotes / docQuotes.length) * 100)
          : 0;

      const breakdown = Array.from(codeCounts.entries())
        .map(([codeId, count]) => ({
          codeId,
          code: codeById.get(codeId),
          count,
          pct: docLinks > 0 ? Math.round((count / docLinks) * 100) : 0,
        }))
        .filter((b) => Boolean(b.code))
        .sort((a, b) => b.count - a.count);

      return {
        source,
        quoteCount: docQuotes.length,
        docLinks,
        distinctCodes,
        docCoOccurringQuotes,
        densitySharePct,
        codeCoveragePct,
        coOccurrencePct,
        breakdown,
      };
    });

    const sortedDocs = [...perDoc].sort(
      (a, b) => b.docLinks - a.docLinks || b.quoteCount - a.quoteCount
    );

    const codedQuotationsCount = quotations.filter(
      (q) => (codeIdsByQuotation.get(q.id)?.length ?? 0) > 0
    ).length;

    const topPairs = Array.from(pairCounts.values())
      .map((p) => ({
        ...p,
        codeA: codeById.get(p.a),
        codeB: codeById.get(p.b),
        pctOfCoded:
          codedQuotationsCount > 0
            ? Math.round((p.count / codedQuotationsCount) * 100)
            : 0,
      }))
      .filter((p) => p.codeA && p.codeB)
      .sort((a, b) => b.count - a.count);

    const codedDocsCount = perDoc.filter((d) => d.docLinks > 0).length;
    const globalCoOccurrencePct =
      quotations.length > 0
        ? Math.round((totalCoOccurringQuotes / quotations.length) * 100)
        : 0;

    return {
      sortedDocs,
      topPairs,
      totalLinks,
      codedDocsCount,
      totalCoOccurringQuotes,
      globalCoOccurrencePct,
    };
  }, [sources, codes, quotations, quotationCodes, codeIdsByQuotation, codeById]);

  if (sources.length === 0) {
    return (
      <div className="flex-1 flex items-center justify-center p-6">
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Subí documentos y creá citas codificadas para visualizar su densidad.
        </p>
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-y-auto qda-scroll p-5 sm:p-8">
      <div className="max-w-6xl mx-auto space-y-6">
        {/* 4-Card Quantitative Summary */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
            <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Documentos codificados
            </p>
            <p className="text-xl font-semibold text-slate-900 dark:text-slate-100 mt-1 tabular-nums">
              {analytics.codedDocsCount} / {sources.length}
            </p>
          </div>
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
            <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Total de citas
            </p>
            <p className="text-xl font-semibold text-slate-900 dark:text-slate-100 mt-1 tabular-nums">
              {quotations.length}
            </p>
          </div>
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
            <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Codificaciones aplicadas
            </p>
            <p className="text-xl font-semibold text-slate-900 dark:text-slate-100 mt-1 tabular-nums">
              {analytics.totalLinks}
            </p>
          </div>
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
            <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Citas con co-ocurrencia
            </p>
            <p className="text-xl font-semibold text-slate-900 dark:text-slate-100 mt-1 tabular-nums">
              {analytics.totalCoOccurringQuotes}{' '}
              <span className="text-xs font-normal text-slate-500 dark:text-slate-400">
                ({analytics.globalCoOccurrencePct}%)
              </span>
            </p>
          </div>
        </div>

        {/* Coding Density per Document */}
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Densidad de codificación por documento
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Peso porcentual de cada fuente sobre el total de codificaciones del proyecto y distribución proporcional de sus códigos.
            </p>
          </div>

          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {analytics.sortedDocs.map((row) => (
              <div key={row.source.id} className="py-4 first:pt-1 last:pb-1 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => onNavigateToSource(row.source.id)}
                    className="inline-flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-slate-100 hover:text-blue-600 dark:hover:text-blue-400 text-left min-w-0"
                  >
                    <FileText className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    <span className="truncate">{row.source.title}</span>
                    <span className="text-[11px] font-normal text-slate-400 dark:text-slate-500 uppercase shrink-0">
                      {row.source.type === 'image' ? 'imagen' : row.source.type}
                    </span>
                  </button>

                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                    <span>{row.quoteCount} citas</span>
                    <span aria-hidden="true">·</span>
                    <span>{row.docLinks} codificaciones</span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {row.distinctCodes}/{codes.length} códigos ({row.codeCoveragePct}%)
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-semibold text-slate-800 dark:text-slate-200">
                      {row.densitySharePct}% del total
                    </span>
                  </div>
                </div>

                {/* Density Percentage Bar */}
                <div className="h-2.5 w-full bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-blue-600 dark:bg-blue-500 rounded-full transition-all"
                    style={{ width: `${row.densitySharePct}%` }}
                  />
                </div>

                {/* Stacked Proportional Code Composition Bar */}
                {row.breakdown.length > 0 && (
                  <div className="space-y-1.5 pt-0.5">
                    <div className="h-2 w-full bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden flex">
                      {row.breakdown.map((b) => (
                        <div
                          key={b.codeId}
                          title={`${b.code?.name}: ${b.count} (${b.pct}%)`}
                          style={{
                            width: `${(b.count / row.docLinks) * 100}%`,
                            backgroundColor: b.code?.color,
                          }}
                          className="h-full first:rounded-l-full last:rounded-r-full"
                        />
                      ))}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-600 dark:text-slate-300 tabular-nums">
                      {row.breakdown.map((b) => (
                        <span
                          key={b.codeId}
                          className="inline-flex items-center gap-1.5"
                        >
                          <span
                            className="w-2 h-2 rounded-[2px] shrink-0"
                            style={{ backgroundColor: b.code?.color }}
                          />
                          <span>{b.code?.name}</span>
                          <span className="text-slate-400 dark:text-slate-500">
                            {b.pct}% ({b.count})
                          </span>
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        </section>

        {/* Co-occurrence Percentage Bars */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Co-occurrences per Document */}
          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Co-ocurrencias por documento
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Porcentaje de citas en cada documento que combinan 2 o más códigos simultáneamente.
              </p>
            </div>

            <div className="space-y-3">
              {analytics.sortedDocs.map((row) => (
                <div key={row.source.id} className="space-y-1">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="truncate font-medium text-slate-800 dark:text-slate-200">
                      {row.source.title}
                    </span>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                      {row.docCoOccurringQuotes}/{row.quoteCount} citas ·{' '}
                      <strong className="text-slate-900 dark:text-slate-100">
                        {row.coOccurrencePct}%
                      </strong>
                    </span>
                  </div>
                  <div className="h-2.5 w-full bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-emerald-600 dark:bg-emerald-500 rounded-full transition-all"
                      style={{ width: `${row.coOccurrencePct}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Top Co-occurring Code Pairs */}
          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Porcentaje de co-ocurrencia entre códigos
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Frecuencia con la que dos códigos coinciden sobre las mismas citas codificadas del proyecto.
              </p>
            </div>

            {analytics.topPairs.length === 0 ? (
              <div className="py-6 text-center">
                <GitFork className="w-6 h-6 text-slate-300 dark:text-slate-600 mx-auto" />
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-2">
                  Todavía no hay citas con dos o más códigos asignados.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {analytics.topPairs.map((pair) => (
                  <div key={`${pair.a}::${pair.b}`} className="space-y-1">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span
                          className="w-2 h-2 rounded-[2px] shrink-0"
                          style={{ backgroundColor: pair.codeA?.color }}
                        />
                        <span className="truncate font-medium text-slate-800 dark:text-slate-200">
                          {pair.codeA?.name}
                        </span>
                        <span className="text-slate-400 shrink-0">+</span>
                        <span
                          className="w-2 h-2 rounded-[2px] shrink-0"
                          style={{ backgroundColor: pair.codeB?.color }}
                        />
                        <span className="truncate font-medium text-slate-800 dark:text-slate-200">
                          {pair.codeB?.name}
                        </span>
                      </div>
                      <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                        {pair.count} {pair.count === 1 ? 'cita' : 'citas'} ·{' '}
                        <strong className="text-slate-900 dark:text-slate-100">
                          {pair.pctOfCoded}%
                        </strong>
                      </span>
                    </div>
                    <div className="h-2.5 w-full bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-violet-600 dark:bg-violet-500 rounded-full transition-all"
                        style={{ width: `${pair.pctOfCoded}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
