import type { PositionedConstraintEdge } from "@barwise/diagram";
import * as t from "@barwise/diagram/theme";
import type { JSX } from "react";
import { pathData } from "./pathData.js";

export function ConstraintEdge(
  props: { edge: PositionedConstraintEdge; ghost: boolean; },
): JSX.Element | null {
  const { edge, ghost } = props;
  if (edge.points.length < 2) return null;
  return (
    <path
      data-kind="constraint-edge"
      d={pathData(edge.points)}
      fill="none"
      stroke={t.COLOR_CONSTRAINT_STROKE}
      strokeWidth={t.CONSTRAINT_STROKE_WIDTH}
      strokeDasharray={t.CONSTRAINT_EDGE_DASH}
      style={ghost ? { opacity: 0.35 } : undefined}
    />
  );
}
