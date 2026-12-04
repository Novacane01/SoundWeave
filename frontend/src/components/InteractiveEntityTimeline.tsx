import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, RotateCcw, X, ZoomIn } from "lucide-react";
import {
  Area,
  AreaChart,
  ReferenceArea,
  ReferenceDot,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { api } from "../api";
import type {
  EntityDetail,
  EntityTimelineBucket,
  EntityTimelineGranularity,
  EntityTimelineSlice,
  GlobalFilters,
} from "../types";
import {
  commitDragRange,
  drillIntoBucket,
  getActiveFilterRange,
  resetTimelineSlice,
  toggleBucketSelection,
  zoomBack,
  type ActiveTimelineFilter,
  type TimelineSliceState,
} from "./timelineSliceState";

export interface EffectiveEntitySliceMetrics {
  plays: number;
  hours: number;
  skip_rate: number;
  shuffle_rate: number;
  peak_label: string | null;
  peak_plays: number;
  children_type: "artist" | "track";
  top_children: { key: string; name: string; plays: number; hours: number }[];
}

interface UseEntityTimelineSliceArgs {
  entityType: "artist" | "track" | "album" | "genre" | null;
  entityKey: string | null;
  filters: GlobalFilters;
  detail: EntityDetail | null;
  sliceState: TimelineSliceState;
  cacheEpoch: number;
}

export function useEntityTimelineSlice({
  entityType,
  entityKey,
  filters,
  detail,
  sliceState,
  cacheEpoch,
}: UseEntityTimelineSliceArgs): {
  buckets: EntityTimelineBucket[];
  granularity: EntityTimelineGranularity;
  activeFilter: ActiveTimelineFilter | null;
  isSliceLoading: boolean;
  metrics: EffectiveEntitySliceMetrics | null;
} {
  const [viewportSlice, setViewportSlice] = useState<EntityTimelineSlice | null>(null);
  const [viewportLoading, setViewportLoading] = useState(false);
  const [bucketSlice, setBucketSlice] = useState<EntityTimelineSlice | null>(null);
  const [bucketLoading, setBucketLoading] = useState(false);

  const zoomStart = sliceState.zoomRange?.startDate ?? null;
  const zoomEnd = sliceState.zoomRange?.endDate ?? null;
  const bucketStart = sliceState.selectedBucket?.start_date ?? null;
  const bucketEnd = sliceState.selectedBucket?.end_date ?? null;

  useEffect(() => {
    if (!entityType || !entityKey || !zoomStart || !zoomEnd) {
      setViewportSlice(null);
      setViewportLoading(false);
      return;
    }
    let active = true;
    setViewportLoading(true);
    api
      .getEntityTimelineSlice(filters, {
        entityType,
        key: entityKey,
        sliceStart: zoomStart,
        sliceEnd: zoomEnd,
        includeTimeline: true,
      })
      .then((res) => {
        if (active) setViewportSlice(res);
      })
      .catch(() => {
        if (active) setViewportSlice(null);
      })
      .finally(() => {
        if (active) setViewportLoading(false);
      });
    return () => {
      active = false;
    };
  }, [entityType, entityKey, filters, zoomStart, zoomEnd, cacheEpoch]);

  useEffect(() => {
    if (!entityType || !entityKey || !bucketStart || !bucketEnd) {
      setBucketSlice(null);
      setBucketLoading(false);
      return;
    }
    let active = true;
    setBucketLoading(true);
    api
      .getEntityTimelineSlice(filters, {
        entityType,
        key: entityKey,
        sliceStart: bucketStart,
        sliceEnd: bucketEnd,
        includeTimeline: false,
      })
      .then((res) => {
        if (active) setBucketSlice(res);
      })
      .catch(() => {
        if (active) setBucketSlice(null);
      })
      .finally(() => {
        if (active) setBucketLoading(false);
      });
    return () => {
      active = false;
    };
  }, [entityType, entityKey, filters, bucketStart, bucketEnd, cacheEpoch]);

  const activeFilter = useMemo(() => getActiveFilterRange(sliceState), [sliceState]);

  const viewportMatchesEntity =
    viewportSlice !== null &&
    viewportSlice.entity_type === entityType &&
    viewportSlice.key === entityKey;
  const bucketMatchesEntity =
    bucketSlice !== null &&
    bucketSlice.entity_type === entityType &&
    bucketSlice.key === entityKey;

  const buckets = useMemo(() => {
    if (sliceState.zoomRange && viewportMatchesEntity && viewportSlice.timeline.length > 0) {
      return viewportSlice.timeline;
    }
    return detail?.timeline ?? [];
  }, [sliceState.zoomRange, viewportMatchesEntity, viewportSlice, detail]);

  const granularity: EntityTimelineGranularity = useMemo(() => {
    if (sliceState.zoomRange && viewportMatchesEntity) {
      return viewportSlice.granularity;
    }
    return detail?.timeline_granularity ?? "month";
  }, [sliceState.zoomRange, viewportMatchesEntity, viewportSlice, detail]);

  const metrics: EffectiveEntitySliceMetrics | null = useMemo(() => {
    if (!detail) return null;
    if (sliceState.selectedBucket && bucketMatchesEntity) {
      return {
        plays: bucketSlice.plays,
        hours: bucketSlice.hours,
        skip_rate: bucketSlice.skip_rate,
        shuffle_rate: bucketSlice.shuffle_rate,
        peak_label: bucketSlice.peak_label,
        peak_plays: bucketSlice.peak_plays,
        children_type: bucketSlice.children_type,
        top_children: bucketSlice.top_children,
      };
    }
    if (sliceState.zoomRange && viewportMatchesEntity) {
      return {
        plays: viewportSlice.plays,
        hours: viewportSlice.hours,
        skip_rate: viewportSlice.skip_rate,
        shuffle_rate: viewportSlice.shuffle_rate,
        peak_label: viewportSlice.peak_label,
        peak_plays: viewportSlice.peak_plays,
        children_type: viewportSlice.children_type,
        top_children: viewportSlice.top_children,
      };
    }
    return {
      plays: detail.plays,
      hours: detail.hours,
      skip_rate: detail.skip_rate,
      shuffle_rate: detail.shuffle_rate,
      peak_label: detail.peak_label ?? detail.peak_month,
      peak_plays: detail.peak_month_plays,
      children_type: detail.children_type,
      top_children: detail.top_children,
    };
  }, [detail, sliceState.selectedBucket, sliceState.zoomRange, bucketMatchesEntity, bucketSlice, viewportMatchesEntity, viewportSlice]);

  return {
    buckets,
    granularity,
    activeFilter,
    isSliceLoading: viewportLoading || bucketLoading,
    metrics,
  };
}

interface RechartsMouseEvent {
  activeLabel?: string | number;
  activeTooltipIndex?: number;
  activePayload?: Array<{ payload?: EntityTimelineBucket }>;
}

const DOUBLE_CLICK_MS = 320;

const GRANULARITY_LABELS: Record<EntityTimelineGranularity, string> = {
  month: "Monthly",
  week: "Weekly",
  day: "Daily",
};

interface InteractiveEntityTimelineProps {
  buckets: EntityTimelineBucket[];
  granularity: EntityTimelineGranularity;
  accent: string;
  gradientId: string;
  sliceState: TimelineSliceState;
  onChangeSliceState: (next: TimelineSliceState) => void;
  loading?: boolean;
  compact?: boolean;
  height?: number | string;
}

export const InteractiveEntityTimeline: React.FC<InteractiveEntityTimelineProps> = ({
  buckets,
  granularity,
  accent,
  gradientId,
  sliceState,
  onChangeSliceState,
  loading = false,
  compact = false,
  height = 152,
}) => {
  const [dragAnchor, setDragAnchor] = useState<EntityTimelineBucket | null>(null);
  const [dragCurrent, setDragCurrent] = useState<EntityTimelineBucket | null>(null);
  const dragAnchorRef = useRef<EntityTimelineBucket | null>(null);
  const dragCurrentRef = useRef<EntityTimelineBucket | null>(null);
  const lastClickRef = useRef<{ key: string; ts: number } | null>(null);

  const bucketByKey = useMemo(() => {
    const map = new Map<string, EntityTimelineBucket>();
    for (const b of buckets) map.set(b.bucket_key, b);
    return map;
  }, [buckets]);

  const resolveBucket = useCallback(
    (evt: RechartsMouseEvent | null | undefined): EntityTimelineBucket | null => {
      if (!evt) return null;
      if (evt.activeLabel !== undefined && evt.activeLabel !== null) {
        const hit = bucketByKey.get(String(evt.activeLabel));
        if (hit) return hit;
      }
      if (typeof evt.activeTooltipIndex === "number" && buckets[evt.activeTooltipIndex]) {
        return buckets[evt.activeTooltipIndex];
      }
      const payload = evt.activePayload?.[0]?.payload;
      if (payload && payload.bucket_key) return payload;
      return null;
    },
    [bucketByKey, buckets]
  );

  const finalizePointer = useCallback(
    (endBucket: EntityTimelineBucket | null) => {
      const anchor = dragAnchorRef.current;
      if (!anchor) return;
      const target = endBucket ?? dragCurrentRef.current ?? anchor;
      dragAnchorRef.current = null;
      dragCurrentRef.current = null;
      setDragAnchor(null);
      setDragCurrent(null);

      if (target.bucket_key !== anchor.bucket_key) {
        lastClickRef.current = null;
        onChangeSliceState(commitDragRange(sliceState, anchor, target));
        return;
      }

      const now = Date.now();
      const prev = lastClickRef.current;
      if (prev && prev.key === target.bucket_key && now - prev.ts <= DOUBLE_CLICK_MS) {
        lastClickRef.current = null;
        onChangeSliceState(drillIntoBucket(sliceState, target, granularity));
      } else {
        lastClickRef.current = { key: target.bucket_key, ts: now };
        onChangeSliceState(toggleBucketSelection(sliceState, target));
      }
    },
    [granularity, onChangeSliceState, sliceState]
  );

  useEffect(() => {
    if (!dragAnchor) return;
    const handleWindowMouseUp = () => {
      finalizePointer(null);
    };
    window.addEventListener("mouseup", handleWindowMouseUp);
    return () => window.removeEventListener("mouseup", handleWindowMouseUp);
  }, [dragAnchor, finalizePointer]);

  const handleMouseDown = useCallback(
    (evt: RechartsMouseEvent) => {
      const bucket = resolveBucket(evt);
      if (!bucket) return;
      dragAnchorRef.current = bucket;
      dragCurrentRef.current = bucket;
      setDragAnchor(bucket);
      setDragCurrent(bucket);
    },
    [resolveBucket]
  );

  const handleMouseMove = useCallback(
    (evt: RechartsMouseEvent) => {
      if (!dragAnchorRef.current) return;
      const bucket = resolveBucket(evt);
      if (!bucket) return;
      dragCurrentRef.current = bucket;
      setDragCurrent(bucket);
    },
    [resolveBucket]
  );

  const handleMouseUp = useCallback(
    (evt: RechartsMouseEvent) => {
      if (!dragAnchorRef.current) return;
      const bucket = resolveBucket(evt);
      finalizePointer(bucket);
    },
    [resolveBucket, finalizePointer]
  );

  const dragBounds = useMemo(() => {
    if (!dragAnchor || !dragCurrent || dragAnchor.bucket_key === dragCurrent.bucket_key) {
      return null;
    }
    return dragAnchor.start_date <= dragCurrent.start_date
      ? { x1: dragAnchor.bucket_key, x2: dragCurrent.bucket_key }
      : { x1: dragCurrent.bucket_key, x2: dragAnchor.bucket_key };
  }, [dragAnchor, dragCurrent]);

  const selectedPoint = useMemo(() => {
    if (!sliceState.selectedBucket) return null;
    return bucketByKey.get(sliceState.selectedBucket.bucket_key) ?? null;
  }, [bucketByKey, sliceState.selectedBucket]);

  const activeFilter = useMemo(() => getActiveFilterRange(sliceState), [sliceState]);
  const hasHistory = sliceState.zoomHistory.length > 0;
  const hasAnySlice = sliceState.zoomRange !== null || sliceState.selectedBucket !== null;

  const canDrillSelectedBucket =
    sliceState.selectedBucket !== null && granularity !== "day";

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: compact ? 4 : 6, height: compact ? "100%" : undefined }}>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 6,
          flexWrap: "wrap",
          minHeight: 22,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", minWidth: 0 }}>
          <span
            className="pill"
            style={{
              fontSize: 10,
              padding: "2px 7px",
              color: accent,
              borderColor: `${accent}55`,
              background: `${accent}14`,
            }}
          >
            {GRANULARITY_LABELS[granularity]}
          </span>

          {activeFilter ? (
            <span
              className="pill pill-emerald"
              style={{
                fontSize: 10.5,
                padding: "2px 7px",
                display: "inline-flex",
                alignItems: "center",
                gap: 5,
                maxWidth: compact ? 220 : 280,
              }}
              title={`${activeFilter.startDate} → ${activeFilter.endDate}`}
            >
              <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {activeFilter.label}
              </span>
              <button
                type="button"
                aria-label="Clear timeline slice"
                onClick={() => {
                  if (sliceState.selectedBucket) {
                    onChangeSliceState({ ...sliceState, selectedBucket: null });
                  } else {
                    onChangeSliceState(resetTimelineSlice());
                  }
                }}
                style={{
                  background: "none",
                  border: "none",
                  color: "inherit",
                  cursor: "pointer",
                  padding: 0,
                  display: "inline-flex",
                  alignItems: "center",
                }}
              >
                <X size={11} />
              </button>
            </span>
          ) : (
            <span style={{ fontSize: 10.5, color: "var(--text-muted)" }}>
              {compact ? "Click to filter · Drag to zoom" : "Click point to filter · Drag to zoom · Double-click to drill down"}
            </span>
          )}

          {canDrillSelectedBucket && sliceState.selectedBucket && (
            <button
              type="button"
              className="btn"
              onClick={() => onChangeSliceState(drillIntoBucket(sliceState, sliceState.selectedBucket!, granularity))}
              style={{ padding: "2px 7px", fontSize: 10.5, display: "inline-flex", alignItems: "center", gap: 4 }}
              title={`Zoom into ${sliceState.selectedBucket.label}`}
            >
              <ZoomIn size={11} /> Zoom in
            </button>
          )}
        </div>

        {(hasHistory || hasAnySlice) && (
          <div style={{ display: "flex", alignItems: "center", gap: 4, flexShrink: 0 }}>
            {hasHistory && (
              <button
                type="button"
                className="btn"
                onClick={() => onChangeSliceState(zoomBack(sliceState))}
                style={{ padding: "2px 7px", fontSize: 10.5, display: "inline-flex", alignItems: "center", gap: 4 }}
                title="Zoom back one level"
              >
                <ArrowLeft size={11} /> Back
              </button>
            )}
            {hasAnySlice && (
              <button
                type="button"
                className="btn"
                onClick={() => onChangeSliceState(resetTimelineSlice())}
                style={{ padding: "2px 7px", fontSize: 10.5, display: "inline-flex", alignItems: "center", gap: 4 }}
                title="Reset timeline to full span"
              >
                <RotateCcw size={11} /> Reset
              </button>
            )}
          </div>
        )}
      </div>

      <div
        style={{
          height: compact ? "100%" : height,
          minHeight: compact ? 112 : undefined,
          flex: compact ? 1 : undefined,
          width: "100%",
          userSelect: "none",
          cursor: "crosshair",
          opacity: loading ? 0.65 : 1,
          transition: "opacity 140ms ease",
        }}
      >
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart
            data={buckets}
            onMouseDown={handleMouseDown}
            onMouseMove={handleMouseMove}
            onMouseUp={handleMouseUp}
            margin={{ top: 6, right: 8, left: 0, bottom: 0 }}
          >
            <defs>
              <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor={accent} stopOpacity={0.55} />
                <stop offset="95%" stopColor={accent} stopOpacity={0.02} />
              </linearGradient>
            </defs>
            <XAxis
              dataKey="bucket_key"
              tickFormatter={(val: string) => bucketByKey.get(val)?.short_label ?? val}
              tick={{ fill: "#64748b", fontSize: 10 }}
              minTickGap={24}
            />
            <YAxis tick={{ fill: "#64748b", fontSize: 10 }} width={compact ? 28 : 32} allowDecimals={false} />
            <Tooltip
              content={({ active, payload }) => {
                if (!active || !payload || payload.length === 0) return null;
                const b = payload[0]?.payload as EntityTimelineBucket | undefined;
                if (!b) return null;
                return (
                  <div
                    style={{
                      background: "#0f1520",
                      border: "1px solid rgba(255,255,255,0.14)",
                      borderRadius: 8,
                      padding: "7px 10px",
                      fontSize: 11.5,
                      boxShadow: "0 8px 20px rgba(0,0,0,0.45)",
                    }}
                  >
                    <div style={{ fontWeight: 700, color: "#f8fafc", marginBottom: 3 }}>{b.label}</div>
                    <div className="mono" style={{ color: accent }}>
                      {b.plays.toLocaleString()} {b.plays === 1 ? "play" : "plays"} · {b.hours}h
                    </div>
                    {granularity !== "day" && (
                      <div style={{ fontSize: 10, color: "#94a3b8", marginTop: 3 }}>
                        Click to filter · Double-click to zoom in
                      </div>
                    )}
                  </div>
                );
              }}
            />
            {dragBounds && (
              <ReferenceArea
                x1={dragBounds.x1}
                x2={dragBounds.x2}
                fill={accent}
                fillOpacity={0.22}
                stroke={accent}
                strokeOpacity={0.7}
              />
            )}
            {selectedPoint && (
              <ReferenceLine
                x={selectedPoint.bucket_key}
                stroke={accent}
                strokeDasharray="3 3"
                strokeWidth={1.5}
              />
            )}
            <Area
              type="monotone"
              dataKey="plays"
              stroke={accent}
              fill={`url(#${gradientId})`}
              strokeWidth={2}
              isAnimationActive={false}
              activeDot={{ r: 4, fill: accent, stroke: "#0b0f17", strokeWidth: 1.5 }}
            />
            {selectedPoint && (
              <ReferenceDot
                x={selectedPoint.bucket_key}
                y={selectedPoint.plays}
                r={5}
                fill={accent}
                stroke="#0b0f17"
                strokeWidth={2}
              />
            )}
          </AreaChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
};
