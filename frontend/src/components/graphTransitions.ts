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
    .map((e) => {
      const rev = inBySource.get(e.target);
      return {
        nodeId: e.target,
        direction: "outbound",
        weight: e.weight,
        raw_count: e.raw_count,
        context: e.context,
        share_pct: e.share_pct,
        lift: e.lift,
        mutual: Boolean(rev),
        reverse: rev,
      };
    });

  const inbound: DirectedNeighborItem[] = Array.from(inBySource.values())
    .sort(compareEdges)
    .map((e) => {
      const rev = outByTarget.get(e.source);
      return {
        nodeId: e.source,
        direction: "inbound",
        weight: e.weight,
        raw_count: e.raw_count,
        context: e.context,
        share_pct: e.share_pct,
        lift: e.lift,
        mutual: Boolean(rev),
        reverse: rev,
      };
    });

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
      if (preferLeft) {
        candidates.push({
          side: "left",
          item: {
            nodeId: nid,
            direction: "inbound",
            weight: inEdge.weight,
            raw_count: inEdge.raw_count,
            context: inEdge.context,
            share_pct: inEdge.share_pct,
            lift: inEdge.lift,
            mutual: true,
            reverse: outEdge,
          },
        });
      } else {
        candidates.push({
          side: "right",
          item: {
            nodeId: nid,
            direction: "outbound",
            weight: outEdge.weight,
            raw_count: outEdge.raw_count,
            context: outEdge.context,
            share_pct: outEdge.share_pct,
            lift: outEdge.lift,
            mutual: true,
            reverse: inEdge,
          },
        });
      }
    } else if (inEdge) {
      candidates.push({
        side: "left",
        item: {
          nodeId: nid,
          direction: "inbound",
          weight: inEdge.weight,
          raw_count: inEdge.raw_count,
          context: inEdge.context,
          share_pct: inEdge.share_pct,
          lift: inEdge.lift,
          mutual: false,
        },
      });
    } else if (outEdge) {
      candidates.push({
        side: "right",
        item: {
          nodeId: nid,
          direction: "outbound",
          weight: outEdge.weight,
          raw_count: outEdge.raw_count,
          context: outEdge.context,
          share_pct: outEdge.share_pct,
          lift: outEdge.lift,
          mutual: false,
        },
      });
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
