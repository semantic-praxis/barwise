/**
 * Tests for the pure layout-quality metrics (aesthetics spec, workstream 2).
 *
 * The unit tests pin the metric definitions on hand-built graphs. The
 * corpus assertions run real ELK over the golden-corpus models and hold
 * the metrics inside tolerance ranges -- the guard that survives an ELK
 * version bump, which may move coordinates but must not produce
 * overlapping nodes, exploded edge lengths, or a degenerate aspect
 * ratio. Ranges are calibrated to measured values (2026-07) with wide
 * headroom; tighten with evidence, the same discipline as the coverage
 * floors.
 */
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { OrmYamlSerializer } from "../../../core/src/index.js";
import { generateDiagram } from "../../src/DiagramGenerator.js";
import type { PositionedGraph, PositionedNode } from "../../src/layout/LayoutTypes.js";
import { computeLayoutMetrics } from "../../src/layout/metrics.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const EXAMPLES = resolve(__dirname, "../../../../examples/models");
const FIXTURES = resolve(__dirname, "../../../diagram-ui/tests/golden/fixtures");

function entityNode(id: string, x: number, y: number, w = 100, h = 50): PositionedNode {
  return { kind: "object_type", id, name: id, objectTypeKind: "entity", x, y, width: w, height: h };
}

function valueNode(id: string, x: number, y: number, w = 100, h = 50): PositionedNode {
  return { kind: "object_type", id, name: id, objectTypeKind: "value", x, y, width: w, height: h };
}

function factNode(id: string, x: number, y: number, w = 80, h = 24): PositionedNode {
  return {
    kind: "fact_type",
    id,
    name: id,
    roles: [],
    hasSpanningUniqueness: false,
    orientation: "horizontal",
    x,
    y,
    width: w,
    height: h,
  };
}

function line(
  source: string,
  target: string,
  ...points: { x: number; y: number; }[]
): PositionedGraph["edges"][number] {
  return {
    sourceNodeId: source,
    targetNodeId: target,
    roleId: `${source}-${target}`,
    isMandatory: false,
    points,
  };
}

function graphOf(nodes: PositionedNode[], edges: PositionedGraph["edges"] = []): PositionedGraph {
  return {
    nodes,
    edges,
    constraintEdges: [],
    subtypeEdges: [],
    originX: 0,
    originY: 0,
    width: 400,
    height: 200,
  };
}

describe("computeLayoutMetrics definitions", () => {
  it("counts overlapping node pairs, ignoring mere edge contact", () => {
    const separated = graphOf([entityNode("a", 0, 0), entityNode("b", 200, 0)]);
    expect(computeLayoutMetrics(separated).nodeOverlapCount).toBe(0);

    // Touching at x=100 has zero intersection area: not an overlap.
    const touching = graphOf([entityNode("a", 0, 0), entityNode("b", 100, 0)]);
    expect(computeLayoutMetrics(touching).nodeOverlapCount).toBe(0);

    const overlapping = graphOf([
      entityNode("a", 0, 0),
      entityNode("b", 50, 20),
      entityNode("c", 60, 30),
    ]);
    expect(computeLayoutMetrics(overlapping).nodeOverlapCount).toBe(3);
  });

  it("sums polyline lengths across all edge kinds", () => {
    const graph: PositionedGraph = {
      ...graphOf([]),
      edges: [{
        sourceNodeId: "a",
        targetNodeId: "b",
        roleId: "r",
        isMandatory: false,
        points: [{ x: 0, y: 0 }, { x: 30, y: 40 }],
      }],
      constraintEdges: [{
        constraintNodeId: "c",
        factTypeNodeId: "f",
        roleId: "r",
        points: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }],
      }],
      subtypeEdges: [{
        subtypeNodeId: "s",
        supertypeNodeId: "t",
        providesIdentification: false,
        points: [{ x: 0, y: 0 }, { x: 0, y: 5 }],
      }],
    };
    expect(computeLayoutMetrics(graph).totalEdgeLength).toBeCloseTo(50 + 20 + 5);
  });

  it("reports width/height as the aspect ratio, 0 for an empty extent", () => {
    expect(computeLayoutMetrics(graphOf([])).aspectRatio).toBe(2);
    expect(computeLayoutMetrics({ ...graphOf([]), height: 0 }).aspectRatio).toBe(0);
  });
});

describe("the role-line counts", () => {
  it("counts two role lines that cross, and not two that only meet", () => {
    const crossing = graphOf([], [
      line("a", "f", { x: 0, y: 0 }, { x: 100, y: 100 }),
      line("b", "g", { x: 0, y: 100 }, { x: 100, y: 0 }),
    ]);
    expect(computeLayoutMetrics(crossing).roleEdgeCrossings).toBe(1);

    // One ends on the other's interior: a T, which a reader does not read as a crossing.
    const touching = graphOf([], [
      line("a", "f", { x: 0, y: 0 }, { x: 100, y: 0 }),
      line("b", "g", { x: 50, y: 0 }, { x: 50, y: 100 }),
    ]);
    expect(computeLayoutMetrics(touching).roleEdgeCrossings).toBe(0);

    // Two lines from one point fan out; they share an end.
    const fan = graphOf([], [
      line("a", "f", { x: 0, y: 0 }, { x: 100, y: 100 }),
      line("a", "g", { x: 0, y: 0 }, { x: 100, y: 0 }),
    ]);
    expect(computeLayoutMetrics(fan).roleEdgeCrossings).toBe(0);
  });

  it("counts a role line through a node other than its ends, once however many it crosses", () => {
    const graph = graphOf(
      [
        entityNode("a", 0, 0),
        entityNode("x", 150, 0),
        entityNode("y", 300, 0),
        factNode("f", 450, 13),
      ],
      [line("a", "f", { x: 100, y: 25 }, { x: 450, y: 25 })],
    );
    expect(computeLayoutMetrics(graph).roleEdgesThroughNodes).toBe(1);

    // Its own ends do not count, and nor does a node it only touches.
    const clear = graphOf(
      [entityNode("a", 0, 0), entityNode("x", 150, 25), factNode("f", 450, 13)],
      [line("a", "f", { x: 100, y: 25 }, { x: 450, y: 25 })],
    );
    expect(computeLayoutMetrics(clear).roleEdgesThroughNodes).toBe(0);
  });

  it("reads a value type as the ellipse it is drawn as", () => {
    // The line cuts the box's top-left corner, outside the ellipse inside it.
    const graph = graphOf(
      [entityNode("a", 0, 0), valueNode("v", 100, 100), factNode("f", 300, 0)],
      [line("a", "f", { x: 90, y: 115 }, { x: 115, y: 90 })],
    );
    expect(computeLayoutMetrics(graph).roleEdgesThroughNodes).toBe(0);

    const across = graphOf(
      [entityNode("a", 0, 0), valueNode("v", 100, 100), factNode("f", 300, 0)],
      [line("a", "f", { x: 50, y: 125 }, { x: 250, y: 125 })],
    );
    expect(computeLayoutMetrics(across).roleEdgesThroughNodes).toBe(1);
  });

  it("reads a constraint node as the circle it is drawn as", () => {
    const circle: PositionedNode = {
      kind: "constraint",
      id: "k",
      constraintKind: "external_uniqueness",
      roleIds: [],
      x: 100,
      y: 100,
      width: 20,
      height: 20,
    };
    // Cuts the box's corner, outside the circle.
    const corner = graphOf(
      [entityNode("a", 0, 0), circle, factNode("f", 300, 0)],
      [line("a", "f", { x: 99, y: 104 }, { x: 104, y: 99 })],
    );
    expect(computeLayoutMetrics(corner).roleEdgesThroughNodes).toBe(0);
    const across = graphOf(
      [entityNode("a", 0, 0), circle, factNode("f", 300, 0)],
      [line("a", "f", { x: 90, y: 110 }, { x: 130, y: 110 })],
    );
    expect(computeLayoutMetrics(across).roleEdgesThroughNodes).toBe(1);
  });

  it("counts a role line that doubles back through its own fact type", () => {
    // The player is to the right, the line leaves from the fact's left end.
    const back = graphOf(
      [entityNode("a", 200, 0), factNode("f", 0, 13)],
      [line("a", "f", { x: 200, y: 25 }, { x: 0, y: 25 })],
    );
    const m = computeLayoutMetrics(back);
    expect(m.roleEdgesThroughOwnFactType).toBe(1);
    expect(m.roleEdgesThroughNodes).toBe(0);

    const facing = graphOf(
      [entityNode("a", 200, 0), factNode("f", 0, 13)],
      [line("a", "f", { x: 200, y: 25 }, { x: 80, y: 25 })],
    );
    expect(computeLayoutMetrics(facing).roleEdgesThroughOwnFactType).toBe(0);
  });
});

describe("layout metrics over the golden corpus (real ELK)", () => {
  const serializer = new OrmYamlSerializer();

  // Measured 2026-07: edge lengths 618-6218, aspect ratios 0.72-1.89.
  const CORPUS: ReadonlyArray<{ path: string; maxEdgeLength: number; }> = [
    { path: resolve(EXAMPLES, "diagram-layout.orm.yaml"), maxEdgeLength: 9500 },
    { path: resolve(EXAMPLES, "learning-design.orm.yaml"), maxEdgeLength: 8500 },
    { path: resolve(FIXTURES, "subtype-fan.orm.yaml"), maxEdgeLength: 1000 },
    { path: resolve(FIXTURES, "value-hub.orm.yaml"), maxEdgeLength: 2500 },
    { path: resolve(FIXTURES, "cluster-split.orm.yaml"), maxEdgeLength: 3300 },
  ];

  // The role-line counts summed over the five models (diagram-role-anchors
  // spec): ceilings at the values measured when they landed, lowered as
  // the layout improves and never raised without a reason in the spec.
  // One place lays a corpus model out, so both tests below read it the same way.
  const layoutOf = async (path: string) =>
    (await generateDiagram(serializer.deserialize(readFileSync(path, "utf-8")))).layout;

  const ROLE_LINE_CEILINGS = {
    // Measured 2026-12-24. Before the nearest-side anchor (main e9cbf214)
    // they were 21, 12 and 12; the anchor brought them to these.
    roleEdgeCrossings: 19,
    roleEdgesThroughNodes: 12,
    roleEdgesThroughOwnFactType: 0,
  };

  it("holds the role-line counts at or below their ceilings", { timeout: 60_000 }, async () => {
    const sums = { roleEdgeCrossings: 0, roleEdgesThroughNodes: 0, roleEdgesThroughOwnFactType: 0 };
    for (const { path } of CORPUS) {
      const m = computeLayoutMetrics(await layoutOf(path));
      for (const k of Object.keys(sums) as (keyof typeof sums)[]) sums[k] += m[k];
    }
    for (const k of Object.keys(sums) as (keyof typeof sums)[]) {
      expect(sums[k], k).toBeLessThanOrEqual(ROLE_LINE_CEILINGS[k]);
    }
  });

  for (const { path, maxEdgeLength } of CORPUS) {
    const name = path.split("/").pop();
    // Real ELK over the larger corpus models can exceed vitest's 5s
    // default on a loaded CI runner under coverage instrumentation.
    it(`holds tolerances for ${name}`, { timeout: 30_000 }, async () => {
      const m = computeLayoutMetrics(await layoutOf(path));

      expect(m.nodeOverlapCount).toBe(0);
      expect(m.totalEdgeLength).toBeGreaterThan(0);
      expect(m.totalEdgeLength).toBeLessThan(maxEdgeLength);
      expect(m.aspectRatio).toBeGreaterThan(0.4);
      expect(m.aspectRatio).toBeLessThan(3);
    });
  }
});
