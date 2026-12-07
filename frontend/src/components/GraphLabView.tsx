import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  forceCenter,
  forceCollide,
  forceLink,
  forceManyBody,
  forceSimulation,
  forceX,
  forceY,
  type Simulation,
  type SimulationLinkDatum,
  type SimulationNodeDatum,
} from "d3-force";
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Compass,
  Disc3,
  ExternalLink,
  GitBranch,
  Layers,
  Map as MapIcon,
  Maximize2,
  Music2,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Sparkles,
  TrendingUp,
  Volume2,
  VolumeX,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { api } from "../api";
import { RefetchBar } from "./RefetchBar";
import { colorForCommunity, ensureReadableOnDark } from "../colors";
import type {
  Dataset,
  EntityDetail,
  GlobalFilters,
  GraphEdgeMode,
  GraphIntentMode,
  GraphNode,
  GraphResponse,
  ScopeMode,
  SpotifyConnectionStatus,
} from "../types";
import type { SelectedEntity } from "./EntityDrawer";
import { EntityInfoTab } from "./EntityInfoTab";
import { InteractiveEntityTimeline, useEntityTimelineSlice } from "./InteractiveEntityTimeline";
import {
  buildMutualEdgeSet,
  edgePairKey,
  partitionDirectedNeighbors,
  type DirectedNeighborItem,
} from "./graphTransitions";
import {
  EMPTY_TIMELINE_SLICE_STATE,
  cloneSliceState,
  createInheritedSliceState,
  resetTimelineSlice,
  type TimelineSliceState,
} from "./timelineSliceState";
import {
  distToSegment,
  drawAudioWaveformBubble,
  drawEntityNode,
  easeOutCubic,
  getNodeRingColor,
  hexToRgba,
  quadPoint,
  useGraphImageCache,
} from "./graphArtwork";
import {
  EmptyLast12mCard,
  ScopeToggleBar,
  StaticFallbackBanner,
  useResolvedScope,
} from "./ScopeBar";
import { Tooltip } from "./Tooltip";
import { useHoverAudioPreview } from "./useHoverAudioPreview";

interface GraphLabViewProps {
  filters: GlobalFilters | null;
  activeDataset?: Dataset;
  spotifyStatus: SpotifyConnectionStatus | null;
  scopeMode: ScopeMode;
  onChangeScopeMode: (mode: ScopeMode) => void;
  useDatasetLatest12m: boolean;
  onChangeUseDatasetLatest12m: (v: boolean) => void;
  isActive: boolean;
  cacheEpoch: number;
  onInspect: (entity: SelectedEntity) => void;
  onGoToEnrichment: () => void;
}

type ViewMode = "full" | "focus" | "cluster";
type InspectorTab = "connections" | "timeline" | "info";

interface SimNode extends GraphNode, SimulationNodeDatum {
  radius: number;
  x: number;
  y: number;
}

interface SimLink extends SimulationLinkDatum<SimNode> {
  source: string | SimNode;
  target: string | SimNode;
  weight: number;
  raw_count: number;
  context: string;
}

interface SpotlightNode {
  node: GraphNode;
  x: number;
  y: number;
  radius: number;
  isFocus: boolean;
  edgeWeight?: number;
  edgeContext?: string;
  direction?: "inbound" | "outbound";
  mutual?: boolean;
  reverseContext?: string;
  ctrlX?: number;
  ctrlY?: number;
}

interface CrossLinkGeom {
  source: SpotlightNode;
  target: SpotlightNode;
  weight: number;
  context: string;
}

interface HoveredEdgeInfo {
  sourceId: string;
  targetId: string;
  sourceLabel: string;
  targetLabel: string;
  weight: number;
  context: string;
  directed?: boolean;
  mutual?: boolean;
  reverseContext?: string;
  isCrossLink?: boolean;
  screenX: number;
  screenY: number;
}

function drawArrowhead(
  ctx: CanvasRenderingContext2D,
  tipX: number,
  tipY: number,
  angle: number,
  size: number,
  fillStyle: string
) {
  ctx.save();
  ctx.translate(tipX, tipY);
  ctx.rotate(angle);
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(-size, -size * 0.48);
  ctx.lineTo(-size * 0.78, 0);
  ctx.lineTo(-size, size * 0.48);
  ctx.closePath();
  ctx.fillStyle = fillStyle;
  ctx.fill();
  ctx.restore();
}

function getMutualControlPoint(sx: number, sy: number, tx: number, ty: number): { cx: number; cy: number } {
  const dx = tx - sx;
  const dy = ty - sy;
  const dist = Math.hypot(dx, dy) || 1;
  const offset = Math.min(34, Math.max(14, dist * 0.16));
  const nx = -dy / dist;
  const ny = dx / dist;
  return {
    cx: (sx + tx) / 2 + nx * offset,
    cy: (sy + ty) / 2 + ny * offset,
  };
}

/**
 * Finds the exact point on quadratic Bézier (p0 -> ctrl -> p2) at `distFromEnd`
 * pixels from `p2`, together with the analytical curve tangent angle at that point.
 */
function findQuadPointAtEndDistance(
  x0: number,
  y0: number,
  cx: number,
  cy: number,
  x2: number,
  y2: number,
  distFromEnd: number
): { x: number; y: number; angle: number } {
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 14; i++) {
    const mid = (lo + hi) * 0.5;
    const p = quadPoint(x0, y0, cx, cy, x2, y2, mid);
    const d = Math.hypot(p.x - x2, p.y - y2);
    if (d > distFromEnd) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  const t = (lo + hi) * 0.5;
  const pt = quadPoint(x0, y0, cx, cy, x2, y2, t);
  // Derivative of quadratic Bézier: B'(t) = 2(1-t)(P1 - P0) + 2t(P2 - P1)
  const dtx = 2 * (1 - t) * (cx - x0) + 2 * t * (x2 - cx);
  const dty = 2 * (1 - t) * (cy - y0) + 2 * t * (y2 - cy);
  return { x: pt.x, y: pt.y, angle: Math.atan2(dty, dtx) };
}

const MINIMAP_PREF_KEY = "soundweave_graph_show_minimap";

export const GraphLabView: React.FC<GraphLabViewProps> = ({
  filters,
  activeDataset,
  spotifyStatus,
  scopeMode,
  onChangeScopeMode,
  useDatasetLatest12m,
  onChangeUseDatasetLatest12m,
  isActive,
  cacheEpoch,
  onInspect,
  onGoToEnrichment,
}) => {
  const [nodeType, setNodeType] = useState<"artist" | "track" | "genre">("artist");
  const [edgeMode, setEdgeMode] = useState<"genre" | "transition" | "era">("genre");
  const [liveEdgeMode, setLiveEdgeMode] = useState<"genre" | "era">("genre");
  const [intentMode, setIntentMode] = useState<GraphIntentMode>("deliberate");
  const [colorBy, setColorBy] = useState<"community" | "genre">("community");
  const [topN, setTopN] = useState<number>(75);
  const [minPlays, setMinPlays] = useState<number>(5);
  const [minEdgeWeight, setMinEdgeWeight] = useState<number>(0.14);
  const [sessionGapMinutes, setSessionGapMinutes] = useState<number>(30);
  const [searchTerm, setSearchTerm] = useState<string>("");

  // Timeline year scrubber & playback (Static Export mode)
  const [availableYears, setAvailableYears] = useState<number[]>([]);
  const [playbackYear, setPlaybackYear] = useState<number | null>(null);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);

  // Graph data & loading state
  const [graphData, setGraphData] = useState<GraphResponse | null>(null);
  const [liveRefreshNonce, setLiveRefreshNonce] = useState<number>(0);
  const [loading, setLoading] = useState<boolean>(true);
  const [graphError, setGraphError] = useState<string | null>(null);
  const [graphRetryNonce, setGraphRetryNonce] = useState<number>(0);

  // Navigation & Focus View state
  const [viewMode, setViewMode] = useState<ViewMode>("full");
  const [focusedNodeId, setFocusedNodeId] = useState<string | null>(null);
  const [activeClusterId, setActiveClusterId] = useState<number | null>(null);
  const [trail, setTrail] = useState<string[]>([]);
  const [trailIndex, setTrailIndex] = useState<number>(-1);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>("connections");

  // Interactive hover & UI popover state
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [hoveredEdge, setHoveredEdge] = useState<HoveredEdgeInfo | null>(null);
  const [showTuningPopover, setShowTuningPopover] = useState<boolean>(false);
  const [showClusterMenu, setShowClusterMenu] = useState<boolean>(false);
  const [deckCollapsed, setDeckCollapsed] = useState<boolean>(false);
  const [audioPillExpanded, setAudioPillExpanded] = useState<boolean>(false);
  const [audioPillHovered, setAudioPillHovered] = useState<boolean>(false);
  const [showMinimap, setShowMinimap] = useState<boolean>(() => {
    try {
      const saved = window.localStorage.getItem(MINIMAP_PREF_KEY);
      return saved === null ? true : saved === "true";
    } catch {
      return true;
    }
  });

  // Entity telemetry for Timeline & Info tabs
  const [entityDetail, setEntityDetail] = useState<EntityDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState<boolean>(false);
  const [timelineSliceState, setTimelineSliceState] = useState<TimelineSliceState>(
    EMPTY_TIMELINE_SLICE_STATE
  );

  const resolved = useResolvedScope(
    filters,
    activeDataset,
    spotifyStatus,
    scopeMode,
    useDatasetLatest12m
  );
  const { showLiveSpotify, showEmptyLast12mFallback, effectiveStaticFilters } = resolved;
  const activeEdgeMode: GraphEdgeMode = showLiveSpotify ? liveEdgeMode : edgeMode;
  const setActiveEdgeMode = (m: "genre" | "transition" | "era") => {
    if (showLiveSpotify) {
      if (m === "genre" || m === "era") setLiveEdgeMode(m);
    } else {
      setEdgeMode(m);
    }
  };
  const isDirected = Boolean(!showLiveSpotify && (graphData?.directed || activeEdgeMode === "transition"));

  // Canvas & simulation refs
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const minimapRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const simRef = useRef<Simulation<SimNode, SimLink> | null>(null);
  const nodesRef = useRef<SimNode[]>([]);
  const linksRef = useRef<SimLink[]>([]);
  const spotlightRef = useRef<SpotlightNode[]>([]);
  const crossLinksRef = useRef<CrossLinkGeom[]>([]);
  const transformRef = useRef<{ x: number; y: number; k: number }>({ x: 0, y: 0, k: 0.82 });
  const animRafRef = useRef<number | null>(null);
  const pulseRafRef = useRef<number | null>(null);
  const audioWaveTimeRef = useRef<number>(0);
  const focusProgressRef = useRef<number>(1);
  const fullFadeRef = useRef<number>(1);
  const dragStateRef = useRef<{
    mode: "none" | "pan" | "node";
    node: SimNode | null;
    startX: number;
    startY: number;
    moved: boolean;
  }>({ mode: "none", node: null, startX: 0, startY: 0, moved: false });

  const lastKeyRef = useRef<string>("");

  const toggleMinimap = useCallback(() => {
    setShowMinimap((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(MINIMAP_PREF_KEY, String(next));
      } catch {
        // ignore storage restrictions
      }
      return next;
    });
  }, []);

  // Navigation actions
  const focusNode = useCallback(
    (id: string) => {
      setViewMode("focus");
      setFocusedNodeId(id);
      setActiveClusterId(null);
      setShowClusterMenu(false);
      setShowTuningPopover(false);
      setHoveredEdge(null);
      setTrail((prev) => {
        if (prev[trailIndex] === id) return prev;
        const next = [...prev.slice(0, trailIndex + 1), id];
        setTrailIndex(next.length - 1);
        return next;
      });
    },
    [trailIndex]
  );

  const goBack = useCallback(() => {
    if (trailIndex > 0) {
      const nextIdx = trailIndex - 1;
      setTrailIndex(nextIdx);
      setFocusedNodeId(trail[nextIdx]);
      setViewMode("focus");
      setActiveClusterId(null);
    } else {
      setViewMode("full");
      setFocusedNodeId(null);
    }
  }, [trail, trailIndex]);

  const goForward = useCallback(() => {
    if (trailIndex >= 0 && trailIndex < trail.length - 1) {
      const nextIdx = trailIndex + 1;
      setTrailIndex(nextIdx);
      setFocusedNodeId(trail[nextIdx]);
      setViewMode("focus");
      setActiveClusterId(null);
    }
  }, [trail, trailIndex]);

  const jumpToTrailIndex = useCallback(
    (idx: number) => {
      if (idx < 0 || idx >= trail.length) return;
      setTrailIndex(idx);
      setFocusedNodeId(trail[idx]);
      setViewMode("focus");
      setActiveClusterId(null);
    },
    [trail]
  );

  const focusCluster = useCallback((clusterId: number | null) => {
    if (clusterId === null) {
      setActiveClusterId(null);
      setViewMode("full");
      return;
    }
    setActiveClusterId(clusterId);
    setFocusedNodeId(null);
    setViewMode("cluster");
  }, []);

  const returnToFullGraph = useCallback(() => {
    setViewMode("full");
    setFocusedNodeId(null);
    setActiveClusterId(null);
    setHoveredEdge(null);
  }, []);

  // Pause animated year playback when tab is hidden
  useEffect(() => {
    if (!isActive && isPlaying) {
      setIsPlaying(false);
    }
  }, [isActive, isPlaying]);

  // Keyboard shortcuts (Escape exits Focus View/popovers; Alt+Left/Right walks Trail)
  useEffect(() => {
    if (!isActive) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable);
      if (e.key === "Escape") {
        if (document.body.dataset.modalOpen === "true") return;
        if (showTuningPopover || showClusterMenu || audioPillExpanded) {
          setShowTuningPopover(false);
          setShowClusterMenu(false);
          setAudioPillExpanded(false);
        } else if (viewMode !== "full") {
          returnToFullGraph();
        }
        return;
      }
      if (!inInput && e.altKey && e.key === "ArrowLeft") {
        e.preventDefault();
        goBack();
      } else if (!inInput && e.altKey && e.key === "ArrowRight") {
        e.preventDefault();
        goForward();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isActive, showTuningPopover, showClusterMenu, audioPillExpanded, viewMode, returnToFullGraph, goBack, goForward]);

  // Fetch graph data (debounced lightly when dragging sliders)
  useEffect(() => {
    if (!isActive || showEmptyLast12mFallback) return;

    if (showLiveSpotify) {
      const reqKey = JSON.stringify({
        mode: "live",
        nodeType,
        edgeMode: activeEdgeMode,
        topN,
        minEdgeWeight,
        sessionGapMinutes,
        cacheEpoch,
        liveRefreshNonce,
        graphRetryNonce,
      });
      if (lastKeyRef.current === reqKey) return;

      let active = true;
      const timer = setTimeout(() => {
        setLoading(true);
        setGraphError(null);
        api
          .getSpotifyLiveGraph({
            nodeType,
            edgeMode: liveEdgeMode,
            topN,
            minEdgeWeight,
            sessionGapMinutes,
            refresh: liveRefreshNonce > 0,
          })
          .then((res) => {
            if (!active) return;
            lastKeyRef.current = reqKey;
            setGraphData(res);
            setFocusedNodeId((prev) => {
              if (prev && res.nodes.some((n) => n.id === prev)) return prev;
              setViewMode("full");
              setTrail([]);
              setTrailIndex(-1);
              return null;
            });
            setActiveClusterId(null);
          })
          .catch((err: unknown) => {
            if (active) setGraphError(err instanceof Error ? err.message : "Unable to load live relationship graph.");
          })
          .finally(() => {
            if (active) setLoading(false);
          });
      }, 150);
      return () => {
        active = false;
        clearTimeout(timer);
      };
    }

    if (!effectiveStaticFilters) return;

    const overrideStart = playbackYear ? `${playbackYear}-01-01` : undefined;
    const overrideEnd = playbackYear ? `${playbackYear}-12-31` : undefined;
    const resolvedMinPlays = playbackYear ? Math.max(2, Math.floor(minPlays / 2)) : minPlays;
    const reqKey = JSON.stringify({
      mode: "static",
      effectiveStaticFilters,
      nodeType,
      edgeMode: activeEdgeMode,
      intentMode: activeEdgeMode === "transition" ? intentMode : "none",
      topN,
      minPlays: resolvedMinPlays,
      minEdgeWeight,
      sessionGapMinutes,
      overrideStart,
      overrideEnd,
      cacheEpoch,
      graphRetryNonce,
    });
    if (lastKeyRef.current === reqKey) return;

    let active = true;
    const timer = setTimeout(() => {
      setLoading(true);
      setGraphError(null);
      api
        .getGraph(effectiveStaticFilters, {
          nodeType,
          edgeMode: activeEdgeMode,
          intentMode,
          topN,
          minPlays: resolvedMinPlays,
          minEdgeWeight,
          sessionGapMinutes,
          overrideStartDate: overrideStart,
          overrideEndDate: overrideEnd,
        })
        .then((res) => {
          if (!active) return;
          lastKeyRef.current = reqKey;
          setGraphData(res);
          if (res.available_years.length > 0) {
            setAvailableYears(res.available_years);
          }
          setFocusedNodeId((prev) => {
            if (prev && res.nodes.some((n) => n.id === prev)) return prev;
            setViewMode("full");
            setTrail([]);
            setTrailIndex(-1);
            return null;
          });
          setActiveClusterId(null);
        })
        .catch((err: unknown) => {
          if (active) setGraphError(err instanceof Error ? err.message : "Unable to load relationship graph.");
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    }, 180);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [
    effectiveStaticFilters,
    showLiveSpotify,
    showEmptyLast12mFallback,
    nodeType,
    activeEdgeMode,
    liveEdgeMode,
    intentMode,
    topN,
    minPlays,
    minEdgeWeight,
    sessionGapMinutes,
    playbackYear,
    isActive,
    cacheEpoch,
    liveRefreshNonce,
    graphRetryNonce,
  ]);

  // Animated year-by-year playback loop
  useEffect(() => {
    if (!isPlaying || availableYears.length === 0) return;
    const interval = setInterval(() => {
      setPlaybackYear((cur) => {
        if (cur === null) return availableYears[0];
        const idx = availableYears.indexOf(cur);
        if (idx === -1 || idx >= availableYears.length - 1) {
          setIsPlaying(false);
          return availableYears[availableYears.length - 1];
        }
        return availableYears[idx + 1];
      });
    }, 2400);
    return () => clearInterval(interval);
  }, [isPlaying, availableYears]);

  // Adjacency & node lookups
  const adjacency = useMemo(() => {
    const map = new Map<string, { neighborId: string; weight: number; raw_count: number; context: string }[]>();
    for (const e of graphData?.edges || []) {
      if (!map.has(e.source)) map.set(e.source, []);
      if (!map.has(e.target)) map.set(e.target, []);
      map.get(e.source)!.push({ neighborId: e.target, weight: e.weight, raw_count: e.raw_count, context: e.context });
      map.get(e.target)!.push({ neighborId: e.source, weight: e.weight, raw_count: e.raw_count, context: e.context });
    }
    for (const list of map.values()) {
      list.sort((a, b) => b.weight - a.weight);
    }
    return map;
  }, [graphData]);

  const nodeById = useMemo(() => {
    const map = new Map<string, GraphNode>();
    for (const n of graphData?.nodes || []) map.set(n.id, n);
    return map;
  }, [graphData]);

  const searchMatches = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return new Set<string>();
    const set = new Set<string>();
    for (const n of graphData?.nodes || []) {
      if (n.label.toLowerCase().includes(q) || n.sublabel.toLowerCase().includes(q)) {
        set.add(n.id);
      }
    }
    return set;
  }, [searchTerm, graphData]);

  const focusedNode = focusedNodeId ? nodeById.get(focusedNodeId) || null : null;
  const focusedNeighbors = focusedNodeId ? adjacency.get(focusedNodeId) || [] : [];
  const mutualEdgeSet = useMemo(
    () => (isDirected ? buildMutualEdgeSet(graphData?.edges || []) : new Set<string>()),
    [isDirected, graphData]
  );
  const directedPartition = useMemo(
    () =>
      isDirected && focusedNodeId
        ? partitionDirectedNeighbors(focusedNodeId, graphData?.edges || [], 6)
        : null,
    [isDirected, focusedNodeId, graphData]
  );
  const hoveredNode = hoveredNodeId ? nodeById.get(hoveredNodeId) || null : null;

  const hoverAudio = useHoverAudioPreview({
    hoveredNode,
    focusedNode,
    nodeType,
    datasetId: activeDataset?.id,
    isActive,
    keepAlive: audioPillExpanded || audioPillHovered,
  });
  const playingNodeId =
    hoverAudio.previewState.status === "playing" ? hoverAudio.previewState.nodeId : null;

  useEffect(() => {
    if (hoverAudio.previewState.status === "idle") {
      setAudioPillExpanded(false);
    }
  }, [hoverAudio.previewState.status]);

  // Load entity detail telemetry lazily when Timeline or Info tab is active
  useEffect(() => {
    if (!focusedNodeId || !effectiveStaticFilters || (inspectorTab !== "timeline" && inspectorTab !== "info")) {
      if (!effectiveStaticFilters) {
        setEntityDetail(null);
        setDetailLoading(false);
      }
      return;
    }
    let active = true;
    setDetailLoading(true);
    api
      .getEntityDetail(effectiveStaticFilters, nodeType, focusedNodeId)
      .then((res) => {
        if (active) setEntityDetail(res);
      })
      .catch(() => {
        if (active) setEntityDetail(null);
      })
      .finally(() => {
        if (active) setDetailLoading(false);
      });
    return () => {
      active = false;
    };
  }, [focusedNodeId, inspectorTab, effectiveStaticFilters, nodeType, cacheEpoch]);

  useEffect(() => {
    setTimelineSliceState(resetTimelineSlice());
    if (!focusedNodeId) {
      setEntityDetail(null);
    }
  }, [focusedNodeId, nodeType, effectiveStaticFilters]);

  const {
    buckets: inspectorBuckets,
    granularity: inspectorGranularity,
    activeFilter: inspectorActiveFilter,
    isSliceLoading: inspectorSliceLoading,
    metrics: inspectorMetrics,
  } = useEntityTimelineSlice({
    entityType: focusedNodeId && effectiveStaticFilters ? nodeType : null,
    entityKey: focusedNodeId && effectiveStaticFilters ? focusedNodeId : null,
    filters: effectiveStaticFilters ?? {
      datasetId: 0,
      startDate: "",
      endDate: "",
      minSeconds: 30,
      includeSkipped: false,
      shuffleMode: "all",
      mediaTypes: ["music"],
      broadGenre: "",
    },
    detail: entityDetail,
    sliceState: timelineSliceState,
    cacheEpoch,
  });

  const drawRef = useRef<() => void>(() => {});
  const drawMinimapRef = useRef<() => void>(() => {});
  const imgCacheRef = useGraphImageCache(graphData?.nodes, () => drawRef.current());

  // Interruptible in-place hover scale, press feedback, and spotlight dim (zero idle CPU)
  const hoverProgressRef = useRef<Map<string, number>>(new Map());
  const pressProgressRef = useRef<Map<string, number>>(new Map());
  const pressedNodeIdRef = useRef<string | null>(null);
  const hoveredNodeIdRef = useRef<string | null>(null);
  const lastHoveredNodeIdRef = useRef<string | null>(null);
  const spotlightDimRef = useRef(0);
  const interactRafRef = useRef<number | null>(null);

  const startInteractLoop = useCallback(() => {
    if (interactRafRef.current !== null) return;
    let lastTs = performance.now();
    const step = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;
      let dirty = false;

      const curHover = hoveredNodeIdRef.current;
      const curPress = pressedNodeIdRef.current;

      // 1. Per-node hover progress (asymmetric: ~145ms enter, ~115ms exit)
      const hMap = hoverProgressRef.current;
      if (curHover && !hMap.has(curHover)) hMap.set(curHover, 0);
      for (const [id, val] of Array.from(hMap.entries())) {
        const target = id === curHover ? 1 : 0;
        const tau = target > val ? 0.048 : 0.038;
        const next = val + (target - val) * (1 - Math.exp(-dt / tau));
        if (Math.abs(target - next) < 0.004) {
          if (target === 0) hMap.delete(id);
          else hMap.set(id, 1);
        } else {
          hMap.set(id, next);
          dirty = true;
        }
      }

      // 2. Per-node press feedback (~95ms press down, ~110ms release)
      const pMap = pressProgressRef.current;
      if (curPress && !pMap.has(curPress)) pMap.set(curPress, 0);
      for (const [id, val] of Array.from(pMap.entries())) {
        const target = id === curPress ? 1 : 0;
        const tau = target > val ? 0.032 : 0.036;
        const next = val + (target - val) * (1 - Math.exp(-dt / tau));
        if (Math.abs(target - next) < 0.004) {
          if (target === 0) pMap.delete(id);
          else pMap.set(id, 1);
        } else {
          pMap.set(id, next);
          dirty = true;
        }
      }

      // 3. Full Graph spotlight dim (asymmetric: ~145ms enter, ~110ms exit)
      const dimTarget = curHover ? 1 : 0;
      const dimCur = spotlightDimRef.current;
      const dimTau = dimTarget > dimCur ? 0.048 : 0.036;
      const dimNext = dimCur + (dimTarget - dimCur) * (1 - Math.exp(-dt / dimTau));
      if (Math.abs(dimTarget - dimNext) < 0.004) {
        spotlightDimRef.current = dimTarget;
        if (dimTarget === 0) lastHoveredNodeIdRef.current = null;
      } else {
        spotlightDimRef.current = dimNext;
        dirty = true;
      }

      drawRef.current();
      if (dirty) {
        interactRafRef.current = requestAnimationFrame(step);
      } else {
        interactRafRef.current = null;
      }
    };
    interactRafRef.current = requestAnimationFrame(step);
  }, []);

  useEffect(() => {
    hoveredNodeIdRef.current = hoveredNodeId;
    if (hoveredNodeId) lastHoveredNodeIdRef.current = hoveredNodeId;
    startInteractLoop();
  }, [hoveredNodeId, startInteractLoop]);

  useEffect(() => {
    return () => {
      if (interactRafRef.current !== null) {
        cancelAnimationFrame(interactRafRef.current);
        interactRafRef.current = null;
      }
    };
  }, []);

  // Lightweight audio ripple animation ONLY while a hover preview is actively playing
  useEffect(() => {
    const prefersReduced =
      typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!playingNodeId || prefersReduced) {
      if (pulseRafRef.current !== null) {
        cancelAnimationFrame(pulseRafRef.current);
        pulseRafRef.current = null;
      }
      audioWaveTimeRef.current = 0;
      drawRef.current();
      return;
    }
    const start = performance.now();
    const tick = (now: number) => {
      audioWaveTimeRef.current = (now - start) / 1000;
      drawRef.current();
      pulseRafRef.current = requestAnimationFrame(tick);
    };
    pulseRafRef.current = requestAnimationFrame(tick);
    return () => {
      if (pulseRafRef.current !== null) {
        cancelAnimationFrame(pulseRafRef.current);
        pulseRafRef.current = null;
      }
    };
  }, [playingNodeId]);

  const cancelAnim = useCallback(() => {
    if (animRafRef.current !== null) {
      cancelAnimationFrame(animRafRef.current);
      animRafRef.current = null;
    }
  }, []);

  const animateCameraTo = useCallback(
    (target: { x: number; y: number; k: number }, duration = 360, fadeFullIn = false) => {
      cancelAnim();
      const prefersReduced =
        typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      if (prefersReduced || duration <= 0) {
        transformRef.current = { ...target };
        fullFadeRef.current = 1;
        drawRef.current();
        return;
      }
      const from = { ...transformRef.current };
      const startTime = performance.now();
      if (fadeFullIn) fullFadeRef.current = 0.2;

      const step = (now: number) => {
        const raw = Math.min(1, (now - startTime) / duration);
        const ease = easeOutCubic(raw);
        transformRef.current = {
          x: from.x + (target.x - from.x) * ease,
          y: from.y + (target.y - from.y) * ease,
          k: from.k + (target.k - from.k) * ease,
        };
        if (fadeFullIn) {
          fullFadeRef.current = 0.2 + 0.8 * ease;
        }
        drawRef.current();
        if (raw < 1) {
          animRafRef.current = requestAnimationFrame(step);
        } else {
          fullFadeRef.current = 1;
          animRafRef.current = null;
        }
      };
      animRafRef.current = requestAnimationFrame(step);
    },
    [cancelAnim]
  );

  // Smoothly animate into Focus View (from Full Graph or via Edge Traversal)
  useEffect(() => {
    if (viewMode !== "focus" || !focusedNode || !graphData) {
      const wasFocused = spotlightRef.current.length > 0;
      spotlightRef.current = [];
      crossLinksRef.current = [];
      if (wasFocused && viewMode === "full") {
        animateCameraTo({ x: 0, y: 0, k: 0.82 }, 360, true);
      }
      return;
    }

    cancelAnim();
    setDeckCollapsed(false);

    const prevSpotlight = spotlightRef.current;
    const isEdgeTraversal = prevSpotlight.length > 0;
    const startMap = new Map<string, { x: number; y: number; r: number }>();

    if (isEdgeTraversal) {
      for (const s of prevSpotlight) {
        startMap.set(s.node.id, { x: s.x, y: s.y, r: s.radius });
      }
    } else {
      for (const n of nodesRef.current) {
        startMap.set(n.id, { x: n.x, y: n.y, r: n.radius });
      }
    }

    const focusOrigin = startMap.get(focusedNode.id) ?? { x: 0, y: 0, r: 22 };
    const nbrs = focusedNeighbors.slice(0, 12);

    interface TweenItem {
      ref: SpotlightNode;
      sx: number;
      sy: number;
      sr: number;
      tx: number;
      ty: number;
      tr: number;
      side: number;
    }

    const targetCenter: SpotlightNode = {
      node: focusedNode,
      x: focusOrigin.x,
      y: focusOrigin.y,
      radius: focusOrigin.r,
      isFocus: true,
    };

    const list: SpotlightNode[] = [targetCenter];
    const tweens: TweenItem[] = [
      {
        ref: targetCenter,
        sx: focusOrigin.x,
        sy: focusOrigin.y,
        sr: focusOrigin.r,
        tx: 0,
        ty: 0,
        tr: 42,
        side: 0,
      },
    ];
    const byId = new Map<string, SpotlightNode>();

    if (isDirected && directedPartition) {
      const placeWing = (items: DirectedNeighborItem[], side: -1 | 1) => {
        const total = items.length;
        items.forEach((nb, rankOnSide) => {
          const target = nodeById.get(nb.nodeId);
          if (!target) return;
          const spreadY = total <= 1 ? 0 : (rankOnSide / (total - 1) - 0.5) * 280;
          const distX = 215 + (1 - Math.min(1, nb.weight)) * 100 + (rankOnSide % 2) * 26;
          const tx = side * distX;
          const ty = spreadY;
          const tr = 18 + Math.min(1, nb.weight) * 11;

          const existing = startMap.get(target.id);
          const sx = existing ? existing.x : focusOrigin.x + side * 42;
          const sy = existing ? existing.y : focusOrigin.y + spreadY * 0.25;
          const sr = existing ? existing.r : 6;

          const item: SpotlightNode = {
            node: target,
            x: sx,
            y: sy,
            radius: sr,
            isFocus: false,
            edgeWeight: nb.weight,
            edgeContext: nb.context,
            direction: nb.direction,
            mutual: nb.mutual,
            reverseContext: nb.reverse?.context,
            ctrlX: (targetCenter.x + sx) / 2,
            ctrlY: (targetCenter.y + sy) / 2,
          };
          list.push(item);
          byId.set(target.id, item);
          tweens.push({ ref: item, sx, sy, sr, tx, ty, tr, side });
        });
      };
      placeWing(directedPartition.leftWing, -1);
      placeWing(directedPartition.rightWing, 1);
    } else {
      nbrs.forEach((nb, idx) => {
        const target = nodeById.get(nb.neighborId);
        if (!target) return;
        const side = idx % 2 === 0 ? 1 : -1;
        const rankOnSide = Math.floor(idx / 2);
        const totalOnSide = Math.ceil(nbrs.length / 2);
        const spreadY = totalOnSide <= 1 ? 0 : (rankOnSide / (totalOnSide - 1) - 0.5) * 280;
        const distX = 205 + (1 - Math.min(1, nb.weight)) * 105 + (rankOnSide % 2) * 28;
        const tx = side * distX;
        const ty = spreadY;
        const tr = 18 + Math.min(1, nb.weight) * 11;

        const existing = startMap.get(target.id);
        const sx = existing ? existing.x : focusOrigin.x + side * 42;
        const sy = existing ? existing.y : focusOrigin.y + spreadY * 0.25;
        const sr = existing ? existing.r : 6;

        const item: SpotlightNode = {
          node: target,
          x: sx,
          y: sy,
          radius: sr,
          isFocus: false,
          edgeWeight: nb.weight,
          edgeContext: nb.context,
          ctrlX: (targetCenter.x + sx) / 2,
          ctrlY: (targetCenter.y + sy) / 2,
        };
        list.push(item);
        byId.set(target.id, item);
        tweens.push({ ref: item, sx, sy, sr, tx, ty, tr, side });
      });
    }

    const crosses: CrossLinkGeom[] = [];
    for (const e of graphData.edges) {
      if (e.source === focusedNode.id || e.target === focusedNode.id) continue;
      const a = byId.get(e.source);
      const b = byId.get(e.target);
      if (a && b) {
        crosses.push({ source: a, target: b, weight: e.weight, context: e.context });
      }
    }

    spotlightRef.current = list;
    crossLinksRef.current = crosses;

    const fromCam = { ...transformRef.current };
    const toCam = { x: 0, y: 0, k: 0.88 };
    const prefersReduced =
      typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (prefersReduced) {
      focusProgressRef.current = 1;
      transformRef.current = { ...toCam };
      for (const tw of tweens) {
        tw.ref.x = tw.tx;
        tw.ref.y = tw.ty;
        tw.ref.radius = tw.tr;
        if (!tw.ref.isFocus) {
          tw.ref.ctrlX = targetCenter.x + (tw.ref.x - targetCenter.x) * 0.48;
          tw.ref.ctrlY = targetCenter.y + (tw.ref.y - targetCenter.y) * 0.25 + tw.side * -24;
        }
      }
      drawRef.current();
      return () => cancelAnim();
    }
    const duration = isEdgeTraversal ? 380 : 400;
    const startTime = performance.now();
    focusProgressRef.current = 0;

    const tick = (now: number) => {
      const raw = Math.min(1, (now - startTime) / duration);
      const ease = easeOutCubic(raw);
      focusProgressRef.current = ease;

      transformRef.current = {
        x: fromCam.x + (toCam.x - fromCam.x) * ease,
        y: fromCam.y + (toCam.y - fromCam.y) * ease,
        k: fromCam.k + (toCam.k - fromCam.k) * ease,
      };

      for (const tw of tweens) {
        tw.ref.x = tw.sx + (tw.tx - tw.sx) * ease;
        tw.ref.y = tw.sy + (tw.ty - tw.sy) * ease;
        tw.ref.radius = tw.sr + (tw.tr - tw.sr) * ease;
        if (!tw.ref.isFocus) {
          tw.ref.ctrlX = targetCenter.x + (tw.ref.x - targetCenter.x) * 0.48;
          tw.ref.ctrlY = targetCenter.y + (tw.ref.y - targetCenter.y) * 0.25 + tw.side * -24 * ease;
        }
      }

      drawRef.current();
      if (raw < 1) {
        animRafRef.current = requestAnimationFrame(tick);
      } else {
        focusProgressRef.current = 1;
        animRafRef.current = null;
      }
    };

    animRafRef.current = requestAnimationFrame(tick);
    return () => cancelAnim();
  }, [viewMode, focusedNode, focusedNeighbors, isDirected, directedPartition, nodeById, graphData, cancelAnim, animateCameraTo]);

  // Smoothly zoom camera to cluster bounding box in Cluster Focus
  useEffect(() => {
    if (viewMode !== "cluster" || activeClusterId === null) return;
    const members = nodesRef.current.filter((n) => n.community === activeClusterId);
    if (members.length === 0) return;
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const m of members) {
      if (m.x < minX) minX = m.x;
      if (m.x > maxX) maxX = m.x;
      if (m.y < minY) minY = m.y;
      if (m.y > maxY) maxY = m.y;
    }
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    const span = Math.max(150, maxX - minX, maxY - minY);
    const k = Math.max(0.72, Math.min(1.8, 420 / span));
    animateCameraTo({ x: -cx * k, y: -cy * k, k }, 380);
  }, [viewMode, activeClusterId, animateCameraTo]);

  // Draw PiP Minimap
  const drawMinimap = useCallback(() => {
    const canvas = minimapRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    const w = 148;
    const h = 96;
    if (canvas.width !== Math.floor(w * dpr)) {
      canvas.width = Math.floor(w * dpr);
      canvas.height = Math.floor(h * dpr);
    }

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, w, h);

    const nodes = nodesRef.current;
    if (nodes.length === 0) {
      ctx.restore();
      return;
    }

    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const n of nodes) {
      if (n.x < minX) minX = n.x;
      if (n.x > maxX) maxX = n.x;
      if (n.y < minY) minY = n.y;
      if (n.y > maxY) maxY = n.y;
    }
    const pad = 10;
    const scale = Math.min((w - pad * 2) / Math.max(1, maxX - minX), (h - pad * 2) / Math.max(1, maxY - minY));
    const ox = w / 2 - ((minX + maxX) / 2) * scale;
    const oy = h / 2 - ((minY + maxY) / 2) * scale;

    const focusNbrSet = new Set<string>();
    if (focusedNodeId) {
      focusNbrSet.add(focusedNodeId);
      for (const nb of adjacency.get(focusedNodeId) || []) focusNbrSet.add(nb.neighborId);
    }

    ctx.lineWidth = 0.7;
    for (const link of linksRef.current) {
      const s = link.source as SimNode;
      const t = link.target as SimNode;
      const hot =
        (focusedNodeId && (s.id === focusedNodeId || t.id === focusedNodeId)) ||
        (activeClusterId !== null && s.community === activeClusterId && t.community === activeClusterId);
      ctx.strokeStyle = hot ? "rgba(52, 199, 123, 0.8)" : "rgba(186, 179, 168, 0.16)";
      ctx.beginPath();
      ctx.moveTo(s.x * scale + ox, s.y * scale + oy);
      ctx.lineTo(t.x * scale + ox, t.y * scale + oy);
      ctx.stroke();
    }

    for (const n of nodes) {
      const isFocus = n.id === focusedNodeId;
      const isHighlight = focusNbrSet.has(n.id) || (activeClusterId !== null && n.community === activeClusterId);
      ctx.beginPath();
      ctx.arc(n.x * scale + ox, n.y * scale + oy, isFocus ? 3.8 : isHighlight ? 2.4 : 1.5, 0, Math.PI * 2);
      ctx.fillStyle = isFocus ? "#f5f1ea" : isHighlight ? "#34c77b" : "rgba(186, 179, 168, 0.34)";
      ctx.fill();
    }

    ctx.restore();
  }, [adjacency, activeClusterId, focusedNodeId]);

  drawMinimapRef.current = drawMinimap;

  // Main canvas render
  const drawCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    const width = canvas.width / dpr;
    const height = canvas.height / dpr;

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, width, height);

    // Subtle warm studio dot grid in screen space
    ctx.fillStyle = "rgba(245, 241, 234, 0.055)";
    const gridStep = 36;
    for (let gx = ((transformRef.current.x % gridStep) + gridStep) % gridStep; gx < width; gx += gridStep) {
      for (let gy = ((transformRef.current.y % gridStep) + gridStep) % gridStep; gy < height; gy += gridStep) {
        ctx.fillRect(gx, gy, 1.2, 1.2);
      }
    }

    const { x: tx, y: ty, k } = transformRef.current;
    ctx.translate(width / 2 + tx, height / 2 + ty);
    ctx.scale(k, k);

    // ── FOCUS VIEW (Curved Wings + Midpoint Edge Pills + Subtle Dashed Neighbor Cross-Links) ──
    if (viewMode === "focus" && focusedNode && spotlightRef.current.length > 0) {
      const center = spotlightRef.current[0];
      const wings = spotlightRef.current.slice(1);
      const animP = focusProgressRef.current;
      const pillAlpha = Math.max(0, Math.min(1, (animP - 0.25) / 0.75));

      // Ambient spotlight halo
      ctx.save();
      ctx.globalAlpha = animP;
      const glow = ctx.createRadialGradient(center.x, center.y, 12, center.x, center.y, 270);
      glow.addColorStop(0, `${getNodeRingColor(center.node, colorBy)}24`);
      glow.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(center.x, center.y, 270, 0, Math.PI * 2);
      ctx.fill();

      // Flow Wings directional headers when in directed Transitions mode
      if (isDirected && pillAlpha > 0.05) {
        ctx.globalAlpha = pillAlpha * 0.8;
        ctx.font = `600 ${10.5 / Math.pow(k, 0.25)}px Inter, sans-serif`;
        ctx.fillStyle = "#968e83";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        const hasLeft = wings.some((w) => w.direction === "inbound");
        const hasRight = wings.some((w) => w.direction === "outbound");
        if (hasLeft) {
          ctx.fillText("PLAYED BEFORE →", -250, -182);
        }
        if (hasRight) {
          ctx.fillText("→ CHOSE NEXT", 250, -182);
        }
      }
      ctx.restore();

      // 1. Subtle dashed Neighbor Cross-Links (pill-free until hovered)
      for (const cl of crossLinksRef.current) {
        const isClHot =
          hoveredEdge &&
          hoveredEdge.isCrossLink &&
          ((hoveredEdge.sourceId === cl.source.node.id && hoveredEdge.targetId === cl.target.node.id) ||
            (hoveredEdge.targetId === cl.source.node.id && hoveredEdge.sourceId === cl.target.node.id));
        const isNodeHot = hoveredNodeId === cl.source.node.id || hoveredNodeId === cl.target.node.id;
        ctx.save();
        ctx.globalAlpha = pillAlpha;
        ctx.beginPath();
        ctx.moveTo(cl.source.x, cl.source.y);
        ctx.lineTo(cl.target.x, cl.target.y);
        ctx.setLineDash([4, 5]);
        ctx.strokeStyle = isClHot ? "#5fa8d3" : isNodeHot ? "rgba(95, 168, 211, 0.55)" : "rgba(186, 179, 168, 0.22)";
        ctx.lineWidth = (isClHot ? 2.4 : 1.1) / Math.sqrt(k);
        ctx.stroke();
        ctx.restore();
      }

      // 2. Direct curved spokes + clickable midpoint edge pills (matched to focused node color)
      const centerColor = getNodeRingColor(center.node, colorBy);
      for (const sat of wings) {
        const isEdgeHot =
          hoveredEdge &&
          !hoveredEdge.isCrossLink &&
          ((hoveredEdge.sourceId === center.node.id && hoveredEdge.targetId === sat.node.id) ||
            (hoveredEdge.targetId === center.node.id && hoveredEdge.sourceId === sat.node.id));
        const hot = Boolean(isEdgeHot || hoveredNodeId === sat.node.id);
        const cx = sat.ctrlX ?? (center.x + sat.x) / 2;
        const cy = sat.ctrlY ?? (center.y + sat.y) / 2;
        const w = sat.edgeWeight ?? 0.4;

        const satColor = getNodeRingColor(sat.node, colorBy);
        const spokeAlpha = 0.34 + w * 0.3;
        const isInbound = isDirected && sat.direction === "inbound";
        const startX = isInbound ? sat.x : center.x;
        const startY = isInbound ? sat.y : center.y;
        const endX = isInbound ? center.x : sat.x;
        const endY = isInbound ? center.y : sat.y;
        const startCol = isInbound ? satColor : centerColor;
        const endCol = isInbound ? centerColor : satColor;

        ctx.save();
        ctx.globalAlpha = Math.max(0.25, animP);
        ctx.beginPath();
        ctx.moveTo(startX, startY);
        ctx.quadraticCurveTo(cx, cy, endX, endY);
        if (startCol === endCol) {
          ctx.strokeStyle = hot ? startCol : hexToRgba(startCol, spokeAlpha);
        } else {
          const grad = ctx.createLinearGradient(startX, startY, endX, endY);
          grad.addColorStop(0, hot ? startCol : hexToRgba(startCol, spokeAlpha));
          grad.addColorStop(1, hot ? endCol : hexToRgba(endCol, spokeAlpha));
          ctx.strokeStyle = grad;
        }
        ctx.lineWidth = (hot ? 3.4 : 1.4 + w * 2.3) / Math.sqrt(k);
        ctx.stroke();

        // Directional arrowhead seated directly on the quadratic Bézier spoke
        if (isDirected && animP > 0.3) {
          const endRadius = isInbound ? center.radius : sat.radius;
          const arrowTip = findQuadPointAtEndDistance(
            startX,
            startY,
            cx,
            cy,
            endX,
            endY,
            endRadius + 5
          );
          const arrowSize = (hot ? 11 : 8.5) / Math.pow(k, 0.35);
          drawArrowhead(
            ctx,
            arrowTip.x,
            arrowTip.y,
            arrowTip.angle,
            arrowSize,
            hot ? endCol : hexToRgba(endCol, Math.min(0.95, spokeAlpha + 0.25))
          );
        }

        if (pillAlpha > 0.05) {
          ctx.globalAlpha = pillAlpha;
          const mid = quadPoint(center.x, center.y, cx, cy, sat.x, sat.y, 0.52);
          const rawCtx = sat.edgeContext || `${Math.round(w * 100)}%`;
          const prefix = isDirected && sat.mutual ? "⇄ " : "";
          const baseCtx = `${prefix}${rawCtx}`;
          const shortCtx = baseCtx.length > 20 ? `${baseCtx.slice(0, 18)}…` : baseCtx;
          const pillText = hot ? `→ ${sat.node.label.slice(0, 15)}` : shortCtx;

          ctx.font = `${hot ? "700" : "500"} ${10 / Math.pow(k, 0.28)}px Inter, sans-serif`;
          const tw = ctx.measureText(pillText).width;
          const ph = 18;
          const pw = tw + 13;

          ctx.fillStyle = hot ? hexToRgba(centerColor, 0.96) : "rgba(21, 20, 18, 0.94)";
          ctx.strokeStyle = hot ? "#f5f1ea" : hexToRgba(centerColor, 0.45);
          ctx.lineWidth = 1 / Math.sqrt(k);
          ctx.beginPath();
          ctx.roundRect(mid.x - pw / 2, mid.y - ph / 2, pw, ph, 9);
          ctx.fill();
          ctx.stroke();

          ctx.fillStyle = hot ? "#0e0d0c" : "#e8e2d8";
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText(pillText, mid.x, mid.y + 0.5);
        }
        ctx.restore();
      }

      const prefersReducedMotion =
        typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

      // 3. Satellite nodes + Center focused node
      for (const sat of wings) {
        const satColor = getNodeRingColor(sat.node, colorBy);
        const satHp = hoverProgressRef.current.get(sat.node.id) ?? (hoveredNodeId === sat.node.id ? 1 : 0);
        const satPp = pressProgressRef.current.get(sat.node.id) ?? 0;
        const satScale = prefersReducedMotion ? 1 : 1 + 0.07 * satHp - 0.05 * satPp;
        if (playingNodeId === sat.node.id) {
          drawAudioWaveformBubble(ctx, {
            x: sat.x,
            y: sat.y,
            radius: sat.radius * satScale,
            color: satColor,
            timeSec: audioWaveTimeRef.current,
            zoomK: k,
          });
        }
        drawEntityNode(ctx, {
          x: sat.x,
          y: sat.y,
          radius: sat.radius,
          node: sat.node,
          nodeType,
          ringColor: satColor,
          imgCache: imgCacheRef.current,
          isFocused: false,
          isHovered: hoveredNodeId === sat.node.id,
          isSearchHit: searchMatches.has(sat.node.id),
          alpha: 0.98,
          zoomK: k,
          showLabel: true,
          hoverProgress: satHp,
          scale: satScale,
        });
      }

      const centerHp = hoverProgressRef.current.get(center.node.id) ?? (hoveredNodeId === center.node.id ? 1 : 0);
      const centerPp = pressProgressRef.current.get(center.node.id) ?? 0;
      const centerScale = prefersReducedMotion ? 1 : 1 + 0.04 * centerHp - 0.04 * centerPp;

      if (playingNodeId === center.node.id) {
        drawAudioWaveformBubble(ctx, {
          x: center.x,
          y: center.y,
          radius: center.radius * centerScale,
          color: centerColor,
          timeSec: audioWaveTimeRef.current,
          zoomK: k,
          prominent: true,
        });
      }

      drawEntityNode(ctx, {
        x: center.x,
        y: center.y,
        radius: center.radius,
        node: center.node,
        nodeType,
        ringColor: centerColor,
        imgCache: imgCacheRef.current,
        isFocused: true,
        isHovered: hoveredNodeId === center.node.id,
        isSearchHit: false,
        alpha: 1,
        zoomK: k,
        showLabel: true,
        labelMaxChars: 30,
        hoverProgress: centerHp,
        scale: centerScale,
      });

      ctx.restore();
      if (showMinimap) drawMinimapRef.current();
      return;
    }

    // ── FULL GRAPH / CLUSTER FOCUS ──
    const fullAlpha = fullFadeRef.current;
    const hasSearch = searchMatches.size > 0;
    const isCluster = viewMode === "cluster" && activeClusterId !== null;
    const prefersReducedMotion =
      typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const dimFactor = spotlightDimRef.current;
    const activeHoverId = hoveredNodeId ?? (dimFactor > 0.01 ? lastHoveredNodeIdRef.current : null);
    const hoverNbrs = new Set<string>();
    if (activeHoverId) {
      hoverNbrs.add(activeHoverId);
      for (const nb of adjacency.get(activeHoverId) || []) hoverNbrs.add(nb.neighborId);
    }

    for (const link of linksRef.current) {
      const s = link.source as SimNode;
      const t = link.target as SimNode;
      if (s.x === undefined || t.x === undefined) continue;
      if (isCluster && (s.community !== activeClusterId || t.community !== activeClusterId)) continue;

      const isHovEdge =
        hoveredEdge &&
        (isDirected
          ? hoveredEdge.sourceId === s.id && hoveredEdge.targetId === t.id
          : (hoveredEdge.sourceId === s.id && hoveredEdge.targetId === t.id) ||
            (hoveredEdge.targetId === s.id && hoveredEdge.sourceId === t.id));
      const isHoverIncident = Boolean(activeHoverId && (s.id === activeHoverId || t.id === activeHoverId));
      const isSearchDim = hasSearch && !searchMatches.has(s.id) && !searchMatches.has(t.id);
      const baseEdgeAlpha = isSearchDim ? 0.04 : 0.16 + link.weight * 0.3;
      const edgeAlpha = isHovEdge
        ? 0.98
        : isHoverIncident
        ? baseEdgeAlpha + (0.78 - baseEdgeAlpha) * dimFactor
        : activeHoverId
        ? baseEdgeAlpha + (0.04 - baseEdgeAlpha) * dimFactor
        : baseEdgeAlpha;

      const isMutualPair = isDirected && mutualEdgeSet.has(edgePairKey(s.id, t.id));
      const ctrl = isMutualPair ? getMutualControlPoint(s.x, s.y, t.x, t.y) : null;

      ctx.beginPath();
      ctx.moveTo(s.x, s.y);
      if (ctrl) {
        ctx.quadraticCurveTo(ctrl.cx, ctrl.cy, t.x, t.y);
      } else {
        ctx.lineTo(t.x, t.y);
      }
      ctx.globalAlpha = edgeAlpha * fullAlpha;
      const sColor = getNodeRingColor(s, colorBy);
      const tColor = getNodeRingColor(t, colorBy);
      let arrowFill = "rgba(186, 179, 168, 0.92)";
      if (isHovEdge || (isHoverIncident && dimFactor > 0.05)) {
        if (sColor === tColor) {
          ctx.strokeStyle = sColor;
          arrowFill = sColor;
        } else {
          const grad = ctx.createLinearGradient(s.x, s.y, t.x, t.y);
          grad.addColorStop(0, sColor);
          grad.addColorStop(1, tColor);
          ctx.strokeStyle = grad;
          arrowFill = tColor;
        }
      } else {
        ctx.strokeStyle = "rgba(186, 179, 168, 0.85)";
      }
      const baseWidth = 0.8 + link.weight * 1.5;
      const hoverWidth = 1.8 + link.weight * 2;
      ctx.lineWidth =
        (isHovEdge ? 3 : isHoverIncident ? baseWidth + (hoverWidth - baseWidth) * dimFactor : baseWidth) /
        Math.sqrt(k);
      ctx.stroke();

      if (isDirected) {
        const arrowSize = (isHovEdge ? 10.5 : 7 + link.weight * 2.5) / Math.pow(k, 0.35);
        if (ctrl) {
          const arrowTip = findQuadPointAtEndDistance(s.x, s.y, ctrl.cx, ctrl.cy, t.x, t.y, t.radius + 4);
          drawArrowhead(ctx, arrowTip.x, arrowTip.y, arrowTip.angle, arrowSize, arrowFill);
        } else {
          const adx = t.x - s.x;
          const ady = t.y - s.y;
          const adist = Math.hypot(adx, ady) || 1;
          const tipX = t.x - (adx / adist) * (t.radius + 4);
          const tipY = t.y - (ady / adist) * (t.radius + 4);
          drawArrowhead(ctx, tipX, tipY, Math.atan2(ady, adx), arrowSize, arrowFill);
        }
      }
    }
    ctx.globalAlpha = 1;

    for (const node of nodesRef.current) {
      if (isCluster && node.community !== activeClusterId) continue;
      const isHov = node.id === hoveredNodeId;
      const isHit = searchMatches.has(node.id);
      const isSearchDim = hasSearch && !isHit;
      const isHoverDim = Boolean(activeHoverId && !hoverNbrs.has(node.id));
      const baseNodeAlpha = isSearchDim ? 0.16 : 0.98;
      const nodeAlpha = isHoverDim ? baseNodeAlpha + (0.16 - baseNodeAlpha) * dimFactor : baseNodeAlpha;
      const hp = hoverProgressRef.current.get(node.id) ?? (isHov ? 1 : 0);
      const pp = pressProgressRef.current.get(node.id) ?? 0;
      const nodeScale = prefersReducedMotion ? 1 : 1 + 0.07 * hp - 0.05 * pp;
      const showLabel =
        isHov ||
        isHit ||
        isCluster ||
        (hoveredNodeId !== null && hoverNbrs.has(node.id)) ||
        node.radius >= 15 ||
        k >= 1.2;

      const nodeColor = getNodeRingColor(node, colorBy);
      if (playingNodeId === node.id) {
        drawAudioWaveformBubble(ctx, {
          x: node.x,
          y: node.y,
          radius: node.radius * nodeScale,
          color: nodeColor,
          timeSec: audioWaveTimeRef.current,
          zoomK: k,
        });
      }

      drawEntityNode(ctx, {
        x: node.x,
        y: node.y,
        radius: node.radius,
        node,
        nodeType,
        ringColor: nodeColor,
        imgCache: imgCacheRef.current,
        isFocused: false,
        isHovered: isHov,
        isSearchHit: isHit,
        alpha: nodeAlpha * fullAlpha,
        zoomK: k,
        showLabel,
        hoverProgress: hp,
        scale: nodeScale,
      });
    }

    ctx.restore();
    if (isCluster && showMinimap) drawMinimapRef.current();
  }, [
    adjacency,
    activeClusterId,
    colorBy,
    focusedNode,
    hoveredEdge,
    hoveredNodeId,
    imgCacheRef,
    isDirected,
    mutualEdgeSet,
    nodeType,
    playingNodeId,
    searchMatches,
    showMinimap,
    viewMode,
  ]);

  drawRef.current = drawCanvas;

  // Rebuild force simulation when graphData changes
  useEffect(() => {
    if (!graphData) return;
    if (simRef.current) {
      simRef.current.stop();
    }

    const maxPlays = Math.max(1, ...graphData.nodes.map((n) => n.plays));
    const prevPos = new Map<string, { x: number; y: number }>();
    for (const n of nodesRef.current) {
      prevPos.set(n.id, { x: n.x, y: n.y });
    }

    const simNodes: SimNode[] = graphData.nodes.map((n, i) => {
      const old = prevPos.get(n.id);
      const angle = (i / Math.max(1, graphData.nodes.length)) * Math.PI * 2;
      const dist = 150 + (i % 6) * 30;
      return {
        ...n,
        radius: 10.5 + Math.sqrt(n.plays / maxPlays) * 19,
        x: old ? old.x : Math.cos(angle) * dist,
        y: old ? old.y : Math.sin(angle) * dist,
      };
    });

    const simLinks: SimLink[] = graphData.edges.map((e) => ({ ...e }));

    nodesRef.current = simNodes;
    linksRef.current = simLinks;

    const sim = forceSimulation<SimNode>(simNodes)
      .force(
        "link",
        forceLink<SimNode, SimLink>(simLinks)
          .id((d) => d.id)
          .distance((d) => 150 - d.weight * 65)
          .strength((d) => 0.14 + d.weight * 0.5)
      )
      .force("charge", forceManyBody<SimNode>().strength(-270))
      .force("center", forceCenter(0, 0))
      .force("x", forceX<SimNode>(0).strength(0.05))
      .force("y", forceY<SimNode>(0).strength(0.05))
      .force("collide", forceCollide<SimNode>().radius((d) => d.radius + 12))
      .alphaDecay(0.032)
      .on("tick", () => {
        drawRef.current();
      });

    simRef.current = sim;
    drawRef.current();

    return () => {
      sim.stop();
    };
  }, [graphData]);

  useEffect(() => {
    drawCanvas();
  }, [drawCanvas]);

  // High-DPI canvas resize observer
  useEffect(() => {
    if (!isActive) return;
    const container = containerRef.current;
    if (!container) return;
    const resize = () => {
      const canvas = canvasRef.current;
      const el = containerRef.current;
      if (!canvas || !el) return;
      const rect = el.getBoundingClientRect();
      if (rect.width < 10 || rect.height < 10) return;
      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.max(200, Math.round(rect.width * dpr));
      canvas.height = Math.max(200, Math.round(rect.height * dpr));
      canvas.style.width = `${rect.width}px`;
      canvas.style.height = `${rect.height}px`;
      drawRef.current();
    };
    const raf = requestAnimationFrame(resize);
    const ro = new ResizeObserver(resize);
    ro.observe(container);
    window.addEventListener("resize", resize);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      window.removeEventListener("resize", resize);
    };
  }, [isActive, showEmptyLast12mFallback, showLiveSpotify]);

  const screenToWorld = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    const { x: tx, y: ty, k } = transformRef.current;
    return {
      sx,
      sy,
      wx: (sx - rect.width / 2 - tx) / k,
      wy: (sy - rect.height / 2 - ty) / k,
    };
  };

  const hitTestSpotlight = (wx: number, wy: number) => {
    const k = transformRef.current.k;
    for (let i = spotlightRef.current.length - 1; i >= 0; i--) {
      const item = spotlightRef.current[i];
      if (Math.hypot(wx - item.x, wy - item.y) <= item.radius + 6 / Math.sqrt(k)) {
        return { kind: "node" as const, node: item.node };
      }
    }
    const center = spotlightRef.current[0];
    if (!center) return null;
    for (const sat of spotlightRef.current.slice(1)) {
      const cx = sat.ctrlX ?? (center.x + sat.x) / 2;
      const cy = sat.ctrlY ?? (center.y + sat.y) / 2;
      const mid = quadPoint(center.x, center.y, cx, cy, sat.x, sat.y, 0.52);
      const hitPill = Math.abs(wx - mid.x) <= 60 / Math.sqrt(k) && Math.abs(wy - mid.y) <= 13 / Math.sqrt(k);
      if (hitPill) {
        const isInbound = isDirected && sat.direction === "inbound";
        return {
          kind: "edge" as const,
          source: isInbound ? sat.node : center.node,
          target: isInbound ? center.node : sat.node,
          traverseTarget: sat.node,
          weight: sat.edgeWeight ?? 0.5,
          context: sat.edgeContext ?? "",
          mutual: sat.mutual,
          reverseContext: sat.reverseContext,
          isCrossLink: false,
        };
      }
      for (let step = 1; step <= 8; step++) {
        const p = quadPoint(center.x, center.y, cx, cy, sat.x, sat.y, step / 9);
        if (Math.hypot(wx - p.x, wy - p.y) <= 14 / Math.sqrt(k)) {
          const isInbound = isDirected && sat.direction === "inbound";
          return {
            kind: "edge" as const,
            source: isInbound ? sat.node : center.node,
            target: isInbound ? center.node : sat.node,
            traverseTarget: sat.node,
            weight: sat.edgeWeight ?? 0.5,
            context: sat.edgeContext ?? "",
            mutual: sat.mutual,
            reverseContext: sat.reverseContext,
            isCrossLink: false,
          };
        }
      }
    }
    for (const cl of crossLinksRef.current) {
      const d = distToSegment(wx, wy, cl.source.x, cl.source.y, cl.target.x, cl.target.y);
      if (d <= 8 / Math.sqrt(k)) {
        const dA = Math.hypot(wx - cl.source.x, wy - cl.source.y);
        const dB = Math.hypot(wx - cl.target.x, wy - cl.target.y);
        return {
          kind: "edge" as const,
          source: cl.source.node,
          target: dA <= dB ? cl.source.node : cl.target.node,
          otherLabel: cl.target.node.label,
          weight: cl.weight,
          context: cl.context,
          isCrossLink: true,
        };
      }
    }
    return null;
  };

  const hitTestFull = (wx: number, wy: number) => {
    const k = transformRef.current.k;
    const isCluster = viewMode === "cluster" && activeClusterId !== null;
    for (let i = nodesRef.current.length - 1; i >= 0; i--) {
      const n = nodesRef.current[i];
      if (isCluster && n.community !== activeClusterId) continue;
      if (Math.hypot(wx - n.x, wy - n.y) <= n.radius + 5 / Math.sqrt(k)) {
        return { kind: "node" as const, simNode: n };
      }
    }
    let best: { link: SimLink; s: SimNode; t: SimNode; d: number } | null = null;
    for (const link of linksRef.current) {
      const s = link.source as SimNode;
      const t = link.target as SimNode;
      if (isCluster && (s.community !== activeClusterId || t.community !== activeClusterId)) continue;
      let d: number;
      if (isDirected && mutualEdgeSet.has(edgePairKey(s.id, t.id))) {
        const ctrl = getMutualControlPoint(s.x, s.y, t.x, t.y);
        d = Infinity;
        for (let step = 1; step <= 8; step++) {
          const p = quadPoint(s.x, s.y, ctrl.cx, ctrl.cy, t.x, t.y, step / 9);
          const pd = Math.hypot(wx - p.x, wy - p.y);
          if (pd < d) d = pd;
        }
      } else {
        d = distToSegment(wx, wy, s.x, s.y, t.x, t.y);
      }
      if (d <= 9 / Math.sqrt(k) && (!best || d < best.d)) best = { link, s, t, d };
    }
    return best ? { kind: "edge" as const, ...best } : null;
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const { wx, wy } = screenToWorld(e.clientX, e.clientY);
    if (viewMode === "focus") {
      const hit = hitTestSpotlight(wx, wy);
      if (hit?.kind === "node") {
        pressedNodeIdRef.current = hit.node.id;
        startInteractLoop();
      }
      dragStateRef.current = { mode: "pan", node: null, startX: e.clientX, startY: e.clientY, moved: false };
      (e.target as HTMLElement).setPointerCapture(e.pointerId);
      return;
    }
    const hit = hitTestFull(wx, wy);
    if (hit?.kind === "node") {
      pressedNodeIdRef.current = hit.simNode.id;
      startInteractLoop();
      dragStateRef.current = { mode: "node", node: hit.simNode, startX: e.clientX, startY: e.clientY, moved: false };
      hit.simNode.fx = hit.simNode.x;
      hit.simNode.fy = hit.simNode.y;
      simRef.current?.alphaTarget(0.22).restart();
    } else {
      dragStateRef.current = { mode: "pan", node: null, startX: e.clientX, startY: e.clientY, moved: false };
    }
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const ds = dragStateRef.current;
    if (ds.mode === "node" && ds.node) {
      const { wx, wy } = screenToWorld(e.clientX, e.clientY);
      ds.node.fx = wx;
      ds.node.fy = wy;
      if (!ds.moved && Math.hypot(e.clientX - ds.startX, e.clientY - ds.startY) > 4) {
        ds.moved = true;
        if (pressedNodeIdRef.current) {
          pressedNodeIdRef.current = null;
          startInteractLoop();
        }
        hoverAudio.stopImmediately();
      }
      drawCanvas();
      return;
    }
    if (ds.mode === "pan") {
      const dx = e.clientX - ds.startX;
      const dy = e.clientY - ds.startY;
      ds.startX = e.clientX;
      ds.startY = e.clientY;
      if (Math.abs(dx) > 1.5 || Math.abs(dy) > 1.5) ds.moved = true;
      transformRef.current.x += dx;
      transformRef.current.y += dy;
      drawCanvas();
      return;
    }

    const { sx, sy, wx, wy } = screenToWorld(e.clientX, e.clientY);
    if (viewMode === "focus") {
      const hit = hitTestSpotlight(wx, wy);
      if (hit?.kind === "node") {
        setHoveredNodeId(hit.node.id);
        setHoveredEdge(null);
      } else if (hit?.kind === "edge") {
        setHoveredNodeId(null);
        setHoveredEdge({
          sourceId: hit.source.id,
          targetId: hit.target.id,
          sourceLabel: hit.source.label,
          targetLabel: "otherLabel" in hit && hit.otherLabel ? hit.otherLabel : hit.target.label,
          weight: hit.weight,
          context: hit.context,
          directed: isDirected,
          mutual: "mutual" in hit ? hit.mutual : false,
          reverseContext: "reverseContext" in hit ? hit.reverseContext : undefined,
          isCrossLink: hit.isCrossLink,
          screenX: sx,
          screenY: sy,
        });
      } else {
        setHoveredNodeId(null);
        setHoveredEdge(null);
      }
      return;
    }

    const hit = hitTestFull(wx, wy);
    if (hit?.kind === "node") {
      setHoveredNodeId(hit.simNode.id);
      setHoveredEdge(null);
    } else if (hit?.kind === "edge") {
      setHoveredNodeId(null);
      setHoveredEdge({
        sourceId: hit.s.id,
        targetId: hit.t.id,
        sourceLabel: hit.s.label,
        targetLabel: hit.t.label,
        weight: hit.link.weight,
        context: hit.link.context,
        directed: isDirected,
        mutual: isDirected && mutualEdgeSet.has(edgePairKey(hit.s.id, hit.t.id)),
        screenX: sx,
        screenY: sy,
      });
    } else {
      setHoveredNodeId(null);
      setHoveredEdge(null);
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (pressedNodeIdRef.current) {
      pressedNodeIdRef.current = null;
      startInteractLoop();
    }
    const ds = dragStateRef.current;
    const { wx, wy } = screenToWorld(e.clientX, e.clientY);

    if (ds.mode === "node" && ds.node) {
      if (!ds.moved) {
        focusNode(ds.node.id);
      }
      ds.node.fx = null;
      ds.node.fy = null;
      simRef.current?.alphaTarget(0);
    } else if (ds.mode === "pan" && !ds.moved) {
      if (viewMode === "focus") {
        const hit = hitTestSpotlight(wx, wy);
        if (hit?.kind === "node") {
          if (hit.node.id !== focusedNodeId) focusNode(hit.node.id);
        } else if (hit?.kind === "edge") {
          const nextNode = "traverseTarget" in hit && hit.traverseTarget ? hit.traverseTarget : hit.target;
          focusNode(nextNode.id);
        } else {
          returnToFullGraph();
        }
      } else {
        const hit = hitTestFull(wx, wy);
        if (hit?.kind === "edge") {
          const dS = Math.hypot(wx - hit.s.x, wy - hit.s.y);
          const dT = Math.hypot(wx - hit.t.x, wy - hit.t.y);
          focusNode(dS <= dT ? hit.s.id : hit.t.id);
        } else if (viewMode === "cluster") {
          returnToFullGraph();
          animateCameraTo({ x: 0, y: 0, k: 0.82 }, 340);
        }
      }
    }

    dragStateRef.current = { mode: "none", node: null, startX: 0, startY: 0, moved: false };
    try {
      (e.target as HTMLElement).releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.14 : 0.88;
    transformRef.current.k = Math.max(0.3, Math.min(4.0, transformRef.current.k * factor));
    drawCanvas();
  };

  const zoomBy = (factor: number) => {
    transformRef.current.k = Math.max(0.3, Math.min(4.0, transformRef.current.k * factor));
    drawCanvas();
  };

  const resetCamera = () => {
    animateCameraTo(
      { x: 0, y: 0, k: viewMode === "focus" ? 0.88 : 0.82 },
      300
    );
  };

  const accent = focusedNode ? getNodeRingColor(focusedNode, colorBy) : "#34c77b";
  const readableAccent = ensureReadableOnDark(accent, "#171513", 4.6);
  const hasYears = !showLiveSpotify && availableYears.length > 1;
  const canGoBack = trailIndex > 0;
  const canGoForward = trailIndex >= 0 && trailIndex < trail.length - 1;
  const focusedNeighborLabels = useMemo(
    () =>
      focusedNeighbors
        .map((nb) => nodeById.get(nb.neighborId)?.label)
        .filter((x): x is string => Boolean(x)),
    [focusedNeighbors, nodeById]
  );

  const modeSwitcherBar = (
    <ScopeToggleBar
      scopeMode={scopeMode}
      onChangeScopeMode={onChangeScopeMode}
      activeDataset={activeDataset}
      filters={filters}
      spotifyStatus={spotifyStatus}
      resolved={resolved}
      liveCaption="Live Last-12-Months graph"
    />
  );

  if (showEmptyLast12mFallback) {
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
        {modeSwitcherBar}
        <EmptyLast12mCard
          activeDataset={activeDataset}
          resolved={resolved}
          featureName="Relationship Graph (Artists, Tracks & Genres)"
          onGoToConnect={onGoToEnrichment}
          onUseDatasetLatest12m={() => onChangeUseDatasetLatest12m(true)}
        />
      </div>
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10, flex: 1, minHeight: 0, height: "100%" }}>
      {modeSwitcherBar}

      {scopeMode === "last12m" && !resolved.isSpotifyConnected && (
        <StaticFallbackBanner
          resolved={resolved}
          useDatasetLatest12m={useDatasetLatest12m}
          onResetDatasetLatest12m={() => onChangeUseDatasetLatest12m(false)}
          onGoToConnect={onGoToEnrichment}
        />
      )}

      {!showLiveSpotify && graphData?.stats.shuffle_filter_overridden && (
        <div className="notice-banner" style={{ marginBottom: 0 }}>
          <div>
            <strong>Transitions exclude shuffle.</strong> Your global <em>Shuffle Only</em> filter is paused on this tab so intentional switches remain visible.
          </div>
        </div>
      )}

      {graphData?.stats.needs_genre_enrichment && (
        <div className="notice-banner" style={{ marginBottom: 0 }}>
          <div>
            <strong>Genre graph needs enriched genre tags.</strong> Switch Edge Mode to{" "}
            {!showLiveSpotify && <><strong>Transitions</strong> or </>}<strong>Era</strong> to explore right now, or run Enrichment to populate genres!
          </div>
          <button className="btn btn-primary" onClick={onGoToEnrichment}>
            <Sparkles size={14} /> Enrich Genres
          </button>
        </div>
      )}

      {graphError && (
        <div className="error-banner" role="alert" style={{ marginBottom: 0 }}>
          <span>Unable to load relationship graph. {graphError}</span>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => setGraphRetryNonce((n) => n + 1)}
          >
            Retry
          </button>
        </div>
      )}

      {/* Full-Bleed Graph Stage + Docked Right Rail Inspector */}
      <div
        className="card graph-stage-shell"
        style={{
          padding: 0,
          position: "relative",
          overflow: "hidden",
          flex: 1,
          minHeight: 340,
          display: "flex",
          flexDirection: "row",
          borderColor: showLiveSpotify ? "var(--accent-border)" : undefined,
        }}
      >
      <div
        ref={containerRef}
        style={{
          position: "relative",
          overflow: "hidden",
          flex: 1,
          minWidth: 0,
          minHeight: 340,
          background: "radial-gradient(circle at 48% 42%, #1b1917 0%, #0e0d0c 100%)",
        }}
      >
        <RefetchBar active={loading && Boolean(graphData)} label="Updating relationship graph" />
        <canvas
          ref={canvasRef}
          className={loading && Boolean(graphData) ? "content-updating" : undefined}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerLeave={() => {
            setHoveredNodeId(null);
            setHoveredEdge(null);
          }}
          onWheel={handleWheel}
          style={{
            display: "block",
            cursor: hoveredNodeId || hoveredEdge ? "pointer" : "grab",
            touchAction: "none",
          }}
        />

        {/* Responsive Top HUD Row (flex-wrap prevents Top-Left / Top-Right HUD overlap at any scale) */}
        <div className="graph-hud-row">
          {/* Top-Left Controls */}
          <div className="graph-hud-col graph-hud-col-left">
            <div
              className="graph-hud-bar"
              style={{
                display: "flex",
                flexWrap: "wrap",
                alignItems: "center",
                gap: 8,
                background: "rgba(21, 20, 18, 0.94)",
                border: "1px solid var(--border-subtle)",
                borderRadius: 12,
                padding: "6px 8px",
              }}
            >
            <div className="seg-control">
              {(["artist", "track", "genre"] as const).map((nt) => (
                <button
                  key={nt}
                  type="button"
                  className={`seg-btn ${nodeType === nt ? "active" : ""}`}
                  onClick={() => setNodeType(nt)}
                  style={{ textTransform: "capitalize", fontSize: 11.5 }}
                >
                  {nt}s
                </button>
              ))}
            </div>

            <div className="seg-control">
              <Tooltip content="Connects nodes sharing overlapping subgenre & broad genre tags.">
                <button
                  type="button"
                  className={`seg-btn ${activeEdgeMode === "genre" ? "active" : ""}`}
                  onClick={() => setActiveEdgeMode("genre")}
                  style={{ fontSize: 11.5 }}
                >
                  Genres
                </button>
              </Tooltip>
              <Tooltip
                content={
                  showLiveSpotify
                    ? "Connects nodes whose rank intensity peaks across the same Spotify windows (12m / 6m / 4w)."
                    : "Connects nodes whose monthly listening curves peak during the same eras."
                }
              >
                <button
                  type="button"
                  className={`seg-btn ${activeEdgeMode === "era" ? "active" : ""}`}
                  onClick={() => setActiveEdgeMode("era")}
                  style={{ fontSize: 11.5 }}
                >
                  Era
                </button>
              </Tooltip>
              {!showLiveSpotify && (
                <Tooltip content="Directed intentional transitions (A → B): shows what you actively chose to play next after listening to an entity, ranked by Directed Lift.">
                  <button
                    type="button"
                    className={`seg-btn ${activeEdgeMode === "transition" ? "active" : ""}`}
                    onClick={() => setActiveEdgeMode("transition")}
                    style={{ fontSize: 11.5 }}
                  >
                    Transitions
                  </button>
                </Tooltip>
              )}
            </div>

            <div style={{ position: "relative" }}>
              <Search
                size={12}
                aria-hidden="true"
                style={{ position: "absolute", left: 8, top: "50%", transform: "translateY(-50%)", color: "var(--ink-muted)" }}
              />
              <input
                className="input graph-hud-search"
                aria-label="Jump to node"
                placeholder="Jump to node..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && searchMatches.size > 0) {
                    focusNode(Array.from(searchMatches)[0]);
                  }
                }}
                style={{ paddingLeft: 25, width: 148, height: 28, fontSize: 12 }}
              />
            </div>

            <button
              type="button"
              className="btn"
              aria-pressed={showTuningPopover}
              onClick={() => {
                setShowTuningPopover((v) => !v);
                setShowClusterMenu(false);
              }}
              style={{
                padding: "4px 9px",
                fontSize: 11.5,
                ...(showTuningPopover
                  ? { background: "var(--accent-soft)", borderColor: "var(--accent-border)", color: "var(--accent)" }
                  : {}),
              }}
            >
              <SlidersHorizontal size={12} /> Tune
            </button>

            {showLiveSpotify && (
              <Tooltip content="Sync fresh live Spotify snapshot">
                <button
                  type="button"
                  className="btn"
                  aria-label="Sync fresh live Spotify snapshot"
                  onClick={() => setLiveRefreshNonce((n) => n + 1)}
                  disabled={loading}
                  style={{ padding: "4px 8px", fontSize: 11.5 }}
                >
                  <RefreshCw size={12} className={loading ? "spin-icon" : undefined} />
                </button>
              </Tooltip>
            )}
          </div>

          {/* Telemetry pills (Full Graph) OR clickable Navigation Trail breadcrumbs (Focus View) */}
          {viewMode === "focus" && trail.length > 0 ? (
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 4,
                background: "rgba(21, 20, 18, 0.94)",
                border: "1px solid var(--border-subtle)",
                padding: "4px 10px",
                borderRadius: 99,
                fontSize: 11.5,
              }}
            >
              <button
                type="button"
                onClick={returnToFullGraph}
                style={{
                  border: "none",
                  background: "transparent",
                  color: "var(--ink-muted)",
                  cursor: "pointer",
                  padding: "1px 3px",
                  fontSize: 11.5,
                }}
              >
                Full Graph
              </button>
              {trail.slice(Math.max(0, trailIndex - 3), trailIndex + 1).map((tid, localIdx) => {
                const realIdx = Math.max(0, trailIndex - 3) + localIdx;
                const n = nodeById.get(tid);
                const isCurrent = realIdx === trailIndex;
                return (
                  <React.Fragment key={`${tid}-${realIdx}`}>
                    <span style={{ color: "var(--ink-muted)" }}>›</span>
                    <button
                      type="button"
                      onClick={() => jumpToTrailIndex(realIdx)}
                      style={{
                        border: "none",
                        background: "transparent",
                        color: isCurrent ? "var(--accent)" : "var(--ink-secondary)",
                        fontWeight: isCurrent ? 700 : 500,
                        cursor: "pointer",
                        padding: "1px 3px",
                        fontSize: 11.5,
                      }}
                    >
                      {n?.label || tid}
                    </button>
                  </React.Fragment>
                );
              })}
              {loading && (
                <span className="pill pill-emerald" style={{ marginLeft: 4 }}>
                  Updating…
                </span>
              )}
            </div>
          ) : (
            <div style={{ display: "flex", alignItems: "center", gap: 6, pointerEvents: "none" }}>
              <span className="pill" style={{ background: "rgba(21, 20, 18, 0.92)" }}>
                <span className="mono" style={{ color: "var(--accent)" }}>{graphData?.stats.node_count ?? 0}</span> nodes
              </span>
              <span className="pill" style={{ background: "rgba(21, 20, 18, 0.92)" }}>
                <span className="mono" style={{ color: "var(--accent-cyan)" }}>{graphData?.stats.edge_count ?? 0}</span> edges
              </span>
              {loading && <span className="pill pill-emerald">Updating…</span>}
            </div>
          )}
        {/* Collapsible Tune Popover */}
        {showTuningPopover && (
          <div
            className="graph-popover-enter"
            style={{
              width: 295,
              background: "var(--bg-surface)",
              border: "1px solid var(--border-strong)",
              borderRadius: 12,
              padding: 14,
              display: "flex",
              flexDirection: "column",
              gap: 11,
              zIndex: 35,
              fontSize: 12,
              boxShadow: "var(--shadow-popover)",
              transformOrigin: "top left",
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <strong>Graph Tuning</strong>
              <button
                type="button"
                className="btn"
                aria-label="Close Graph Tuning"
                style={{ padding: 4 }}
                onClick={() => setShowTuningPopover(false)}
              >
                <X size={12} />
              </button>
            </div>
            <label style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span>Top Nodes ({topN})</span>
              <input type="range" min={20} max={150} step={5} value={topN} onChange={(e) => setTopN(Number(e.target.value))} />
            </label>
            {!showLiveSpotify && (
              <label style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <span>Min Plays ({minPlays})</span>
                <input type="range" min={1} max={40} value={minPlays} onChange={(e) => setMinPlays(Number(e.target.value))} />
              </label>
            )}
            <label style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span>Edge Min ({minEdgeWeight.toFixed(2)})</span>
              <input
                type="range"
                min={0.04}
                max={0.75}
                step={0.02}
                value={minEdgeWeight}
                onChange={(e) => setMinEdgeWeight(Number(e.target.value))}
              />
            </label>
            {!showLiveSpotify && activeEdgeMode === "transition" && (
              <>
                <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
                  <span style={{ color: "var(--ink-secondary)", fontWeight: 500 }}>Transition Intent</span>
                  <div className="seg-control" style={{ width: "100%", display: "grid", gridTemplateColumns: "1fr 1fr" }}>
                    <button
                      type="button"
                      className={`seg-btn ${intentMode === "deliberate" ? "active" : ""}`}
                      onClick={() => setIntentMode("deliberate")}
                    >
                      Deliberate Picks
                    </button>
                    <button
                      type="button"
                      className={`seg-btn ${intentMode === "non_shuffle" ? "active" : ""}`}
                      onClick={() => setIntentMode("non_shuffle")}
                    >
                      All Non-Shuffle
                    </button>
                  </div>
                  <span style={{ fontSize: 11, color: "var(--ink-muted)", lineHeight: 1.35 }}>
                    {intentMode === "deliberate"
                      ? "Counts active picks (click/play/replay) outside shuffle."
                      : "Adds queued tracks, ordered playlists, and Next skips outside shuffle."}
                  </span>
                </div>
                <label style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <span>Session Gap ({sessionGapMinutes}m)</span>
                  <input
                    type="range"
                    min={5}
                    max={90}
                    step={5}
                    value={sessionGapMinutes}
                    onChange={(e) => setSessionGapMinutes(Number(e.target.value))}
                  />
                </label>
              </>
            )}
            <div className="seg-control" style={{ width: "100%", display: "grid", gridTemplateColumns: "1fr 1fr" }}>
              <button type="button" className={`seg-btn ${colorBy === "community" ? "active" : ""}`} onClick={() => setColorBy("community")}>
                Ring: Cluster
              </button>
              <button type="button" className={`seg-btn ${colorBy === "genre" ? "active" : ""}`} onClick={() => setColorBy("genre")}>
                Ring: Genre
              </button>
            </div>
          </div>
        )}
          </div>

          {/* Floating Top-Right Navigation Trail + Map Toggle + Clusters + Zoom + Audio Pill */}
          <div className="graph-hud-col graph-hud-col-right">
            <div
              className="graph-hud-bar"
              style={{
                display: "flex",
                alignItems: "center",
                flexWrap: "wrap",
                gap: 6,
                background: "rgba(21, 20, 18, 0.94)",
                border: "1px solid var(--border-subtle)",
                borderRadius: 12,
                padding: "6px 8px",
              }}
            >
          {viewMode !== "full" && (
            <>
              <button
                type="button"
                className="btn"
                onClick={returnToFullGraph}
                style={{ padding: "4px 9px", fontSize: 11.5 }}
                title="Return to Full Graph (Esc)"
              >
                <Compass size={12} color="var(--accent)" /> Full Graph
              </button>
              <button
                type="button"
                className="btn"
                onClick={goBack}
                disabled={!canGoBack}
                style={{ padding: "4px 7px" }}
                aria-label="Previous node in Trail"
                title="Previous node in Trail (Alt+Left)"
              >
                <ArrowLeft size={12} />
              </button>
              <button
                type="button"
                className="btn"
                onClick={goForward}
                disabled={!canGoForward}
                style={{ padding: "4px 7px" }}
                aria-label="Next node in Trail"
                title="Next node in Trail (Alt+Right)"
              >
                <ArrowRight size={12} />
              </button>
              <button
                type="button"
                className="btn"
                aria-pressed={showMinimap}
                onClick={toggleMinimap}
                style={{
                  padding: "4px 8px",
                  fontSize: 11.5,
                  ...(showMinimap
                    ? { background: "var(--accent-soft)", borderColor: "var(--accent-border)", color: "var(--accent)" }
                    : {}),
                }}
                title={showMinimap ? "Hide Minimap" : "Show Minimap"}
              >
                <MapIcon size={12} /> Map
              </button>
            </>
          )}

          <Tooltip
            content={
              hoverAudio.enabled
                ? "Audio previews ON — plays automatically in Focus View and on node hover (click to mute)"
                : "Audio previews muted (click to enable)"
            }
          >
            <button
              type="button"
              className="btn"
              aria-pressed={hoverAudio.enabled}
              aria-label={hoverAudio.enabled ? "Mute graph audio previews" : "Enable graph audio previews"}
              onClick={hoverAudio.toggleEnabled}
              style={{
                padding: "4px 8px",
                fontSize: 11.5,
                ...(hoverAudio.enabled
                  ? { background: "var(--accent-soft)", borderColor: "var(--accent-border)", color: "var(--accent)" }
                  : {}),
              }}
            >
              {hoverAudio.enabled ? <Volume2 size={13} /> : <VolumeX size={13} />}
            </button>
          </Tooltip>

          <button
            type="button"
            className="btn"
            aria-pressed={showClusterMenu}
            onClick={() => {
              setShowClusterMenu((v) => !v);
              setShowTuningPopover(false);
            }}
            style={{
              padding: "4px 9px",
              fontSize: 11.5,
              ...(showClusterMenu
                ? { background: "var(--accent-soft)", borderColor: "var(--accent-border)", color: "var(--accent)" }
                : {}),
            }}
          >
            <Layers size={12} /> Clusters ({graphData?.communities.length ?? 0})
          </button>

          <button type="button" className="btn" onClick={() => zoomBy(1.22)} style={{ padding: 5 }} aria-label="Zoom in" title="Zoom in">
            <ZoomIn size={13} />
          </button>
          <button type="button" className="btn" onClick={() => zoomBy(0.82)} style={{ padding: 5 }} aria-label="Zoom out" title="Zoom out">
            <ZoomOut size={13} />
          </button>
          <button type="button" className="btn" onClick={resetCamera} style={{ padding: 5 }} aria-label="Reset camera" title="Reset camera">
            <Maximize2 size={13} />
          </button>
        </div>

        {/* Clickable & Expandable Now-Playing Audio Preview Pill / Card */}
        {hoverAudio.enabled && hoverAudio.previewState.status !== "idle" && (() => {
          const ps = hoverAudio.previewState;
          const previewNode = ps.nodeId ? nodeById.get(ps.nodeId) || null : null;
          const previewRingColor = previewNode ? getNodeRingColor(previewNode, colorBy) : "#34c77b";
          const previewReadableAccent = ensureReadableOnDark(previewRingColor, "#171513", 4.6);
          const previewBorder =
            ps.status === "playing"
              ? `1px solid ${hexToRgba(previewRingColor, 0.55)}`
              : "1px solid var(--border-strong)";
          const fmtSec = (sec: number | null | undefined) => {
            if (sec === null || sec === undefined || !Number.isFinite(sec)) return null;
            const total = Math.max(0, Math.round(sec));
            const m = Math.floor(total / 60);
            const s = total % 60;
            return `${m}:${s < 10 ? "0" : ""}${s}`;
          };
          const contextLabel =
            nodeType === "genre"
              ? `Genre sample · ${ps.nodeLabel || "Genre"}`
              : nodeType === "artist"
              ? `Top track · ${ps.nodeLabel || "Artist"}`
              : "Track preview";

          if (audioPillExpanded && ps.status !== "loading" && ps.status !== "blocked") {
            return (
              <div
                onMouseEnter={() => setAudioPillHovered(true)}
                onMouseLeave={() => setAudioPillHovered(false)}
                style={{
                  width: 318,
                  padding: 13,
                  borderRadius: 14,
                  background: "var(--bg-surface)",
                  border: previewBorder,
                  boxShadow: "var(--shadow-popover)",
                  display: "flex",
                  flexDirection: "column",
                  gap: 11,
                  zIndex: 32,
                }}
              >
                {/* Header */}
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                  <span
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 5,
                      fontSize: 10.5,
                      fontWeight: 700,
                      textTransform: "uppercase",
                      letterSpacing: "0.07em",
                      color: ps.status === "playing" ? previewReadableAccent : "var(--ink-secondary)",
                    }}
                  >
                    <Music2 size={11} />
                    {ps.status === "playing" ? "Now Playing" : ps.status === "paused" ? "Paused" : "Snippet Ended"} · {contextLabel}
                  </span>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => setAudioPillExpanded(false)}
                    style={{ padding: "3px 5px" }}
                    aria-label="Collapse audio player"
                    title="Collapse player"
                  >
                    <ChevronUp size={13} />
                  </button>
                </div>

                {/* Track artwork & metadata */}
                <div style={{ display: "flex", alignItems: "center", gap: 11 }}>
                  {ps.albumImageUrl ? (
                    <img
                      src={ps.albumImageUrl}
                      alt={ps.trackTitle || "Album art"}
                      style={{
                        width: 56,
                        height: 56,
                        borderRadius: 10,
                        objectFit: "cover",
                        border: "1px solid var(--border-subtle)",
                        flexShrink: 0,
                      }}
                    />
                  ) : (
                    <div
                      style={{
                        width: 56,
                        height: 56,
                        borderRadius: 10,
                        background: hexToRgba(previewRingColor, 0.14),
                        display: "grid",
                        placeItems: "center",
                        flexShrink: 0,
                      }}
                    >
                      <Disc3 size={24} color={previewReadableAccent} />
                    </div>
                  )}
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                      <span
                        style={{
                          fontWeight: 700,
                          fontSize: 14,
                          fontFamily: "var(--font-sans)",
                          color: "var(--ink-primary)",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {ps.trackTitle}
                      </span>
                      {ps.explicit && (
                        <span
                          style={{
                            fontSize: 9,
                            fontWeight: 800,
                            padding: "1px 4px",
                            borderRadius: 4,
                            background: "rgba(245, 241, 234, 0.14)",
                            color: "var(--ink-primary)",
                            flexShrink: 0,
                          }}
                        >
                          E
                        </span>
                      )}
                    </div>
                    {ps.artistName && (
                      <div
                        style={{
                          fontSize: 12,
                          color: "var(--ink-secondary)",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                          marginTop: 2,
                        }}
                      >
                        {ps.artistName}
                      </div>
                    )}
                    {(ps.albumName || ps.fullDurationSec) && (
                      <div
                        style={{
                          fontSize: 11,
                          color: "var(--ink-muted)",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                          marginTop: 2,
                        }}
                      >
                        {ps.albumName || ""}
                        {ps.albumName && ps.fullDurationSec ? " · " : ""}
                        {ps.fullDurationSec ? `Full track ${fmtSec(ps.fullDurationSec)}` : ""}
                      </div>
                    )}
                  </div>
                </div>

                {/* Scrubber + Playback controls */}
                <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={1}
                    value={Math.min(100, Math.max(0, Math.round(ps.previewProgress)))}
                    onChange={(e) => hoverAudio.seekToFraction(Number(e.target.value) / 100)}
                    aria-label="Audio preview position"
                    style={{ width: "100%", accentColor: previewRingColor, cursor: "pointer" }}
                  />
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", fontSize: 10.5, color: "var(--ink-muted)" }}>
                    <span className="mono">{fmtSec(ps.previewCurrentSec) ?? "0:00"}</span>
                    <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                      <button
                        type="button"
                        className="btn btn-primary"
                        onClick={hoverAudio.togglePlayPause}
                        style={{ padding: "4px 10px", fontSize: 11.5, borderRadius: 99 }}
                      >
                        {ps.status === "playing" ? (
                          <>
                            <Pause size={11} /> Pause
                          </>
                        ) : ps.status === "ended" ? (
                          <>
                            <RotateCcw size={11} /> Replay
                          </>
                        ) : (
                          <>
                            <Play size={11} /> Play
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        className="btn"
                        onClick={hoverAudio.toggleEnabled}
                        style={{ padding: "4px 8px", fontSize: 11.5, borderRadius: 99 }}
                        aria-label="Mute graph audio previews"
                        title="Mute graph audio previews"
                      >
                        <VolumeX size={12} />
                      </button>
                    </div>
                    <span className="mono">{fmtSec(ps.previewDurationSec) ?? "0:30"}</span>
                  </div>
                </div>

                {/* External Links */}
                <div style={{ display: "flex", gap: 8, paddingTop: 2, borderTop: "1px solid var(--border-subtle)" }}>
                  {ps.spotifyUrl && (
                    <a
                      href={ps.spotifyUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="btn btn-primary"
                      style={{
                        flex: 1,
                        justifyContent: "center",
                        fontSize: 11.5,
                        padding: "5px 10px",
                        textDecoration: "none",
                      }}
                    >
                      <ExternalLink size={12} /> Open in Spotify
                    </a>
                  )}
                  {ps.deezerUrl && (
                    <a
                      href={ps.deezerUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="btn"
                      style={{
                        justifyContent: "center",
                        fontSize: 11.5,
                        padding: "5px 10px",
                        textDecoration: "none",
                      }}
                    >
                      <ExternalLink size={12} /> Deezer
                    </a>
                  )}
                </div>
              </div>
            );
          }

          const canExpand = ps.status !== "loading" && ps.status !== "blocked";
          return (
            <div
              onMouseEnter={() => setAudioPillHovered(true)}
              onMouseLeave={() => setAudioPillHovered(false)}
              style={{
                position: "relative",
                display: "flex",
                alignItems: "center",
                gap: 6,
                padding: "4px 8px 6px 8px",
                borderRadius: 999,
                background: "rgba(21, 20, 18, 0.96)",
                border: previewBorder,
                boxShadow: "var(--shadow-popover)",
                fontSize: 11.5,
                maxWidth: 335,
                overflow: "hidden",
                zIndex: 24,
              }}
            >
              <button
                type="button"
                disabled={!canExpand}
                onClick={() => {
                  if (canExpand) {
                    setAudioPillExpanded(true);
                    setShowClusterMenu(false);
                  }
                }}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  minWidth: 0,
                  flex: 1,
                  border: "none",
                  background: "transparent",
                  padding: 0,
                  color: "inherit",
                  font: "inherit",
                  textAlign: "start",
                  cursor: canExpand ? "pointer" : "default",
                }}
                title={canExpand ? "Expand track details & Spotify link" : undefined}
              >
                {ps.albumImageUrl ? (
                  <img
                    src={ps.albumImageUrl}
                    alt={ps.trackTitle || ""}
                    style={{ width: 22, height: 22, borderRadius: "50%", objectFit: "cover", flexShrink: 0 }}
                  />
                ) : (
                  <Music2
                    size={14}
                    color={ps.status === "playing" ? previewReadableAccent : "var(--ink-muted)"}
                    style={{ flexShrink: 0 }}
                  />
                )}

                <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", flex: 1 }}>
                  {ps.status === "loading" && (
                    <span style={{ color: "var(--ink-secondary)" }}>
                      Loading preview for <strong>{ps.nodeLabel}</strong>…
                    </span>
                  )}
                  {(ps.status === "playing" || ps.status === "paused" || ps.status === "ended") && (
                    <>
                      <span style={{ color: ps.status === "playing" ? previewReadableAccent : "var(--ink-primary)", fontWeight: 700 }}>
                        {ps.trackTitle}
                      </span>
                      {ps.artistName && (
                        <span style={{ color: "var(--ink-secondary)" }}> — {ps.artistName}</span>
                      )}
                      {nodeType === "genre" && ps.nodeLabel && (
                        <span style={{ color: "var(--ink-muted)" }}> ({ps.nodeLabel})</span>
                      )}
                    </>
                  )}
                  {ps.status === "blocked" && (
                    <span style={{ color: "var(--accent-amber)" }}>Click anywhere to unlock audio previews</span>
                  )}
                </span>
              </button>

              {(ps.status === "playing" || ps.status === "paused" || ps.status === "ended") && (
                <div style={{ display: "flex", alignItems: "center", gap: 4, flexShrink: 0 }}>
                  <button
                    type="button"
                    onClick={hoverAudio.togglePlayPause}
                    aria-label={ps.status === "playing" ? "Pause preview" : ps.status === "ended" ? "Replay preview" : "Play preview"}
                    style={{
                      border: "none",
                      background: "rgba(245, 241, 234, 0.1)",
                      color: "var(--ink-primary)",
                      width: 22,
                      height: 22,
                      borderRadius: "50%",
                      display: "grid",
                      placeItems: "center",
                      cursor: "pointer",
                    }}
                    title={ps.status === "playing" ? "Pause" : ps.status === "ended" ? "Replay" : "Play"}
                  >
                    {ps.status === "playing" ? (
                      <Pause size={10} />
                    ) : ps.status === "ended" ? (
                      <RotateCcw size={10} />
                    ) : (
                      <Play size={10} />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAudioPillExpanded(true);
                      setShowClusterMenu(false);
                    }}
                    aria-label="Expand audio preview details"
                    style={{
                      border: "none",
                      background: "transparent",
                      color: "var(--ink-muted)",
                      padding: 2,
                      display: "grid",
                      placeItems: "center",
                      cursor: "pointer",
                    }}
                  >
                    <ChevronDown size={13} />
                  </button>
                </div>
              )}

              {/* Subtle bottom progress bar */}
              {(ps.status === "playing" || ps.status === "paused") && (
                <div
                  style={{
                    position: "absolute",
                    left: 0,
                    right: 0,
                    bottom: 0,
                    height: 2,
                    background: "rgba(245, 241, 234, 0.08)",
                  }}
                >
                  <div
                    style={{
                      width: `${Math.min(100, Math.max(0, ps.previewProgress))}%`,
                      height: "100%",
                      background: previewRingColor,
                      transition: "width 0.15s linear",
                    }}
                  />
                </div>
              )}
            </div>
          );
        })()}

        {/* Cluster Picker Popover */}
        {showClusterMenu && (
          <div
            className="graph-popover-enter"
            style={{
              width: 265,
              maxHeight: 330,
              overflowY: "auto",
              background: "var(--bg-surface)",
              border: "1px solid var(--border-strong)",
              borderRadius: 12,
              padding: 10,
              display: "flex",
              flexDirection: "column",
              gap: 5,
              zIndex: 35,
              boxShadow: "var(--shadow-popover)",
              transformOrigin: "top right",
            }}
          >
            {(graphData?.communities || []).map((c) => {
              const col = colorForCommunity(c.id);
              const active = activeClusterId === c.id;
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => {
                    focusCluster(active ? null : c.id);
                    setShowClusterMenu(false);
                  }}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    padding: "7px 9px",
                    borderRadius: 8,
                    border: active ? `1px solid ${col}` : "1px solid transparent",
                    background: active ? `${col}22` : "rgba(245, 241, 234, 0.03)",
                    color: "var(--ink-primary)",
                    cursor: "pointer",
                    fontSize: 12,
                  }}
                >
                  <span style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0, flex: 1 }}>
                    <span style={{ width: 8, height: 8, borderRadius: 99, background: col, flexShrink: 0 }} />
                    <span style={{ display: "flex", flexDirection: "column", minWidth: 0, textAlign: "start" }}>
                      <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontWeight: 500 }}>
                        {c.name}
                      </span>
                      <span style={{ fontSize: 10.5, color: "var(--ink-muted)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        {c.subtitle ? `${c.subtitle} · ` : ""}
                        {c.size} {nodeType}
                        {c.size === 1 ? "" : "s"}
                      </span>
                    </span>
                  </span>
                  <span className="mono" style={{ color: "var(--ink-muted)", fontSize: 11, flexShrink: 0 }}>{c.size}</span>
                </button>
              );
            })}
          </div>
        )}
          </div>
        </div>

        {/* Floating Bottom-Left Year Scrubber Pill in Full Graph (Static Export only) */}
        {viewMode === "full" && hasYears && (
          <div
            style={{
              position: "absolute",
              bottom: 14,
              left: 14,
              display: "flex",
              alignItems: "center",
              gap: 9,
              padding: "6px 12px",
              borderRadius: 999,
              background: "rgba(21, 20, 18, 0.94)",
              border: "1px solid var(--accent-border)",
              boxShadow: "var(--shadow-popover)",
              zIndex: 20,
            }}
          >
            <Tooltip content="Step through your listening history year-by-year. Drag leftmost for All Years.">
              <button
                type="button"
                className="btn btn-primary"
                style={{ padding: "4px 10px", fontSize: 11.5, borderRadius: 999 }}
                onClick={() => {
                  if (!isPlaying && playbackYear === null) {
                    setPlaybackYear(availableYears[0]);
                  }
                  setIsPlaying((p) => !p);
                }}
              >
                {isPlaying ? <Pause size={12} /> : <Play size={12} />}
                {isPlaying ? "Pause" : "Animate"}
              </button>
            </Tooltip>
            <input
              type="range"
              aria-label="Graph year scrubber"
              min={0}
              max={availableYears.length}
              value={playbackYear === null ? 0 : availableYears.indexOf(playbackYear) + 1}
              onChange={(e) => {
                const v = Number(e.target.value);
                setIsPlaying(false);
                setPlaybackYear(v === 0 ? null : availableYears[v - 1]);
              }}
              style={{ width: 120, accentColor: "var(--accent)" }}
            />
            <span className="mono" style={{ color: "var(--accent)", fontWeight: 700, fontSize: 12, minWidth: 52 }}>
              {playbackYear ?? "All Yrs"}
            </span>
          </div>
        )}

        {/* Subtle interaction hint in Full Graph */}
        {viewMode === "full" && (
          <div
            style={{
              position: "absolute",
              bottom: 14,
              right: 14,
              fontSize: 11,
              color: "var(--ink-muted)",
              pointerEvents: "none",
              background: "rgba(21, 20, 18, 0.86)",
              padding: "4px 9px",
              borderRadius: 7,
              border: "1px solid var(--border-subtle)",
            }}
          >
            Click any node for Focus View · Click edges to jump in · Drag to explore
          </div>
        )}

        {/* Toggleable Compact PiP Minimap (anchored bottom-right of canvas) */}
        {viewMode !== "full" && showMinimap && (
          <button
            type="button"
            onClick={returnToFullGraph}
            title="Click minimap to return to Full Graph"
            style={{
              position: "absolute",
              bottom: 14,
              right: 14,
              padding: 0,
              background: "rgba(21, 20, 18, 0.94)",
              border: "1px solid var(--border-strong)",
              borderRadius: 10,
              overflow: "hidden",
              cursor: "pointer",
              boxShadow: "var(--shadow-popover)",
              zIndex: 20,
            }}
          >
            <div
              style={{
                padding: "3px 8px",
                fontSize: 9.5,
                fontWeight: 700,
                color: "var(--ink-secondary)",
                background: "rgba(245, 241, 234, 0.04)",
                borderBottom: "1px solid var(--border-subtle)",
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
              }}
            >
              <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                <MapIcon size={10} /> Full Graph
              </span>
              <span style={{ color: "var(--accent)" }}>Exit</span>
            </div>
            <canvas ref={minimapRef} style={{ width: 148, height: 96, display: "block" }} />
          </button>
        )}

        {/* Edge Hover Tooltip */}
        {hoveredEdge && (
          <div
            style={{
              position: "absolute",
              left: Math.min(Math.max(12, hoveredEdge.screenX + 14), (containerRef.current?.clientWidth || 700) - 245),
              top: Math.max(60, hoveredEdge.screenY - 56),
              pointerEvents: "none",
              background: "var(--bg-surface)",
              border: `1px solid ${hoveredEdge.isCrossLink ? "rgba(93,169,233,0.55)" : viewMode === "focus" ? `${accent}88` : "var(--accent-border)"}`,
              borderRadius: 10,
              padding: "8px 11px",
              fontSize: 11.5,
              boxShadow: "var(--shadow-popover)",
              zIndex: 30,
              maxWidth: 235,
            }}
          >
            <div style={{ fontWeight: 700, color: "var(--ink-primary)" }}>
              {hoveredEdge.sourceLabel} {hoveredEdge.directed ? "→" : "↔"} {hoveredEdge.targetLabel}
              {hoveredEdge.mutual && (
                <span style={{ marginLeft: 5, color: "var(--accent)", fontWeight: 600 }}>⇄</span>
              )}
            </div>
            <div style={{ color: hoveredEdge.isCrossLink ? "var(--accent-cyan)" : viewMode === "focus" ? readableAccent : "var(--accent)", fontSize: 11, marginTop: 2 }}>
              {hoveredEdge.isCrossLink ? "Neighbor Cross-Link · " : ""}
              {hoveredEdge.context} · {hoveredEdge.directed ? `Strength ${Math.round(hoveredEdge.weight * 100)}%` : `${Math.round(hoveredEdge.weight * 100)}%`}
            </div>
            {hoveredEdge.reverseContext && (
              <div style={{ color: "var(--ink-secondary)", fontSize: 10.5, marginTop: 2 }}>
                Reverse ({hoveredEdge.targetLabel} → {hoveredEdge.sourceLabel}): {hoveredEdge.reverseContext}
              </div>
            )}
            <div style={{ color: "var(--ink-muted)", fontSize: 10.5, marginTop: 3 }}>
              {viewMode === "focus" && !hoveredEdge.isCrossLink
                ? `Click edge to traverse to ${hoveredEdge.sourceId === focusedNodeId ? hoveredEdge.targetLabel : hoveredEdge.sourceLabel}`
                : "Click edge to focus nearest node"}
            </div>
          </div>
        )}
      </div>

      {/* ── RIGHT RAIL DOCKED GRAPH INSPECTOR (Listening Booth + Right Rail) ── */}
      {focusedNode && (
        <aside
          className="graph-inspector-rail"
          aria-label={`${focusedNode.label} inspector`}
          style={{
            width: deckCollapsed ? 48 : "clamp(296px, 30vw, 356px)",
            flexShrink: 0,
            background: "var(--bg-surface)",
            borderLeft: "1px solid var(--border-subtle)",
            display: "flex",
            flexDirection: "column",
            overflow: "hidden",
            overscrollBehavior: "contain",
            zIndex: 25,
          }}
        >
          {deckCollapsed ? (
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                gap: 10,
                padding: "10px 6px",
                height: "100%",
              }}
            >
              <button
                type="button"
                className="btn"
                onClick={() => setDeckCollapsed(false)}
                style={{ padding: 6 }}
                aria-label="Expand inspector rail"
                title="Expand inspector rail"
              >
                <ChevronLeft size={14} />
              </button>
              {focusedNode.image_url ? (
                <img
                  src={focusedNode.image_url}
                  alt={focusedNode.label}
                  style={{ width: 32, height: 32, borderRadius: "50%", objectFit: "cover", border: `2px solid ${accent}` }}
                />
              ) : (
                <div
                  style={{
                    width: 32,
                    height: 32,
                    borderRadius: "50%",
                    background: accent,
                    color: "#0e0d0c",
                    display: "grid",
                    placeItems: "center",
                    fontWeight: 800,
                    fontSize: 11,
                  }}
                >
                  {focusedNode.label.slice(0, 2).toUpperCase()}
                </div>
              )}
              <button
                type="button"
                className="btn"
                onClick={returnToFullGraph}
                style={{ padding: 6, marginTop: "auto" }}
                aria-label="Close Focus View"
                title="Close Focus View (Esc)"
              >
                <X size={14} />
              </button>
            </div>
          ) : (
            <>
              {/* Right Rail Header */}
              <div
                style={{
                  display: "flex",
                  alignItems: "flex-start",
                  justifyContent: "space-between",
                  gap: 10,
                  padding: "12px 14px 10px",
                  borderBottom: "1px solid var(--border-subtle)",
                  flexShrink: 0,
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0, flex: 1 }}>
                  {focusedNode.image_url ? (
                    <img
                      src={focusedNode.image_url}
                      alt={focusedNode.label}
                      style={{ width: 42, height: 42, borderRadius: "50%", objectFit: "cover", border: `2px solid ${accent}`, flexShrink: 0 }}
                    />
                  ) : (
                    <div
                      style={{
                        width: 42,
                        height: 42,
                        borderRadius: "50%",
                        background: accent,
                        color: "#0e0d0c",
                        display: "grid",
                        placeItems: "center",
                        fontWeight: 800,
                        fontSize: 13,
                        flexShrink: 0,
                      }}
                    >
                      {focusedNode.label.slice(0, 2).toUpperCase()}
                    </div>
                  )}
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div
                      style={{
                        fontWeight: 700,
                        fontSize: 15,
                        color: "var(--ink-primary)",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {focusedNode.label}
                    </div>
                    <div style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 4, flexWrap: "wrap" }}>
                      {focusedNode.primary_genre && (
                        <span className="pill" style={{ fontSize: 10.5 }}>{focusedNode.primary_genre}</span>
                      )}
                      <span
                        className="pill mono"
                        style={{
                          fontSize: 10.5,
                          background: `${accent}20`,
                          borderColor: `${accent}55`,
                          color: readableAccent,
                        }}
                      >
                        {focusedNode.plays.toLocaleString()} {showLiveSpotify ? "score" : "plays"}
                      </span>
                    </div>
                  </div>
                </div>

                <div style={{ display: "flex", alignItems: "center", gap: 4, flexShrink: 0 }}>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => setDeckCollapsed(true)}
                    style={{ padding: 6 }}
                    aria-label="Collapse inspector rail"
                    title="Collapse inspector rail"
                  >
                    <ChevronRight size={14} />
                  </button>
                  <button
                    type="button"
                    className="btn"
                    onClick={returnToFullGraph}
                    style={{ padding: 6 }}
                    aria-label="Close Focus View"
                    title="Close Focus View (Esc)"
                  >
                    <X size={14} />
                  </button>
                </div>
              </div>

              {/* Right Rail Tabs */}
              <div style={{ padding: "8px 14px", borderBottom: "1px solid var(--border-subtle)", flexShrink: 0 }}>
                <div className="seg-control" style={{ width: "100%", display: "grid", gridTemplateColumns: "1fr 1fr 1fr" }}>
                  {(
                    [
                      {
                        id: "connections",
                        label: `Links (${
                          isDirected && directedPartition
                            ? directedPartition.outbound.length + directedPartition.inbound.length
                            : focusedNeighbors.length
                        })`,
                        icon: GitBranch,
                      },
                      { id: "timeline", label: "Timeline", icon: TrendingUp },
                      {
                        id: "info",
                        label: `${nodeType === "genre" ? "Genre" : nodeType === "track" ? "Track" : "Artist"}`,
                        icon: BookOpen,
                      },
                    ] as { id: InspectorTab; label: string; icon: React.ElementType }[]
                  ).map((t) => {
                    const Icon = t.icon;
                    const isActiveTab = inspectorTab === t.id;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        className={`seg-btn ${isActiveTab ? "active" : ""}`}
                        onClick={() => setInspectorTab(t.id)}
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          justifyContent: "center",
                          gap: 5,
                          fontSize: 11.5,
                          ...(isActiveTab
                            ? {
                                background: `${accent}22`,
                                color: readableAccent,
                                boxShadow: `inset 0 0 0 1px ${accent}55`,
                              }
                            : {}),
                        }}
                      >
                        <Icon size={12} /> {t.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Right Rail Scrollable Body */}
              <div style={{ flex: 1, padding: "12px 14px", overflowY: "auto", overscrollBehavior: "contain" }}>
                {inspectorTab === "connections" && (
                  <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                    {isDirected && directedPartition ? (
                      <>
                        {(
                          [
                            {
                              key: "outbound",
                              heading: `Chose Next (${directedPartition.outbound.length})`,
                              sub: `After ${focusedNode.label}, you chose`,
                              items: directedPartition.outbound,
                              arrow: "→",
                            },
                            {
                              key: "inbound",
                              heading: `Played Before (${directedPartition.inbound.length})`,
                              sub: `Led you to ${focusedNode.label}`,
                              items: directedPartition.inbound,
                              arrow: "←",
                            },
                          ] as const
                        ).map((group) => (
                          <div key={group.key} style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", padding: "2px 2px 0" }}>
                              <span style={{ fontSize: 11, fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.06em", color: "var(--ink-secondary)" }}>
                                {group.heading}
                              </span>
                              <span style={{ fontSize: 10.5, color: "var(--ink-muted)" }}>
                                {group.sub}
                              </span>
                            </div>
                            {group.items.map((nb) => {
                              const target = nodeById.get(nb.nodeId);
                              if (!target) return null;
                              const tCol = getNodeRingColor(target, colorBy);
                              return (
                                <button
                                  key={`${group.key}-${nb.nodeId}`}
                                  type="button"
                                  onClick={() => focusNode(nb.nodeId)}
                                  style={{
                                    width: "100%",
                                    padding: "9px 11px",
                                    borderRadius: 10,
                                    background: "rgba(245, 241, 234, 0.028)",
                                    border: "1px solid var(--border-subtle)",
                                    color: "var(--ink-primary)",
                                    cursor: "pointer",
                                    display: "flex",
                                    alignItems: "center",
                                    gap: 10,
                                    textAlign: "start",
                                  }}
                                >
                                  {target.image_url ? (
                                    <img
                                      src={target.image_url}
                                      alt={target.label}
                                      style={{ width: 32, height: 32, borderRadius: "50%", objectFit: "cover", border: `2px solid ${tCol}`, flexShrink: 0 }}
                                    />
                                  ) : (
                                    <div
                                      style={{
                                        width: 32,
                                        height: 32,
                                        borderRadius: "50%",
                                        background: tCol,
                                        color: "#0e0d0c",
                                        display: "grid",
                                        placeItems: "center",
                                        fontWeight: 700,
                                        fontSize: 11,
                                        flexShrink: 0,
                                      }}
                                    >
                                      {target.label.slice(0, 2).toUpperCase()}
                                    </div>
                                  )}
                                  <div style={{ minWidth: 0, flex: 1 }}>
                                    <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                                      <span style={{ fontWeight: 600, fontSize: 13, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                                        {target.label}
                                      </span>
                                      {nb.mutual && (
                                        <span className="mono" aria-label="Mutual transition" style={{ fontSize: 10.5, color: "var(--accent)", flexShrink: 0 }}>
                                          ⇄
                                        </span>
                                      )}
                                    </div>
                                    <div style={{ fontSize: 11, color: "var(--ink-muted)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                                      {nb.raw_count}×{nb.lift != null ? ` · ${nb.lift.toFixed(1)}× lift` : ""} · {target.primary_genre}
                                    </div>
                                  </div>
                                  <span className="mono" style={{ fontSize: 11.5, color: readableAccent, fontWeight: 600, flexShrink: 0 }}>
                                    {Math.round(nb.share_pct ?? 0)}% {group.arrow}
                                  </span>
                                </button>
                              );
                            })}
                            {group.items.length === 0 && (
                              <div style={{ fontSize: 11.5, color: "var(--ink-muted)", padding: "4px 2px" }}>
                                None above current threshold.
                              </div>
                            )}
                          </div>
                        ))}
                        {directedPartition.outbound.length === 0 && directedPartition.inbound.length === 0 && (
                          <div style={{ fontSize: 12.5, color: "var(--ink-muted)", padding: "4px 2px", lineHeight: 1.5 }}>
                            No intentional transitions above current threshold ({minEdgeWeight.toFixed(2)}). Open <strong>Tune</strong> to lower Edge Min or switch to <strong>All Non-Shuffle</strong>.
                          </div>
                        )}
                      </>
                    ) : (
                      <>
                        {focusedNeighbors.map((nb) => {
                          const target = nodeById.get(nb.neighborId);
                          if (!target) return null;
                          const tCol = getNodeRingColor(target, colorBy);
                          return (
                            <button
                              key={nb.neighborId}
                              type="button"
                              onClick={() => focusNode(nb.neighborId)}
                              style={{
                                width: "100%",
                                padding: "10px 11px",
                                borderRadius: 10,
                                background: "rgba(245, 241, 234, 0.028)",
                                border: "1px solid var(--border-subtle)",
                                color: "var(--ink-primary)",
                                cursor: "pointer",
                                display: "flex",
                                alignItems: "center",
                                gap: 10,
                                textAlign: "start",
                              }}
                            >
                              {target.image_url ? (
                                <img
                                  src={target.image_url}
                                  alt={target.label}
                                  style={{ width: 34, height: 34, borderRadius: "50%", objectFit: "cover", border: `2px solid ${tCol}`, flexShrink: 0 }}
                                />
                              ) : (
                                <div
                                  style={{
                                    width: 34,
                                    height: 34,
                                    borderRadius: "50%",
                                    background: tCol,
                                    color: "#0e0d0c",
                                    display: "grid",
                                    placeItems: "center",
                                    fontWeight: 700,
                                    fontSize: 11,
                                    flexShrink: 0,
                                  }}
                                >
                                  {target.label.slice(0, 2).toUpperCase()}
                                </div>
                              )}
                              <div style={{ minWidth: 0, flex: 1 }}>
                                <div style={{ fontWeight: 600, fontSize: 13, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                                  {target.label}
                                </div>
                                <div style={{ fontSize: 11, color: "var(--ink-muted)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                                  {nb.context} · {target.primary_genre}
                                </div>
                              </div>
                              <span className="mono" style={{ fontSize: 11.5, color: readableAccent, fontWeight: 600, flexShrink: 0 }}>
                                {Math.round(nb.weight * 100)}% →
                              </span>
                            </button>
                          );
                        })}
                        {focusedNeighbors.length === 0 && (
                          <div style={{ fontSize: 12.5, color: "var(--ink-muted)", padding: "8px 2px", lineHeight: 1.5 }}>
                            No edges above current threshold ({minEdgeWeight.toFixed(2)}). Open <strong>Tune</strong> to lower Edge Min.
                          </div>
                        )}
                      </>
                    )}
                  </div>
                )}

                {inspectorTab === "timeline" && (
                  <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
                    <div style={{ height: 175, minHeight: 150 }}>
                      {detailLoading ? (
                        <div className="loading-state">Loading timeline…</div>
                      ) : entityDetail && inspectorBuckets.length > 0 ? (
                        <InteractiveEntityTimeline
                          buckets={inspectorBuckets}
                          granularity={inspectorGranularity}
                          accent={readableAccent}
                          gradientId="graphDeckTimelineGrad"
                          sliceState={timelineSliceState}
                          onChangeSliceState={setTimelineSliceState}
                          loading={inspectorSliceLoading}
                          compact
                        />
                      ) : (
                        <div
                          className="kpi-card"
                          style={{ height: "100%", display: "flex", flexDirection: "column", justifyContent: "center", gap: 6 }}
                        >
                          <div style={{ fontWeight: 700, fontSize: 13.5 }}>
                            Live Window Momentum · Peak{" "}
                            <span style={{ color: readableAccent }}>{focusedNode.peak_month || "12m"}</span>
                          </div>
                          <div style={{ fontSize: 12, color: "var(--ink-secondary)" }}>
                            Rank Score <span className="mono">{focusedNode.plays}</span> across your Spotify 12m / 6m / 4w windows.
                          </div>
                          <div style={{ fontSize: 11.5, color: "var(--ink-muted)" }}>
                            Not present in the currently selected static export slice.
                          </div>
                        </div>
                      )}
                    </div>

                    <div
                      style={{
                        display: "flex",
                        flexDirection: "column",
                        gap: 6,
                        opacity: inspectorSliceLoading ? 0.65 : 1,
                        transition: "opacity 140ms ease",
                      }}
                    >
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
                        <span className="nav-section-label" style={{ padding: 0 }}>
                          {nodeType === "track"
                            ? "Track Stats"
                            : `Top ${inspectorMetrics?.children_type === "artist" ? "Artists" : "Tracks"}`}
                        </span>
                        <button
                          type="button"
                          className="btn"
                          style={{ padding: "3px 8px", fontSize: 11 }}
                          onClick={() => {
                            const scopeDiffersFromGlobal = Boolean(
                              effectiveStaticFilters &&
                                filters &&
                                (effectiveStaticFilters.startDate !== filters.startDate ||
                                  effectiveStaticFilters.endDate !== filters.endDate)
                            );
                            const handoffSlice =
                              scopeDiffersFromGlobal &&
                              timelineSliceState.zoomRange === null &&
                              timelineSliceState.selectedBucket !== null
                                ? createInheritedSliceState(timelineSliceState)
                                : cloneSliceState(timelineSliceState);
                            onInspect({
                              type: nodeType,
                              key: focusedNode.id,
                              initialTimelineSlice: handoffSlice,
                            });
                          }}
                        >
                          Full Drawer →
                        </button>
                      </div>

                      {inspectorMetrics && (inspectorActiveFilter || nodeType === "track") && (
                        <div
                          className="mono"
                          style={{
                            display: "flex",
                            flexWrap: "wrap",
                            alignItems: "center",
                            gap: 6,
                            padding: "6px 9px",
                            borderRadius: 8,
                            background: inspectorActiveFilter ? `${accent}18` : "rgba(245, 241, 234, 0.03)",
                            border: inspectorActiveFilter
                              ? `1px solid ${accent}44`
                              : "1px solid var(--border-subtle)",
                            fontSize: 11,
                            color: "var(--ink-secondary)",
                          }}
                        >
                          <strong style={{ color: "var(--ink-primary)" }}>
                            {inspectorMetrics.plays.toLocaleString()} {inspectorMetrics.plays === 1 ? "play" : "plays"}
                          </strong>
                          <span>· {inspectorMetrics.hours}h</span>
                          <span>· {Math.round(inspectorMetrics.skip_rate * 100)}% skip</span>
                          <span>· {Math.round(inspectorMetrics.shuffle_rate * 100)}% shuffle</span>
                        </div>
                      )}

                      {nodeType !== "track" &&
                        (inspectorMetrics?.top_children || []).slice(0, 6).map((c) => (
                          <button
                            key={c.key}
                            type="button"
                            onClick={() =>
                              onInspect({
                                type: inspectorMetrics?.children_type || "track",
                                key: c.key,
                                initialTimelineSlice: createInheritedSliceState(timelineSliceState),
                              })
                            }
                            style={{
                              width: "100%",
                              display: "flex",
                              justifyContent: "space-between",
                              alignItems: "center",
                              gap: 8,
                              padding: "7px 9px",
                              borderRadius: 8,
                              border: "1px solid transparent",
                              background: "rgba(245, 241, 234, 0.03)",
                              color: "var(--ink-primary)",
                              fontSize: 12,
                              cursor: "pointer",
                              textAlign: "start",
                            }}
                          >
                            <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{c.name}</span>
                            <span className="mono" style={{ color: "var(--ink-secondary)", flexShrink: 0 }}>
                              {c.plays} · {c.hours}h
                            </span>
                          </button>
                        ))}

                      {!detailLoading &&
                        inspectorActiveFilter &&
                        inspectorMetrics &&
                        (nodeType === "track" ? inspectorMetrics.plays === 0 : inspectorMetrics.top_children.length === 0) && (
                          <div
                            style={{
                              display: "flex",
                              alignItems: "center",
                              justifyContent: "space-between",
                              gap: 8,
                              fontSize: 11.5,
                              color: "var(--ink-muted)",
                              padding: "4px 2px",
                            }}
                          >
                            <span>No plays during {inspectorActiveFilter.label}.</span>
                            <button
                              type="button"
                              className="btn"
                              style={{ padding: "2px 7px", fontSize: 10.5 }}
                              onClick={() => setTimelineSliceState(resetTimelineSlice())}
                            >
                              Reset
                            </button>
                          </div>
                        )}

                      {!detailLoading &&
                        !inspectorActiveFilter &&
                        (!inspectorMetrics || inspectorMetrics.top_children.length === 0) && (
                          <div style={{ fontSize: 12, color: "var(--ink-muted)" }}>
                            Active {focusedNode.first_year}–{focusedNode.last_year} · {focusedNode.degree} graph links.
                          </div>
                        )}
                    </div>
                  </div>
                )}

                {inspectorTab === "info" && (
                  <EntityInfoTab
                    key={`${nodeType}:${focusedNode.id}`}
                    entityType={nodeType}
                    entityKey={focusedNode.id}
                    title={focusedNode.label}
                    subtitle={focusedNode.sublabel}
                    primaryGenre={focusedNode.primary_genre}
                    genres={focusedNode.genres}
                    plays={focusedNode.plays}
                    hours={focusedNode.hours}
                    firstYear={focusedNode.first_year}
                    lastYear={focusedNode.last_year}
                    degree={focusedNode.degree}
                    neighborLabels={focusedNeighborLabels}
                    detail={entityDetail}
                    showLiveSpotify={showLiveSpotify}
                    layout="vertical"
                    accent={readableAccent}
                    onClickGenre={(g) => onInspect({ type: "genre", key: g })}
                  />
                )}
              </div>
            </>
          )}
        </aside>
      )}
      </div>
    </div>
  );
};
