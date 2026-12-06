import test from "node:test";
import assert from "node:assert/strict";
import {
  buildMutualEdgeSet,
  partitionDirectedNeighbors,
  type DirectedEdgeLike,
} from "../src/components/graphTransitions.ts";

const EDGES: DirectedEdgeLike[] = [
  // Outbound from focus ("crumb")
  { source: "crumb", target: "men i trust", weight: 0.9, raw_count: 14, share_pct: 35, context: "14× · 35% of switches" },
  { source: "crumb", target: "knower", weight: 0.6, raw_count: 6, share_pct: 15, context: "6× · 15% of switches" },
  // Inbound to focus ("crumb")
  { source: "knower", target: "crumb", weight: 0.85, raw_count: 11, share_pct: 44, context: "11× · 44% of switches" },
  { source: "radiohead", target: "crumb", weight: 0.5, raw_count: 5, share_pct: 20, context: "5× · 20% of switches" },
  // Unrelated edge
  { source: "radiohead", target: "men i trust", weight: 0.4, raw_count: 3, share_pct: 12, context: "3× · 12% of switches" },
];

test("partitionDirectedNeighbors splits Inspector lists and places mutual nodes once on stronger Flow Wing with mutual badge", () => {
  const res = partitionDirectedNeighbors("crumb", EDGES, 6);

  // Inspector keeps BOTH directions for mutual pair "knower"
  assert.deepEqual(
    res.outbound.map((e) => e.nodeId),
    ["men i trust", "knower"]
  );
  assert.deepEqual(
    res.inbound.map((e) => e.nodeId),
    ["knower", "radiohead"]
  );

  // Flow Wings: "knower" has inbound weight 0.85 > outbound 0.6 -> goes to LEFT (Played Before) ONCE with mutual=true
  assert.deepEqual(
    res.leftWing.map((w) => ({ id: w.nodeId, mutual: w.mutual, reverseCount: w.reverse?.raw_count ?? null })),
    [
      { id: "knower", mutual: true, reverseCount: 6 },
      { id: "radiohead", mutual: false, reverseCount: null },
    ]
  );
  assert.deepEqual(
    res.rightWing.map((w) => ({ id: w.nodeId, mutual: w.mutual })),
    [{ id: "men i trust", mutual: false }]
  );
});

test("buildMutualEdgeSet detects opposing directed pairs cleanly", () => {
  const mutual = buildMutualEdgeSet(EDGES);
  assert.equal(mutual.has("crumb->knower"), true);
  assert.equal(mutual.has("knower->crumb"), true);
  assert.equal(mutual.has("crumb->men i trust"), false);
  assert.equal(mutual.has("radiohead->crumb"), false);
});
