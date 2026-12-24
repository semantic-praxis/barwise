/**
 * Pure layout-quality metrics over a `PositionedGraph`.
 *
 * The exact-match SVG goldens (in `@barwise/diagram-ui`) pin the
 * deterministic pipeline but cannot survive an ELK version bump, which
 * may legitimately move nodes. These aggregate measures carry the
 * cross-version guarantee instead: asserted with tolerances, they catch
 * a layout regression (overlapping nodes, exploded edge lengths, a
 * degenerate aspect ratio) without pinning coordinates. See
 * `docs/specs/diagram-layout-aesthetics.spec.md`, workstream 2.
 *
 * The three role-line counts measure what a reader follows, which the
 * first three cannot see: a line that doubles back through its own fact
 * type, or crosses another line, or runs through a box on its way
 * (`docs/specs/diagram-role-anchors.spec.md`, workstream 1).
 */
import type { Position, PositionedGraph, PositionedNode } from "./LayoutTypes.js";

export interface LayoutMetrics {
  /** Number of node pairs whose rectangles overlap with positive area. */
  readonly nodeOverlapCount: number;
  /** Sum of polyline lengths over role, constraint, and subtype edges. */
  readonly totalEdgeLength: number;
  /** Bounding-box width divided by height (0 when either is 0). */
  readonly aspectRatio: number;
  /** Pairs of role edges that cross, neither sharing an end with the other. */
  readonly roleEdgeCrossings: number;
  /** Role edges that pass through a node that is neither of their two ends. */
  readonly roleEdgesThroughNodes: number;
  /** Role edges that pass back through the fact type they end on. */
  readonly roleEdgesThroughOwnFactType: number;
}

type Segment = readonly [Position, Position];

/**
 * How far inside a node's border a line must reach to count as passing
 * through it. A line that ends on a border, or runs along one, does not.
 */
const INSET = 1;

/**
 * Whether a segment passes through the open box `[x0, x1] x [y0, y1]`
 * over an interval of positive length (Liang-Barsky clipping).
 */
function throughBox([a, b]: Segment, x0: number, y0: number, x1: number, y1: number): boolean {
  if (x1 <= x0 || y1 <= y0) return false;
  let t0 = 0;
  let t1 = 1;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  for (
    const [p, q] of [[-dx, a.x - x0], [dx, x1 - a.x], [-dy, a.y - y0], [dy, y1 - a.y]] as const
  ) {
    if (p === 0) {
      if (q <= 0) return false;
      continue;
    }
    const r = q / p;
    if (p < 0) t0 = Math.max(t0, r);
    else t1 = Math.min(t1, r);
    if (t0 >= t1) return false;
  }
  return t1 - t0 > 0;
}

/** Whether a segment passes through the open ellipse with these centre and radii. */
function throughEllipse([a, b]: Segment, cx: number, cy: number, rx: number, ry: number): boolean {
  if (rx <= 0 || ry <= 0) return false;
  // In the ellipse's own scale it is the unit circle.
  const px = (a.x - cx) / rx;
  const py = (a.y - cy) / ry;
  const dx = (b.x - a.x) / rx;
  const dy = (b.y - a.y) / ry;
  const qa = dx * dx + dy * dy;
  if (qa === 0) return px * px + py * py < 1;
  const qb = 2 * (px * dx + py * dy);
  const qc = px * px + py * py - 1;
  const disc = qb * qb - 4 * qa * qc;
  if (disc <= 0) return false;
  const root = Math.sqrt(disc);
  const t0 = Math.max(0, (-qb - root) / (2 * qa));
  const t1 = Math.min(1, (-qb + root) / (2 * qa));
  return t1 - t0 > 0;
}

/** Two ends closer than this are one point: the lines meet, not cross. */
const SAME_POINT = 0.5;

function overlaps(a: PositionedNode, b: PositionedNode): boolean {
  const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return w > 0 && h > 0;
}

function polylineLength(points: readonly Position[]): number {
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    const dx = points[i]!.x - points[i - 1]!.x;
    const dy = points[i]!.y - points[i - 1]!.y;
    total += Math.sqrt(dx * dx + dy * dy);
  }
  return total;
}

function segments(points: readonly Position[]): Segment[] {
  const out: Segment[] = [];
  for (let i = 1; i < points.length; i++) out.push([points[i - 1]!, points[i]!]);
  return out;
}

function samePoint(a: Position, b: Position): boolean {
  return Math.abs(a.x - b.x) < SAME_POINT && Math.abs(a.y - b.y) < SAME_POINT;
}

function side(p: Position, q: Position, r: Position): number {
  return Math.sign((q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x));
}

/** Whether two segments cross at a point inside both; touching or collinear does not count. */
function cross([a, b]: Segment, [c, d]: Segment): boolean {
  return side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0;
}

/** Whether any segment of a polyline passes through a node's interior. */
function passesThrough(points: readonly Position[], node: PositionedNode): boolean {
  // A value type is drawn as an ellipse and a constraint as a circle, so a
  // line that cuts the corner of their box passes nothing.
  const isEllipse = (node.kind === "object_type" && node.objectTypeKind === "value")
    || node.kind === "constraint";
  return segments(points).some((s) =>
    isEllipse
      ? throughEllipse(
        s,
        node.x + node.width / 2,
        node.y + node.height / 2,
        node.width / 2 - INSET,
        node.height / 2 - INSET,
      )
      : throughBox(
        s,
        node.x + INSET,
        node.y + INSET,
        node.x + node.width - INSET,
        node.y + node.height - INSET,
      )
  );
}

function shareAnEnd(p: readonly Position[], q: readonly Position[]): boolean {
  const ends = (x: readonly Position[]) => [x[0]!, x[x.length - 1]!];
  return ends(p).some((a) => ends(q).some((b) => samePoint(a, b)));
}

/** Compute the quality metrics for a positioned graph. */
export function computeLayoutMetrics(graph: PositionedGraph): LayoutMetrics {
  let nodeOverlapCount = 0;
  for (let i = 0; i < graph.nodes.length; i++) {
    for (let j = i + 1; j < graph.nodes.length; j++) {
      if (overlaps(graph.nodes[i]!, graph.nodes[j]!)) nodeOverlapCount++;
    }
  }

  let totalEdgeLength = 0;
  for (const e of graph.edges) totalEdgeLength += polylineLength(e.points);
  for (const e of graph.constraintEdges) totalEdgeLength += polylineLength(e.points);
  for (const e of graph.subtypeEdges) totalEdgeLength += polylineLength(e.points);

  const aspectRatio = graph.width > 0 && graph.height > 0
    ? graph.width / graph.height
    : 0;

  const edges = graph.edges.filter((e) => e.points.length >= 2);
  let roleEdgeCrossings = 0;
  for (let i = 0; i < edges.length; i++) {
    for (let j = i + 1; j < edges.length; j++) {
      const p = edges[i]!.points;
      const q = edges[j]!.points;
      if (shareAnEnd(p, q)) continue;
      if (segments(p).some((s) => segments(q).some((t) => cross(s, t)))) roleEdgeCrossings++;
    }
  }

  let roleEdgesThroughNodes = 0;
  let roleEdgesThroughOwnFactType = 0;
  for (const e of edges) {
    let throughOther = false;
    for (const node of graph.nodes) {
      if (node.id === e.sourceNodeId) continue;
      if (node.id === e.targetNodeId) {
        if (passesThrough(e.points, node)) roleEdgesThroughOwnFactType++;
        continue;
      }
      if (!throughOther && passesThrough(e.points, node)) throughOther = true;
    }
    if (throughOther) roleEdgesThroughNodes++;
  }

  return {
    nodeOverlapCount,
    totalEdgeLength,
    aspectRatio,
    roleEdgeCrossings,
    roleEdgesThroughNodes,
    roleEdgesThroughOwnFactType,
  };
}
