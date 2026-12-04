import test from "node:test";
import assert from "node:assert/strict";
import {
  EMPTY_TIMELINE_SLICE_STATE,
  cloneSliceState,
  commitDragRange,
  createInheritedSliceState,
  drillIntoBucket,
  getActiveFilterRange,
  resetTimelineSlice,
  toggleBucketSelection,
  zoomBack,
  type TimelineBucketRef,
} from "../src/components/timelineSliceState.ts";

const JAN: TimelineBucketRef = {
  bucket_key: "2024-01",
  label: "Jan 2024",
  start_date: "2024-01-01",
  end_date: "2024-01-31",
};
const FEB: TimelineBucketRef = {
  bucket_key: "2024-02",
  label: "Feb 2024",
  start_date: "2024-02-01",
  end_date: "2024-02-29",
};
const APR: TimelineBucketRef = {
  bucket_key: "2024-04",
  label: "Apr 2024",
  start_date: "2024-04-01",
  end_date: "2024-04-30",
};
const DAY: TimelineBucketRef = {
  bucket_key: "2024-02-14",
  label: "Feb 14, 2024",
  start_date: "2024-02-14",
  end_date: "2024-02-14",
};

test("single-click selects a bucket without changing zoomRange, and clicking it again clears back to zoomRange", () => {
  const s1 = toggleBucketSelection(EMPTY_TIMELINE_SLICE_STATE, FEB);
  assert.equal(s1.zoomRange, null);
  assert.deepEqual(getActiveFilterRange(s1), {
    startDate: "2024-02-01",
    endDate: "2024-02-29",
    label: "Feb 2024",
    mode: "bucket",
  });

  const s2 = toggleBucketSelection(s1, FEB);
  assert.equal(getActiveFilterRange(s2), null);

  const zoomed = commitDragRange(EMPTY_TIMELINE_SLICE_STATE, APR, JAN);
  assert.deepEqual(zoomed.zoomRange, {
    startDate: "2024-01-01",
    endDate: "2024-04-30",
    label: "Jan 2024 → Apr 2024",
  });
  const zoomedClicked = toggleBucketSelection(zoomed, FEB);
  assert.equal(getActiveFilterRange(zoomedClicked)?.label, "Feb 2024");
  assert.equal(zoomedClicked.zoomRange?.startDate, "2024-01-01");

  const zoomedUnclicked = toggleBucketSelection(zoomedClicked, FEB);
  assert.deepEqual(getActiveFilterRange(zoomedUnclicked), {
    startDate: "2024-01-01",
    endDate: "2024-04-30",
    label: "Jan 2024 → Apr 2024",
    mode: "range",
  });
});

test("dragging a single bucket falls back to bucket selection toggle", () => {
  const s1 = commitDragRange(EMPTY_TIMELINE_SLICE_STATE, JAN, JAN);
  assert.equal(s1.zoomRange, null);
  assert.equal(s1.selectedBucket?.bucket_key, "2024-01");
});

test("double-click drills into month/week buckets and pushes zoom history, while day granularity selects only", () => {
  const drilled = drillIntoBucket(EMPTY_TIMELINE_SLICE_STATE, FEB, "month");
  assert.deepEqual(drilled.zoomRange, {
    startDate: "2024-02-01",
    endDate: "2024-02-29",
    label: "Feb 2024",
  });
  assert.equal(drilled.zoomHistory.length, 1);
  assert.equal(drilled.selectedBucket, null);

  // Double-clicking a day while already at daily granularity selects the day without pushing zoom history
  const dayClick = drillIntoBucket(drilled, DAY, "day");
  assert.equal(dayClick.zoomHistory.length, 1);
  assert.equal(dayClick.selectedBucket?.bucket_key, "2024-02-14");
});

test("zoomBack steps through history stack and resetTimelineSlice clears everything", () => {
  const z1 = commitDragRange(EMPTY_TIMELINE_SLICE_STATE, JAN, APR);
  const z2 = drillIntoBucket(z1, FEB, "week");
  const z2Clicked = toggleBucketSelection(z2, DAY);

  const back1 = zoomBack(z2Clicked);
  assert.deepEqual(back1.zoomRange, z1.zoomRange);
  assert.equal(back1.selectedBucket, null);
  assert.equal(back1.zoomHistory.length, 1);

  const back2 = zoomBack(back1);
  assert.equal(back2.zoomRange, null);
  assert.equal(back2.zoomHistory.length, 0);

  const reset = resetTimelineSlice();
  assert.deepEqual(reset, EMPTY_TIMELINE_SLICE_STATE);
});

test("child drill-down inherits active parent slice with resettable history, and Full Drawer clones exact state", () => {
  // Unfiltered parent -> empty child state
  assert.deepEqual(createInheritedSliceState(EMPTY_TIMELINE_SLICE_STATE), EMPTY_TIMELINE_SLICE_STATE);

  // Single-bucket parent selection -> child opens zoomed into that period with Back/Reset returning to Global Filter
  const parentClicked = toggleBucketSelection(EMPTY_TIMELINE_SLICE_STATE, FEB);
  const child = createInheritedSliceState(parentClicked);
  assert.deepEqual(child.zoomRange, {
    startDate: "2024-02-01",
    endDate: "2024-02-29",
    label: "Feb 2024",
  });
  assert.deepEqual(child.zoomHistory, [null]);
  assert.equal(child.selectedBucket, null);
  assert.equal(zoomBack(child).zoomRange, null);

  // Exact clone for "Full Drawer ->" does not share array reference
  const parentZoomed = toggleBucketSelection(commitDragRange(EMPTY_TIMELINE_SLICE_STATE, JAN, APR), FEB);
  const cloned = cloneSliceState(parentZoomed);
  assert.deepEqual(cloned, parentZoomed);
  assert.notEqual(cloned.zoomHistory, parentZoomed.zoomHistory);
});
