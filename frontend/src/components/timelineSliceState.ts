export type TimelineGranularity = "month" | "week" | "day";

export interface TimelineBucketRef {
  bucket_key: string;
  label: string;
  start_date: string;
  end_date: string;
}

export interface TimelineRange {
  startDate: string;
  endDate: string;
  label: string;
}

export interface ActiveTimelineFilter extends TimelineRange {
  mode: "bucket" | "range";
}

export interface TimelineSliceState {
  zoomRange: TimelineRange | null;
  zoomHistory: (TimelineRange | null)[];
  selectedBucket: TimelineBucketRef | null;
}

export const EMPTY_TIMELINE_SLICE_STATE: TimelineSliceState = {
  zoomRange: null,
  zoomHistory: [],
  selectedBucket: null,
};

export function getActiveFilterRange(state: TimelineSliceState): ActiveTimelineFilter | null {
  if (state.selectedBucket) {
    return {
      startDate: state.selectedBucket.start_date,
      endDate: state.selectedBucket.end_date,
      label: state.selectedBucket.label,
      mode: "bucket",
    };
  }
  if (state.zoomRange) {
    return {
      startDate: state.zoomRange.startDate,
      endDate: state.zoomRange.endDate,
      label: state.zoomRange.label,
      mode: "range",
    };
  }
  return null;
}

export function toggleBucketSelection(
  state: TimelineSliceState,
  bucket: TimelineBucketRef
): TimelineSliceState {
  if (state.selectedBucket && state.selectedBucket.bucket_key === bucket.bucket_key) {
    return { ...state, selectedBucket: null };
  }
  return { ...state, selectedBucket: bucket };
}

export function commitDragRange(
  state: TimelineSliceState,
  anchorBucket: TimelineBucketRef,
  targetBucket: TimelineBucketRef
): TimelineSliceState {
  if (anchorBucket.bucket_key === targetBucket.bucket_key) {
    return toggleBucketSelection(state, anchorBucket);
  }
  const [first, last] =
    anchorBucket.start_date <= targetBucket.start_date
      ? [anchorBucket, targetBucket]
      : [targetBucket, anchorBucket];

  const nextZoom: TimelineRange = {
    startDate: first.start_date,
    endDate: last.end_date,
    label: `${first.label} → ${last.label}`,
  };
  return {
    zoomRange: nextZoom,
    zoomHistory: [...state.zoomHistory, state.zoomRange],
    selectedBucket: null,
  };
}

export function drillIntoBucket(
  state: TimelineSliceState,
  bucket: TimelineBucketRef,
  granularity: TimelineGranularity
): TimelineSliceState {
  if (granularity === "day") {
    return { ...state, selectedBucket: bucket };
  }
  const nextZoom: TimelineRange = {
    startDate: bucket.start_date,
    endDate: bucket.end_date,
    label: bucket.label,
  };
  return {
    zoomRange: nextZoom,
    zoomHistory: [...state.zoomHistory, state.zoomRange],
    selectedBucket: null,
  };
}

export function zoomBack(state: TimelineSliceState): TimelineSliceState {
  if (state.zoomHistory.length === 0) {
    return { ...state, zoomRange: null, selectedBucket: null };
  }
  const nextHistory = state.zoomHistory.slice(0, -1);
  const prevZoom = state.zoomHistory[state.zoomHistory.length - 1] ?? null;
  return {
    zoomRange: prevZoom,
    zoomHistory: nextHistory,
    selectedBucket: null,
  };
}

export function resetTimelineSlice(): TimelineSliceState {
  return {
    zoomRange: null,
    zoomHistory: [],
    selectedBucket: null,
  };
}

export function createInheritedSliceState(parentState: TimelineSliceState): TimelineSliceState {
  const active = getActiveFilterRange(parentState);
  if (!active) {
    return resetTimelineSlice();
  }
  return {
    zoomRange: {
      startDate: active.startDate,
      endDate: active.endDate,
      label: active.label,
    },
    zoomHistory: [null],
    selectedBucket: null,
  };
}

export function cloneSliceState(state: TimelineSliceState): TimelineSliceState {
  return {
    zoomRange: state.zoomRange ? { ...state.zoomRange } : null,
    zoomHistory: state.zoomHistory.map((r) => (r ? { ...r } : null)),
    selectedBucket: state.selectedBucket ? { ...state.selectedBucket } : null,
  };
}
