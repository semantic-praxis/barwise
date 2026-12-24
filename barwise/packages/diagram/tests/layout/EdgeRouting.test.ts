/**
 * Unit tests for the pure routing geometry extracted from the layout
 * engine: ray/rectangle and ray/ellipse border intersection, the
 * role-connection-point convention, and the viewBox bounds. No ELK, no
 * model -- plain geometry, tested directly. The route* functions stay
 * covered by the layoutGraph integration tests in ElkLayoutEngine.test.
 */
import { describe, expect, it } from "vitest";
import {
  computeBounds,
  ellipseBorderIntersection,
  entityBorderPoint,
  rectBorderIntersection,
  roleConnectionPoint,
} from "../../src/layout/EdgeRouting.js";
import type {
  PositionedFactTypeNode,
  PositionedNode,
  PositionedObjectTypeNode,
  PositionedRoleBox,
} from "../../src/layout/LayoutTypes.js";

function role(roleId: string, x: number, y: number): PositionedRoleBox {
  return {
    roleId,
    roleName: roleId,
    playerName: "P",
    hasUniqueness: false,
    isMandatory: false,
    x,
    y,
    width: 40,
    height: 24,
  };
}

function horizontalFact(roles: PositionedRoleBox[]): PositionedFactTypeNode {
  return {
    kind: "fact_type",
    id: "ft",
    name: "ft",
    roles,
    hasSpanningUniqueness: false,
    orientation: "horizontal",
    x: 0,
    y: 0,
    width: roles.length * 40,
    height: 24,
  };
}

function entity(objectTypeKind: "entity" | "value"): PositionedObjectTypeNode {
  return {
    kind: "object_type",
    id: "ot",
    name: "OT",
    objectTypeKind,
    x: 0,
    y: 0,
    width: 100,
    height: 60,
  };
}

describe("rectBorderIntersection", () => {
  it("hits the right edge for a rightward ray", () => {
    const rect = { x: 0, y: 0, width: 100, height: 100 };
    const p = rectBorderIntersection({ x: 50, y: 50 }, { x: 1000, y: 50 }, rect);
    expect(p).toEqual({ x: 100, y: 50 });
  });

  it("hits the corner for a 45-degree ray", () => {
    const rect = { x: 0, y: 0, width: 100, height: 100 };
    const p = rectBorderIntersection({ x: 50, y: 50 }, { x: 1050, y: 1050 }, rect);
    expect(p.x).toBeCloseTo(100);
    expect(p.y).toBeCloseTo(100);
  });

  it("returns the center when direction is zero", () => {
    const rect = { x: 0, y: 0, width: 80, height: 40 };
    const p = rectBorderIntersection({ x: 5, y: 5 }, { x: 5, y: 5 }, rect);
    expect(p).toEqual({ x: 40, y: 20 });
  });
});

describe("ellipseBorderIntersection", () => {
  it("intersects along the major axis", () => {
    const p = ellipseBorderIntersection({ x: 0, y: 0 }, { x: 10, y: 0 }, 0, 0, 100, 50);
    expect(p.x).toBeCloseTo(100);
    expect(p.y).toBeCloseTo(0);
  });

  it("intersects along the minor axis", () => {
    const p = ellipseBorderIntersection({ x: 0, y: 0 }, { x: 0, y: -10 }, 0, 0, 100, 50);
    expect(p.x).toBeCloseTo(0);
    expect(p.y).toBeCloseTo(-50);
  });

  it("returns the center when direction is zero", () => {
    const p = ellipseBorderIntersection({ x: 5, y: 5 }, { x: 5, y: 5 }, 0, 0, 100, 50);
    expect(p).toEqual({ x: 0, y: 0 });
  });
});

describe("roleConnectionPoint", () => {
  // A horizontal binary at the origin: r0 spans x 0-40, r1 x 40-80, y 0-24.
  const r0 = role("r0", 0, 0);
  const r1 = role("r1", 40, 0);
  const binary = horizontalFact([r0, r1]);

  it("meets a binary's roles at their outer ends when the players sit beside the fact", () => {
    expect(roleConnectionPoint(binary, r0, { x: -200, y: 12 })).toEqual({ x: 0, y: 12 });
    expect(roleConnectionPoint(binary, r1, { x: 300, y: 12 })).toEqual({ x: 80, y: 12 });
  });

  it("meets a role on its top or bottom when its player sits above or below", () => {
    expect(roleConnectionPoint(binary, r1, { x: 60, y: -200 })).toEqual({ x: 60, y: 0 });
    expect(roleConnectionPoint(binary, r0, { x: 20, y: 300 })).toEqual({ x: 20, y: 24 });
  });

  it("never uses a side shared with the neighbouring role", () => {
    // r0's player is to the right, past r1. r0's right side is r1's left,
    // so the line leaves from r0's top or bottom; the player is level
    // with the fact, so those two tie and top comes first.
    expect(roleConnectionPoint(binary, r0, { x: 300, y: 12 })).toEqual({ x: 20, y: 0 });
  });

  it("meets a ternary's middle role on its top or bottom", () => {
    const m = role("m", 40, 0);
    const ternary = horizontalFact([role("a", 0, 0), m, role("c", 80, 0)]);
    expect(roleConnectionPoint(ternary, m, { x: 60, y: 300 })).toEqual({ x: 60, y: 24 });
    expect(roleConnectionPoint(ternary, m, { x: 60, y: -300 })).toEqual({ x: 60, y: 0 });
  });

  it("uses the ends of a vertical fact's roles as top and bottom", () => {
    // As FactTypePlacement lays a vertical binary out: roles 24 wide and
    // 40 high, stacked with no gap, v0 at y 0-40 and v1 at y 40-80.
    const v0: PositionedRoleBox = { ...role("v0", 0, 0), width: 24, height: 40 };
    const v1: PositionedRoleBox = { ...role("v1", 0, 40), width: 24, height: 40 };
    const vertical: PositionedFactTypeNode = {
      ...horizontalFact([v0, v1]),
      orientation: "vertical",
      width: 24,
      height: 80,
    };
    expect(roleConnectionPoint(vertical, v0, { x: 12, y: -200 })).toEqual({ x: 12, y: 0 });
    expect(roleConnectionPoint(vertical, v1, { x: 12, y: 300 })).toEqual({ x: 12, y: 80 });
    // Beside a vertical fact, a role's line leaves from its left or right.
    expect(roleConnectionPoint(vertical, v1, { x: 300, y: 60 })).toEqual({ x: 24, y: 60 });
    expect(roleConnectionPoint(vertical, v0, { x: -300, y: 20 })).toEqual({ x: 0, y: 20 });
    // v0's bottom is v1's top, so a player straight below v0 takes a side.
    expect(roleConnectionPoint(vertical, v0, { x: 12, y: 300 }).y).toBe(20);
  });

  it("leaves an end role from its top when its player sits level beyond the far end", () => {
    // Known and accepted (diagram-role-anchors.spec.md): every usable side's
    // straight line cuts the fact type here, so the nearest is kept.
    const a = role("a", 0, 0);
    const ternary = horizontalFact([a, role("b", 40, 0), role("c", 80, 0)]);
    expect(roleConnectionPoint(ternary, a, { x: 400, y: 12 })).toEqual({ x: 20, y: 0 });
  });

  it("breaks a tie in the order left, right, top, bottom", () => {
    const solo = horizontalFact([r0]);
    // (-2, -14) is sqrt(680) from both the left midpoint (0, 12) and the
    // top midpoint (20, 0), and farther from the other two.
    expect(roleConnectionPoint(solo, r0, { x: -2, y: -14 })).toEqual({ x: 0, y: 12 });
  });
});

describe("entityBorderPoint", () => {
  it("lands on the rectangle border for an entity type", () => {
    const p = entityBorderPoint(entity("entity"), { x: 1000, y: 1000 });
    const nx = Math.abs(p.x - 50) / 50;
    const ny = Math.abs(p.y - 30) / 30;
    expect(Math.max(nx, ny)).toBeCloseTo(1);
  });

  it("lands on the ellipse for a value type", () => {
    const p = entityBorderPoint(entity("value"), { x: 1000, y: 1000 });
    const ex = (p.x - 50) / 50;
    const ey = (p.y - 30) / 30;
    expect(ex * ex + ey * ey).toBeCloseTo(1);
  });
});

describe("computeBounds", () => {
  it("returns a default canvas for an empty graph", () => {
    const bounds = computeBounds([], [], []);
    expect(bounds).toEqual({ originX: 0, originY: 0, width: 800, height: 600 });
  });

  it("pads the bounding box around a single node", () => {
    const node: PositionedNode = {
      kind: "object_type",
      id: "e",
      name: "E",
      objectTypeKind: "entity",
      x: 100,
      y: 100,
      width: 50,
      height: 40,
    };
    const bounds = computeBounds([node], [], []);
    expect(bounds).toEqual({ originX: 60, originY: 60, width: 130, height: 120 });
  });
});
