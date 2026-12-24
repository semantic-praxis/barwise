import type { PositionedEdge } from "@barwise/diagram";
import * as t from "@barwise/diagram/theme";
import type { JSX } from "react";
import { pathData } from "./pathData.js";

export function RoleEdge(props: {
  edge: PositionedEdge;
  ghost: boolean;
  opacity: number | undefined;
}): JSX.Element | null {
  const { edge, ghost, opacity } = props;
  if (edge.points.length < 2) return null;

  return (
    <g style={{ opacity: ghost ? 0.35 : opacity }}>
      <path
        data-kind="edge"
        data-source={edge.sourceNodeId}
        data-target={edge.targetNodeId}
        d={pathData(edge.points)}
        fill="none"
        stroke={t.COLOR_EDGE}
        strokeWidth={1.2}
      />
    </g>
  );
}

/**
 * The mandatory dot of a role edge, at the role end: the point where the
 * line meets its role box (diagram-role-anchors.spec.md). Drawn after the
 * nodes, since a dot drawn with its line would sit half under the role
 * box. NORMA puts the dot at the object type end; the owner asked for
 * the role end.
 */
export function MandatoryDot(props: {
  edge: PositionedEdge;
  ghost: boolean;
  opacity: number | undefined;
}): JSX.Element | null {
  const { edge, ghost, opacity } = props;
  if (!edge.isMandatory || edge.points.length < 2) return null;
  const end = edge.points[edge.points.length - 1]!;
  return (
    <circle
      data-kind="mandatory-dot"
      cx={end.x}
      cy={end.y}
      r={t.MANDATORY_DOT_RADIUS}
      fill={t.COLOR_MANDATORY}
      style={{ opacity: ghost ? 0.35 : opacity }}
    />
  );
}
