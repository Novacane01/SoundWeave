export interface DirectedEdgeLike {
  source: string;
  target: string;
  weight: number;
  raw_count: number;
  context: string;
  share_pct?: number;
  lift?: number;
}

export interface DirectedNeighborItem {
  nodeId: string;
  direction: "inbound" | "outbound";
  weight: number;
  raw_count: number;
  context: string;
  share_pct?: number;
  lift?: number;
  mutual: boolean;
  reverse?: DirectedEdgeLike;
}

export interface DirectedPartitionResult {
  outbound: DirectedNeighborItem[];
  inbound: DirectedNeighborItem[];
  leftWing: DirectedNeighborItem[];
  rightWing: DirectedNeighborItem[];
}

export function edgePairKey(source: string, target: string): string {
  return `${source}->${target}`;
}

export function buildMutualEdgeSet(edges: DirectedEdgeLike[]): Set<string> {
  const seen = new Set<string>();
  for (const e of edges) {
    seen.add(edgePairKey(e.source, e.target));
  }
  const mutual = new Set<string>();
  for (const e of edges) {
    if (seen.has(edgePairKey(e.target, e.source))) {
      mutual.add(edgePairKey(e.source, e.target));
    }
  }
  return mutual;
}

function compareEdges(a: DirectedEdgeLike, b: DirectedEdgeLike): number {
  if (b.weight !== a.weight) return b.weight - a.weight;
  return b.raw_count - a.raw_count;
}

function toNeighborItem(
  nodeId: string,
  direction: "inbound" | "outbound",
  edge: DirectedEdgeLike,
  reverse?: DirectedEdgeLike
): DirectedNeighborItem {
  return {
    nodeId,
    direction,
    weight: edge.weight,
    raw_count: edge.raw_count,
    context: edge.context,
    share_pct: edge.share_pct,
    lift: edge.lift,
    mutual: Boolean(reverse),
    reverse,
  };
}

export function partitionDirectedNeighbors(
  focusId: string,
  edges: DirectedEdgeLike[],
  maxPerWing = 6
): DirectedPartitionResult {
  const outByTarget = new Map<string, DirectedEdgeLike>();
  const inBySource = new Map<string, DirectedEdgeLike>();

  for (const e of edges) {
    if (e.source === focusId && e.target !== focusId) {
      const prev = outByTarget.get(e.target);
      if (!prev || compareEdges(e, prev) < 0) {
        outByTarget.set(e.target, e);
      }
    } else if (e.target === focusId && e.source !== focusId) {
      const prev = inBySource.get(e.source);
      if (!prev || compareEdges(e, prev) < 0) {
        inBySource.set(e.source, e);
      }
    }
  }

  const outbound: DirectedNeighborItem[] = Array.from(outByTarget.values())
    .sort(compareEdges)
    .map((e) => toNeighborItem(e.target, "outbound", e, inBySource.get(e.target)));

  const inbound: DirectedNeighborItem[] = Array.from(inBySource.values())
    .sort(compareEdges)
    .map((e) => toNeighborItem(e.source, "inbound", e, outByTarget.get(e.source)));

  // Flow Wings: place each mutual neighbor ONCE on whichever wing has stronger weight
  // (tie-breaking on raw_count, then outbound / right wing).
  const leftWing: DirectedNeighborItem[] = [];
  const rightWing: DirectedNeighborItem[] = [];
  const placed = new Set<string>();

  const allNeighborIds = new Set<string>([...outByTarget.keys(), ...inBySource.keys()]);
  const candidates: { side: "left" | "right"; item: DirectedNeighborItem }[] = [];

  for (const nid of allNeighborIds) {
    const outEdge = outByTarget.get(nid);
    const inEdge = inBySource.get(nid);
    if (outEdge && inEdge) {
      const preferLeft =
        inEdge.weight > outEdge.weight ||
        (inEdge.weight === outEdge.weight && inEdge.raw_count > outEdge.raw_count);
      candidates.push(
        preferLeft
          ? { side: "left", item: toNeighborItem(nid, "inbound", inEdge, outEdge) }
          : { side: "right", item: toNeighborItem(nid, "outbound", outEdge, inEdge) }
      );
    } else if (inEdge) {
      candidates.push({ side: "left", item: toNeighborItem(nid, "inbound", inEdge) });
    } else if (outEdge) {
      candidates.push({ side: "right", item: toNeighborItem(nid, "outbound", outEdge) });
    }
  }

  candidates.sort((a, b) => {
    if (b.item.weight !== a.item.weight) return b.item.weight - a.item.weight;
    return b.item.raw_count - a.item.raw_count;
  });

  for (const c of candidates) {
    if (placed.has(c.item.nodeId)) continue;
    if (c.side === "left") {
      if (leftWing.length < maxPerWing) {
        leftWing.push(c.item);
        placed.add(c.item.nodeId);
      }
    } else {
      if (rightWing.length < maxPerWing) {
        rightWing.push(c.item);
        placed.add(c.item.nodeId);
      }
    }
  }

  return { outbound, inbound, leftWing, rightWing };
}
