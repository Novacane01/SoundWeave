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
  Maximize2,
  Network,
  Pause,
  Play,
  RefreshCw,
  Search,
  Sparkles,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { api } from "../api";
import { colorForCommunity, colorForGenre } from "../colors";
import type {
  Dataset,
  GlobalFilters,
  GraphNode,
  GraphResponse,
  ScopeMode,
  SpotifyConnectionStatus,
} from "../types";
import type { SelectedEntity } from "./EntityDrawer";
import {
  EmptyLast12mCard,
  ScopeToggleBar,
  StaticFallbackBanner,
  useResolvedScope,
} from "./ScopeBar";
import { InfoTip, Tooltip } from "./Tooltip";

interface GraphLabViewProps {
  filters: GlobalFilters;
  activeDataset: Dataset;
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
  const [edgeMode, setEdgeMode] = useState<"session" | "era" | "genre">("session");
  const [liveEdgeMode, setLiveEdgeMode] = useState<"session" | "era" | "genre">("genre");
  const [colorBy, setColorBy] = useState<"community" | "genre">("community");
  const [topN, setTopN] = useState<number>(75);
  const [minPlays, setMinPlays] = useState<number>(5);
  const [minEdgeWeight, setMinEdgeWeight] = useState<number>(0.14);
  const [sessionGapMinutes, setSessionGapMinutes] = useState<number>(30);
  const [searchTerm, setSearchTerm] = useState<string>("");

  // Timeline year scrubber & playback
  const [availableYears, setAvailableYears] = useState<number[]>([]);
  const [playbackYear, setPlaybackYear] = useState<number | null>(null);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);

  const [graphData, setGraphData] = useState<GraphResponse | null>(null);
  const [liveRecentPlaysCount, setLiveRecentPlaysCount] = useState<number>(0);
  const [liveRefreshNonce, setLiveRefreshNonce] = useState<number>(0);
  const [loading, setLoading] = useState<boolean>(true);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [activeCommunity, setActiveCommunity] = useState<number | null>(null);

  const resolved = useResolvedScope(
    filters,
    activeDataset,
    spotifyStatus,
    scopeMode,
    useDatasetLatest12m
  );
  const { showLiveSpotify, showEmptyLast12mFallback, effectiveStaticFilters } = resolved;
  const activeEdgeMode = showLiveSpotify ? liveEdgeMode : edgeMode;
  const setActiveEdgeMode = (m: "session" | "era" | "genre") => {
    if (showLiveSpotify) {
      setLiveEdgeMode(m);
    } else {
      setEdgeMode(m);
    }
  };

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const simRef = useRef<Simulation<SimNode, SimLink> | null>(null);
  const nodesRef = useRef<SimNode[]>([]);
  const linksRef = useRef<SimLink[]>([]);
  const transformRef = useRef<{ x: number; y: number; k: number }>({ x: 0, y: 0, k: 0.78 });
  const dragStateRef = useRef<{
    mode: "none" | "pan" | "node";
    node: SimNode | null;
    startX: number;
    startY: number;
    moved: boolean;
  }>({ mode: "none", node: null, startX: 0, startY: 0, moved: false });

  const lastKeyRef = useRef<string>("");

  // Pause animated year playback when tab is hidden
  useEffect(() => {
    if (!isActive && isPlaying) {
      setIsPlaying(false);
    }
  }, [isActive, isPlaying]);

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
      });
      if (lastKeyRef.current === reqKey) return;

      let active = true;
      const timer = setTimeout(() => {
        setLoading(true);
        api
          .getSpotifyLiveGraph({
            nodeType,
            edgeMode: activeEdgeMode,
            topN,
            minEdgeWeight,
            sessionGapMinutes,
            refresh: liveRefreshNonce > 0,
          })
          .then((res) => {
            if (!active) return;
            lastKeyRef.current = reqKey;
            setGraphData(res);
            setLiveRecentPlaysCount(res.recent_plays_count || 0);
            setSelectedNodeId((prev) => (res.nodes.some((n) => n.id === prev) ? prev : null));
            setActiveCommunity(null);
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

    const overrideStart = playbackYear ? `${playbackYear}-01-01` : undefined;
    const overrideEnd = playbackYear ? `${playbackYear}-12-31` : undefined;
    const resolvedMinPlays = playbackYear ? Math.max(2, Math.floor(minPlays / 2)) : minPlays;
    const reqKey = JSON.stringify({
      mode: "static",
      effectiveStaticFilters,
      nodeType,
      edgeMode: activeEdgeMode,
      topN,
      minPlays: resolvedMinPlays,
      minEdgeWeight,
      sessionGapMinutes,
      overrideStart,
      overrideEnd,
      cacheEpoch,
    });
    if (lastKeyRef.current === reqKey) return;

    let active = true;
    const timer = setTimeout(() => {
      setLoading(true);
      api
        .getGraph(effectiveStaticFilters, {
          nodeType,
          edgeMode: activeEdgeMode,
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
          setSelectedNodeId((prev) => (res.nodes.some((n) => n.id === prev) ? prev : null));
          setActiveCommunity(null);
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
    topN,
    minPlays,
    minEdgeWeight,
    sessionGapMinutes,
    playbackYear,
    isActive,
    cacheEpoch,
    liveRefreshNonce,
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

  // Adjacency map for quick highlight & inspector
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

  // Matching search node IDs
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

  const getNodeColor = useCallback(
    (n: GraphNode) => {
      if (colorBy === "genre" && n.primary_genre && n.primary_genre !== "Unclassified") {
        return colorForGenre(n.primary_genre);
      }
      return colorForCommunity(n.community);
    },
    [colorBy]
  );

  // Render function for Canvas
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

    // Subtle studio dot grid in screen space
    ctx.fillStyle = "rgba(148, 163, 184, 0.08)";
    const gridStep = 34;
    for (let gx = (transformRef.current.x % gridStep + gridStep) % gridStep; gx < width; gx += gridStep) {
      for (let gy = (transformRef.current.y % gridStep + gridStep) % gridStep; gy < height; gy += gridStep) {
        ctx.fillRect(gx, gy, 1.2, 1.2);
      }
    }

    const { x: tx, y: ty, k } = transformRef.current;
    ctx.translate(width / 2 + tx, height / 2 + ty);
    ctx.scale(k, k);

    const focusId = hoveredNodeId || selectedNodeId;
    const focusNeighbors = new Set<string>();
    if (focusId) {
      focusNeighbors.add(focusId);
      for (const nb of adjacency.get(focusId) || []) {
        focusNeighbors.add(nb.neighborId);
      }
    }

    const hasSearch = searchMatches.size > 0;

    // Draw edges
    for (const link of linksRef.current) {
      const s = link.source as SimNode;
      const t = link.target as SimNode;
      if (s.x === undefined || t.x === undefined) continue;

      const isFocusEdge = focusId && (s.id === focusId || t.id === focusId);
      const isCommDimmed =
        activeCommunity !== null && s.community !== activeCommunity && t.community !== activeCommunity;
      const isSearchDimmed = hasSearch && !searchMatches.has(s.id) && !searchMatches.has(t.id);

      let alpha = 0.14 + link.weight * 0.34;
      let stroke = "rgba(148, 163, 184, 1)";
      if (focusId) {
        if (isFocusEdge) {
          alpha = 0.65 + link.weight * 0.35;
          stroke = "#1ed760";
        } else {
          alpha = 0.035;
        }
      } else if (isCommDimmed || isSearchDimmed) {
        alpha = 0.03;
      }

      ctx.beginPath();
      ctx.moveTo(s.x, s.y);
      ctx.lineTo(t.x, t.y);
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = stroke;
      ctx.lineWidth = (isFocusEdge ? 1.4 + link.weight * 2.6 : 0.7 + link.weight * 1.8) / Math.sqrt(k);
      ctx.stroke();
    }

    ctx.globalAlpha = 1;

    // Draw nodes
    for (const node of nodesRef.current) {
      const col = getNodeColor(node);
      const isSelected = node.id === selectedNodeId;
      const isHovered = node.id === hoveredNodeId;
      const isSearchHit = searchMatches.has(node.id);
      const isDimmed =
        (focusId && !focusNeighbors.has(node.id)) ||
        (activeCommunity !== null && node.community !== activeCommunity) ||
        (hasSearch && !isSearchHit);

      ctx.save();
      ctx.globalAlpha = isDimmed ? 0.16 : 0.96;

      // Glow ring for highlighted nodes
      if (isSelected || isHovered || isSearchHit) {
        ctx.beginPath();
        ctx.arc(node.x, node.y, node.radius + 5 / Math.sqrt(k), 0, Math.PI * 2);
        ctx.fillStyle = `${col}38`;
        ctx.fill();
      }

      ctx.beginPath();
      ctx.arc(node.x, node.y, node.radius, 0, Math.PI * 2);
      ctx.fillStyle = col;
      ctx.fill();

      ctx.lineWidth = (isSelected || isHovered ? 2.4 : 1.1) / Math.sqrt(k);
      ctx.strokeStyle = isSelected || isHovered || isSearchHit ? "#ffffff" : "rgba(8, 11, 15, 0.85)";
      ctx.stroke();

      // Label rendering (show labels for prominent nodes, hovered/selected/search hits, or when zoomed in)
      const showLabel =
        isSelected ||
        isHovered ||
        isSearchHit ||
        (focusId && focusNeighbors.has(node.id)) ||
        node.radius >= 11.5 ||
        k >= 1.35;

      if (showLabel && !isDimmed) {
        const fontSize = Math.max(9.5, Math.min(13.5, 11 / Math.pow(k, 0.35)));
        ctx.font = `${isSelected || isHovered ? "600" : "500"} ${fontSize}px Inter, sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "top";
        const labelText = node.label.length > 24 ? `${node.label.slice(0, 22)}…` : node.label;
        const ly = node.y + node.radius + 4 / Math.sqrt(k);

        ctx.fillStyle = "rgba(8, 11, 15, 0.82)";
        const tw = ctx.measureText(labelText).width;
        ctx.fillRect(node.x - tw / 2 - 3, ly - 1, tw + 6, fontSize + 3);

        ctx.fillStyle = isSelected || isHovered ? "#ffffff" : "#e2e8f0";
        ctx.fillText(labelText, node.x, ly);
      }

      ctx.restore();
    }

    ctx.restore();
  }, [adjacency, activeCommunity, getNodeColor, hoveredNodeId, searchMatches, selectedNodeId]);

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
      const dist = 120 + (i % 5) * 28;
      return {
        ...n,
        radius: 5.5 + Math.sqrt(n.plays / maxPlays) * 16.5,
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
          .distance((d) => 125 - d.weight * 65)
          .strength((d) => 0.15 + d.weight * 0.55)
      )
      .force("charge", forceManyBody<SimNode>().strength(-180))
      .force("center", forceCenter(0, 0))
      .force("x", forceX<SimNode>(0).strength(0.06))
      .force("y", forceY<SimNode>(0).strength(0.06))
      .force("collide", forceCollide<SimNode>().radius((d) => d.radius + 9))
      .alphaDecay(0.032)
      .on("tick", () => {
        drawCanvas();
      });

    simRef.current = sim;
    drawCanvas();

    return () => {
      sim.stop();
    };
  }, [graphData]); // eslint-disable-line react-hooks/exhaustive-deps

  // Redraw when hover/selection/color/search changes
  useEffect(() => {
    drawCanvas();
  }, [drawCanvas]);

  // Resize observer for high-DPI canvas (re-syncs cleanly when hidden tab becomes active)
  useEffect(() => {
    if (!isActive) return;
    const resize = () => {
      const canvas = canvasRef.current;
      const container = containerRef.current;
      if (!canvas || !container) return;
      const rect = container.getBoundingClientRect();
      if (rect.width < 10 || rect.height < 10) return;
      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.max(300, Math.floor(rect.width * dpr));
      canvas.height = Math.max(420, Math.floor(rect.height * dpr));
      canvas.style.width = `${rect.width}px`;
      canvas.style.height = `${rect.height}px`;
      drawCanvas();
    };
    const raf = requestAnimationFrame(resize);
    window.addEventListener("resize", resize);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", resize);
    };
  }, [drawCanvas, isActive, showEmptyLast12mFallback, showLiveSpotify]);

  // Screen <-> World coordinate helpers
  const screenToWorld = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    const { x: tx, y: ty, k } = transformRef.current;
    return {
      wx: (sx - rect.width / 2 - tx) / k,
      wy: (sy - rect.height / 2 - ty) / k,
    };
  };

  const findNodeAt = (wx: number, wy: number): SimNode | null => {
    for (let i = nodesRef.current.length - 1; i >= 0; i--) {
      const n = nodesRef.current[i];
      const dx = wx - n.x;
      const dy = wy - n.y;
      const hitR = n.radius + 5 / Math.sqrt(transformRef.current.k);
      if (dx * dx + dy * dy <= hitR * hitR) return n;
    }
    return null;
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const { wx, wy } = screenToWorld(e.clientX, e.clientY);
    const hit = findNodeAt(wx, wy);
    if (hit) {
      dragStateRef.current = { mode: "node", node: hit, startX: e.clientX, startY: e.clientY, moved: false };
      hit.fx = hit.x;
      hit.fy = hit.y;
      simRef.current?.alphaTarget(0.25).restart();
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
      if (Math.hypot(e.clientX - ds.startX, e.clientY - ds.startY) > 4) ds.moved = true;
      drawCanvas();
      return;
    }
    if (ds.mode === "pan") {
      const dx = e.clientX - ds.startX;
      const dy = e.clientY - ds.startY;
      ds.startX = e.clientX;
      ds.startY = e.clientY;
      if (Math.abs(dx) > 1 || Math.abs(dy) > 1) ds.moved = true;
      transformRef.current.x += dx;
      transformRef.current.y += dy;
      drawCanvas();
      return;
    }

    const { wx, wy } = screenToWorld(e.clientX, e.clientY);
    const hit = findNodeAt(wx, wy);
    setHoveredNodeId(hit ? hit.id : null);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const ds = dragStateRef.current;
    if (ds.mode === "node" && ds.node) {
      if (!ds.moved) {
        setSelectedNodeId(ds.node.id);
      }
      ds.node.fx = null;
      ds.node.fy = null;
      simRef.current?.alphaTarget(0);
    } else if (ds.mode === "pan" && !ds.moved) {
      setSelectedNodeId(null);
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
    const nextK = Math.max(0.28, Math.min(4.2, transformRef.current.k * factor));
    transformRef.current.k = nextK;
    drawCanvas();
  };

  const zoomBy = (factor: number) => {
    transformRef.current.k = Math.max(0.28, Math.min(4.2, transformRef.current.k * factor));
    drawCanvas();
  };

  const resetCamera = () => {
    transformRef.current = { x: 0, y: 0, k: 0.78 };
    drawCanvas();
  };

  const focusNode = (id: string) => {
    const simNode = nodesRef.current.find((n) => n.id === id);
    if (!simNode) return;
    setSelectedNodeId(id);
    transformRef.current = {
      x: -simNode.x * 1.45,
      y: -simNode.y * 1.45,
      k: 1.45,
    };
    drawCanvas();
  };

  const selectedNode = selectedNodeId ? nodeById.get(selectedNodeId) || null : null;
  const selectedNeighbors = selectedNodeId ? adjacency.get(selectedNodeId) || [] : [];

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
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      {modeSwitcherBar}

      {scopeMode === "last12m" && !resolved.isSpotifyConnected && (
        <StaticFallbackBanner
          resolved={resolved}
          useDatasetLatest12m={useDatasetLatest12m}
          onResetDatasetLatest12m={() => onChangeUseDatasetLatest12m(false)}
          onGoToConnect={onGoToEnrichment}
        />
      )}

      {/* Control Toolbar */}
      <div
        className="card"
        style={{
          padding: "14px 18px",
          borderColor: showLiveSpotify ? "rgba(30,215,96,0.28)" : undefined,
        }}
      >
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 6, marginRight: 4 }}>
              <Network size={16} color="#1ed760" />
              <strong style={{ fontFamily: "var(--font-display)", fontSize: 15 }}>
                {showLiveSpotify ? "Live Relationship Graph" : "Relationship Graph Lab"}
              </strong>
            </div>

            <div className="seg-control">
              {(["artist", "track", "genre"] as const).map((nt) => (
                <button
                  key={nt}
                  className={`seg-btn ${nodeType === nt ? "active" : ""}`}
                  onClick={() => setNodeType(nt)}
                  style={{ textTransform: "capitalize" }}
                >
                  {nt}s
                </button>
              ))}
            </div>

            <div className="seg-control">
              <Tooltip
                content={
                  showLiveSpotify
                    ? `Connects nodes co-played in your locally archived Spotify recent sessions (${liveRecentPlaysCount} plays archived).`
                    : "Connects nodes played within 4 tracks of each other in the same listening session, normalized by geometric mean of plays."
                }
              >
                <button
                  className={`seg-btn ${activeEdgeMode === "session" ? "active" : ""}`}
                  onClick={() => setActiveEdgeMode("session")}
                >
                  {showLiveSpotify ? "Recent Sessions" : "Session Co-listening"}
                </button>
              </Tooltip>
              <Tooltip
                content={
                  showLiveSpotify
                    ? "Connects nodes whose rank intensity peaks across the same Spotify windows (12m / 6m / 4w) plus genre affinity."
                    : "Connects nodes whose monthly listening curves peak during the same eras (cosine similarity over monthly plays)."
                }
              >
                <button
                  className={`seg-btn ${activeEdgeMode === "era" ? "active" : ""}`}
                  onClick={() => setActiveEdgeMode("era")}
                >
                  {showLiveSpotify ? "Window Momentum" : "Era Co-occurrence"}
                </button>
              </Tooltip>
              <Tooltip content="Connects nodes sharing overlapping subgenre & broad genre tags (weighted cosine similarity, or shared-artist overlap in Genres mode).">
                <button
                  className={`seg-btn ${activeEdgeMode === "genre" ? "active" : ""}`}
                  onClick={() => setActiveEdgeMode("genre")}
                >
                  Shared Genres
                </button>
              </Tooltip>
            </div>

            <div className="seg-control">
              <Tooltip content="Color nodes by automatically detected communities (Weighted Label Propagation).">
                <button
                  className={`seg-btn ${colorBy === "community" ? "active" : ""}`}
                  onClick={() => setColorBy("community")}
                >
                  Color: Cluster
                </button>
              </Tooltip>
              <Tooltip content="Color nodes by their primary broad genre (falls back to cluster color if unclassified).">
                <button
                  className={`seg-btn ${colorBy === "genre" ? "active" : ""}`}
                  onClick={() => setColorBy("genre")}
                >
                  Color: Genre
                </button>
              </Tooltip>
            </div>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            {showLiveSpotify && (
              <button
                className="btn"
                onClick={() => setLiveRefreshNonce((n) => n + 1)}
                disabled={loading}
                style={{ padding: "5px 10px", fontSize: 12 }}
              >
                <RefreshCw size={13} className={loading ? "spin-icon" : undefined} />
                Sync
              </button>
            )}
            <div style={{ position: "relative" }}>
              <Search
                size={13}
                style={{ position: "absolute", left: 9, top: "50%", transform: "translateY(-50%)", color: "var(--text-muted)" }}
              />
              <input
                className="input"
                placeholder="Search node..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                style={{ paddingLeft: 28, width: 170 }}
              />
            </div>
          </div>
        </div>

        {/* Sliders Row */}
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: 18,
            alignItems: "center",
            marginTop: 12,
            paddingTop: 12,
            borderTop: "1px solid var(--border-subtle)",
            fontSize: 12,
            color: "var(--text-secondary)",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
            <span style={{ display: "inline-flex", alignItems: "center" }}>
              Top Nodes
              <InfoTip content="Maximum number of top nodes included in the graph (20–150). Fewer nodes = cleaner layout." />
            </span>
            <input type="range" min={20} max={150} step={5} value={topN} onChange={(e) => setTopN(Number(e.target.value))} style={{ width: 88 }} />
            <span className="mono" style={{ color: "var(--text-primary)", minWidth: 26 }}>{topN}</span>
          </div>

          {!showLiveSpotify && (
            <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
              <span style={{ display: "inline-flex", alignItems: "center" }}>
                Min Plays
                <InfoTip content="Minimum play count required for a node to enter the graph. Automatically halved (min 2) when viewing a single year." />
              </span>
              <input type="range" min={1} max={40} value={minPlays} onChange={(e) => setMinPlays(Number(e.target.value))} style={{ width: 78 }} />
              <span className="mono" style={{ color: "var(--text-primary)", minWidth: 20 }}>{minPlays}</span>
            </div>
          )}

          <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
            <span style={{ display: "inline-flex", alignItems: "center" }}>
              Edge Threshold
              <InfoTip content="Minimum normalized connection strength (0.04–0.75) needed to draw an edge. Raise to isolate tight clusters; lower to reveal looser bridges." />
            </span>
            <input
              type="range"
              min={0.04}
              max={0.75}
              step={0.02}
              value={minEdgeWeight}
              onChange={(e) => setMinEdgeWeight(Number(e.target.value))}
              style={{ width: 88 }}
            />
            <span className="mono" style={{ color: "var(--text-primary)", minWidth: 32 }}>{minEdgeWeight.toFixed(2)}</span>
          </div>

          {activeEdgeMode === "session" && (
            <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
              <span style={{ display: "inline-flex", alignItems: "center" }}>
                Session Gap
                <InfoTip content="Maximum minutes between plays to count them as part of the same listening session." />
              </span>
              <input
                type="range"
                min={5}
                max={90}
                step={5}
                value={sessionGapMinutes}
                onChange={(e) => setSessionGapMinutes(Number(e.target.value))}
                style={{ width: 78 }}
              />
              <span className="mono" style={{ color: "var(--text-primary)", minWidth: 32 }}>{sessionGapMinutes}m</span>
            </div>
          )}

          {/* Animated Year Playback Scrubber (static mode only) */}
          {!showLiveSpotify && availableYears.length > 1 && (
            <div
              style={{
                marginLeft: "auto",
                display: "flex",
                alignItems: "center",
                gap: 8,
                padding: "4px 10px",
                borderRadius: 8,
                background: "rgba(30,215,96,0.06)",
                border: "1px solid rgba(30,215,96,0.18)",
              }}
            >
              <Tooltip content="Step through your listening history year-by-year to watch clusters form and shift. Drag the slider to leftmost for All Years.">
                <button
                  className="btn btn-primary"
                  style={{ padding: "4px 9px", fontSize: 11.5 }}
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
                min={0}
                max={availableYears.length}
                value={playbackYear === null ? 0 : availableYears.indexOf(playbackYear) + 1}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  setIsPlaying(false);
                  setPlaybackYear(v === 0 ? null : availableYears[v - 1]);
                }}
                style={{ width: 105 }}
              />
              <span className="mono" style={{ color: "var(--accent-emerald)", fontWeight: 600, minWidth: 56 }}>
                {playbackYear ?? "All Yrs"}
              </span>
            </div>
          )}
        </div>
      </div>

      {showLiveSpotify && activeEdgeMode === "session" && (graphData?.stats.edge_count ?? 0) < 3 && (
        <div className="notice-banner" style={{ marginBottom: 0 }}>
          <div>
            <strong>Recent Sessions graph uses your locally archived Spotify plays</strong> ({liveRecentPlaysCount} archived so far).
            Switch to <strong>Shared Genres</strong> or <strong>Window Momentum</strong> for a rich live graph right now, or keep syncing over time to grow session links.
          </div>
          <div style={{ display: "flex", gap: 8, flexShrink: 0 }}>
            <button className="btn btn-primary" onClick={() => setLiveEdgeMode("genre")}>
              Shared Genres
            </button>
            <button className="btn" onClick={() => setLiveEdgeMode("era")}>
              Window Momentum
            </button>
          </div>
        </div>
      )}

      {graphData?.stats.needs_genre_enrichment && (
        <div className="notice-banner" style={{ marginBottom: 0 }}>
          <div>
            <strong>Genre graph needs enriched genre tags.</strong> Switch Edge Mode to{" "}
            <strong>Session Co-listening</strong> or <strong>Era Co-occurrence</strong> to explore right now, or run Enrichment to populate genres!
          </div>
          <button className="btn btn-primary" onClick={onGoToEnrichment}>
            <Sparkles size={14} /> Enrich Genres
          </button>
        </div>
      )}

      {/* Main Graph Canvas + Inspector Panel */}
      <div style={{ display: "grid", gridTemplateColumns: "1fr 320px", gap: 14, minHeight: 480, height: "calc(100vh - 290px)" }}>
        <div
          ref={containerRef}
          className="card"
          style={{
            padding: 0,
            position: "relative",
            overflow: "hidden",
            minHeight: 480,
            height: "100%",
            background: "radial-gradient(circle at 50% 45%, rgba(20, 29, 43, 0.92), rgba(8, 11, 16, 0.98))",
          }}
        >
          <canvas
            ref={canvasRef}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onWheel={handleWheel}
            style={{ display: "block", cursor: hoveredNodeId ? "pointer" : "grab", touchAction: "none" }}
          />

          {/* Top-left telemetry badge */}
          <div
            style={{
              position: "absolute",
              top: 12,
              left: 12,
              display: "flex",
              gap: 6,
              pointerEvents: "none",
            }}
          >
            <span className="pill" style={{ background: "rgba(8,11,15,0.82)" }}>
              <span className="mono" style={{ color: "var(--accent-emerald)" }}>{graphData?.stats.node_count ?? 0}</span> nodes
            </span>
            <span className="pill" style={{ background: "rgba(8,11,15,0.82)" }}>
              <span className="mono" style={{ color: "var(--accent-cyan)" }}>{graphData?.stats.edge_count ?? 0}</span> edges
            </span>
            <span className="pill" style={{ background: "rgba(8,11,15,0.82)" }}>
              <span className="mono">{graphData?.stats.community_count ?? 0}</span> clusters
            </span>
            {loading && <span className="pill pill-emerald">Updating...</span>}
          </div>

          {/* Bottom-right zoom controls */}
          <div style={{ position: "absolute", bottom: 12, right: 12, display: "flex", gap: 6 }}>
            <Tooltip content="Zoom in">
              <button className="btn" onClick={() => zoomBy(1.25)} style={{ padding: 7 }}>
                <ZoomIn size={14} />
              </button>
            </Tooltip>
            <Tooltip content="Zoom out">
              <button className="btn" onClick={() => zoomBy(0.8)} style={{ padding: 7 }}>
                <ZoomOut size={14} />
              </button>
            </Tooltip>
            <Tooltip content="Reset camera position & zoom">
              <button className="btn" onClick={resetCamera} style={{ padding: 7 }}>
                <Maximize2 size={14} />
              </button>
            </Tooltip>
          </div>

          {/* Hover hint */}
          <div
            style={{
              position: "absolute",
              bottom: 12,
              left: 12,
              fontSize: 11,
              color: "var(--text-muted)",
              pointerEvents: "none",
              background: "rgba(8,11,15,0.7)",
              padding: "4px 8px",
              borderRadius: 6,
            }}
          >
            Drag nodes · Scroll to zoom · Click any node to inspect connections
          </div>
        </div>

        {/* Right Inspector & Cluster Legend */}
        <div className="card" style={{ display: "flex", flexDirection: "column", gap: 14, maxHeight: 620, overflowY: "auto" }}>
          {selectedNode ? (
            <>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                <span className="pill pill-emerald" style={{ textTransform: "uppercase", fontSize: 10 }}>
                  Selected {nodeType}
                </span>
                <button
                  className="btn"
                  style={{ padding: "4px 9px", fontSize: 11.5 }}
                  onClick={() => onInspect({ type: nodeType, key: selectedNode.id })}
                >
                  Full Timeline →
                </button>
              </div>

              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                {selectedNode.image_url ? (
                  <img src={selectedNode.image_url} alt={selectedNode.label} className="thumb" style={{ width: 44, height: 44 }} />
                ) : (
                  <div
                    className="thumb-placeholder"
                    style={{
                      width: 44,
                      height: 44,
                      borderColor: getNodeColor(selectedNode),
                      color: getNodeColor(selectedNode),
                    }}
                  >
                    {selectedNode.label.slice(0, 1).toUpperCase()}
                  </div>
                )}
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 700, fontSize: 15, fontFamily: "var(--font-display)" }}>
                    {selectedNode.label}
                  </div>
                  <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>{selectedNode.sublabel}</div>
                </div>
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                <div className="kpi-card" style={{ padding: 10 }}>
                  <div className="kpi-label">{showLiveSpotify ? "Rank Score" : "Plays"}</div>
                  <div className="kpi-value" style={{ fontSize: 17 }}>{selectedNode.plays.toLocaleString()}</div>
                </div>
                <div className="kpi-card" style={{ padding: 10 }}>
                  <div className="kpi-label">{showLiveSpotify ? "Peak Window" : "Hours"}</div>
                  <div className="kpi-value" style={{ fontSize: 17 }}>
                    {showLiveSpotify ? selectedNode.peak_month || "12m" : `${selectedNode.hours}h`}
                  </div>
                </div>
              </div>

              <div style={{ display: "flex", flexWrap: "wrap", gap: 5 }}>
                {!showLiveSpotify && <span className="pill">Active {selectedNode.first_year}–{selectedNode.last_year}</span>}
                {!showLiveSpotify && selectedNode.peak_month && <span className="pill">Peak {selectedNode.peak_month}</span>}
                <span className="pill">{selectedNode.degree} links</span>
              </div>

              {selectedNode.genres.length > 0 && (
                <div style={{ display: "flex", flexWrap: "wrap", gap: 5 }}>
                  {selectedNode.genres.map((g) => (
                    <span key={g} className="pill" style={{ fontSize: 10.5 }}>
                      {g}
                    </span>
                  ))}
                </div>
              )}

              <div>
                <div className="nav-section-label" style={{ padding: 0, marginBottom: 8 }}>
                  Strongest Connections ({selectedNeighbors.length})
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  {selectedNeighbors.slice(0, 12).map((nb) => {
                    const targetNode = nodeById.get(nb.neighborId);
                    if (!targetNode) return null;
                    return (
                      <div
                        key={nb.neighborId}
                        onClick={() => focusNode(nb.neighborId)}
                        style={{
                          padding: "8px 10px",
                          borderRadius: 8,
                          background: "rgba(255,255,255,0.035)",
                          border: "1px solid var(--border-subtle)",
                          cursor: "pointer",
                        }}
                      >
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
                          <span style={{ fontWeight: 600, fontSize: 12.5, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                            {targetNode.label}
                          </span>
                          <span className="mono" style={{ fontSize: 11, color: "var(--accent-emerald)" }}>
                            {Math.round(nb.weight * 100)}%
                          </span>
                        </div>
                        <div style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 2 }}>{nb.context}</div>
                      </div>
                    );
                  })}
                  {selectedNeighbors.length === 0 && (
                    <div style={{ fontSize: 12, color: "var(--text-muted)" }}>
                      No edges above current threshold ({minEdgeWeight.toFixed(2)}). Try lowering Edge Threshold.
                    </div>
                  )}
                </div>
              </div>
            </>
          ) : (
            <>
              <div>
                <h3 className="card-title" style={{ fontSize: 14 }}>Detected Clusters</h3>
                <p className="card-sub">Click a cluster to isolate it, or click any node in the graph to inspect.</p>
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                {(graphData?.communities || []).slice(0, 14).map((c) => {
                  const col = colorForCommunity(c.id);
                  const active = activeCommunity === c.id;
                  return (
                    <button
                      key={c.id}
                      onClick={() => setActiveCommunity(active ? null : c.id)}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 8,
                        padding: "8px 10px",
                        borderRadius: 8,
                        border: active ? `1px solid ${col}` : "1px solid var(--border-subtle)",
                        background: active ? `${col}1c` : "rgba(255,255,255,0.025)",
                        color: "var(--text-primary)",
                        cursor: "pointer",
                        textAlign: "left",
                        fontSize: 12,
                      }}
                    >
                      <span style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
                        <span style={{ width: 9, height: 9, borderRadius: 99, background: col, flexShrink: 0 }} />
                        <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{c.name}</span>
                      </span>
                      <span className="mono" style={{ color: "var(--text-muted)", fontSize: 11 }}>{c.size}</span>
                    </button>
                  );
                })}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
