# Role lines meet the role box on the side facing their player, and the layout can count what makes it hard to read

Status: Implemented (both workstreams, 2026-12-24). Recomputed with the
shipped computeLayoutMetrics over the same 56 models: lines through their
own fact type 386 before and 17 after (its exact segment tests count 386
where the planning script's sampling counted 354), role-line crossings
1,512 and 1,476, lines through another node 763 and 756. Over the corpus
test's five models: 21, 12 and 12 before; 19, 12 and 0 after. One case
the plan gave to middle roles alone also holds for an end role: when its
player sits level with the far end of a fact type of three or more
roles, every usable side's line cuts the fact type, so the nearest is
kept. Preferring a side whose line stays out was tried and changed no
line in the 56 models, so it was not kept. The metrics read constraint
nodes as the circles they are drawn as.

Created: 2026-12-24
Last-updated: 2026-12-24
Tracking: barwise-mdk
Touches: barwise/packages/diagram/src/layout/EdgeRouting.ts, barwise/packages/diagram/src/layout/metrics.ts, barwise/packages/diagram/src/layout/CollisionResolver.ts, barwise/packages/diagram-ui/src/OrmDiagram.tsx, barwise/packages/diagram/tests/layout/EdgeRouting.test.ts, barwise/packages/diagram/tests/layout/metrics.test.ts, barwise/packages/diagram-ui/src/parts/RoleEdge.tsx, barwise/packages/diagram-ui/tests/golden/goldens/
Plan-reviewed: 395f769e (code-review, pr-review)

## Principle

A diagram is read, so the layout's job is a property of the reader: can
they follow each line from a role to its player. The code has a shadow
of that property, the three metrics in `metrics.ts` (node overlaps, total
edge length, aspect ratio), and none of the three sees a line. So a line
that doubles back through its own fact type, or one that runs through
three other boxes on its way, passes every check there is. This spec
fixes the one cause of that which is local to a role, and adds measures
of the rest, so later tuning ratchets on what the reader sees rather than
on what is easy to count (root CLAUDE.md, "the shadow and the
property").

The owner asked for this on 2026-12-19: "anchor lines to the midpoint of
the closest side on the fact box, and have any mandatory constraint dot
be at that same point."

## The reading (measured before the plan)

Over the 56 `.orm.yaml` files git tracks outside test directories that
load and lay out, measured on 2026-12-24 at main `e9cbf214` by a script
outside the repository that reads each `PositionedGraph`:

| Measure, summed over 56 models            | Today | Nearest-side anchor |
| ----------------------------------------- | ----- | ------------------- |
| Role lines                                | 1,896 | 1,896               |
| Lines through their own fact type         | 354   | 20                  |
| Pairs of role lines that cross            | 1,512 | 1,504               |
| Line-and-node pairs, the node neither end | 1,561 | 1,596               |
| Total role-line length (px)               | 579k  | 572k                |

The fourth row counts pairs. Today 758 distinct lines (40%) pass through
at least one node that is neither their player nor their fact type: 444
hits on entity types, 547 on value types, 569 on other fact types and 12
on constraint circles (that breakdown from a second reading, which draws
value types as ellipses; the table's reading used boxes for both, so
its pair count is close to the breakdown's but not equal).

The script is not in the repository, and its corpus is wider than the
metrics test's five models. What carries into the code is its
definitions, which workstream 1 adopts; the review recomputes the
reading with the shipped `computeLayoutMetrics` and puts it in the pull
request.

Why lines cross their own fact type today: `FactTypePlacement` orders a
binary's roles so the first player is to the left of (or above) the
second, so a binary's fixed ends usually face their players. They do not
when a player sits above or below a horizontal fact type, or beside a
vertical one, and a middle role's line always leaves from its centre.

Three things follow. Anchoring removes 94% of the lines that cross back
through their own fact type, and changes nothing else much. Crossings
and lines through other nodes are as common after it as before, because
they come from where ELK and the placement put the nodes, not from where
a line meets its role. And no current metric would have shown any of
the three rows that matter.

The 20 lines left are middle roles of a ternary or larger fact type
whose player sits beyond one end of the fact type: the role's left and
right sides are shared with its neighbours, so its line leaves from the
top or the bottom and crosses a neighbour's box. Routing around that is
a bend in the line, which is out of scope here.

## Scope

In scope:

- When a role edge is routed, the system shall attach it at the midpoint
  of the side of the role box nearest the centre of its player, choosing
  among the sides not shared with a neighbouring role box in the same
  fact type. Ties are broken in a fixed side order (left, right, top,
  bottom), so the choice is deterministic.
- When a role is mandatory, the diagram shall draw the mandatory dot
  centred on that attachment point.
- When a layout's metrics are computed, the system shall also report the
  number of role-line pairs that cross, the number of role lines that
  pass through the interior of a node other than their two ends, and the
  number that pass through the interior of their own fact type.
- The metrics corpus test shall gain an assertion that holds each of
  those, summed over its five models, at or below the value measured
  when this lands, as the coverage floors are held.
- When a mandatory dot is drawn, it shall be drawn after the nodes, so
  the role box does not cover half of it.

Out of scope: moving nodes to reduce crossings or lines through nodes
(the next pass of tuning, which these measures make possible); bent or
orthogonal lines; constraint and subtype edges, which keep their
attachment; any change to the `.orm.yaml` format or the layout's
placement of nodes.

## Inventory

| Module                                     | Current state                                                                                     | Verdict                                                                   |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| `diagram/src/layout/EdgeRouting.ts`        | `roleConnectionPoint(ft, role)`: first role at the outer end, last at the other, middle at centre | takes the player's position; nearest usable side                          |
| `diagram/src/layout/metrics.ts`            | overlaps, total edge length, aspect ratio                                                         | three line measures added                                                 |
| `diagram-ui/src/parts/RoleEdge.tsx`        | draws the dot 20px from the role end, toward the player                                           | draws the line only                                                       |
| `diagram-ui/src/OrmDiagram.tsx`            | draws edges, then nodes, so anything at a role end sits under the role box                        | draws the mandatory dots in a layer after the nodes                       |
| `diagram/src/layout/CollisionResolver.ts`  | says the dot sits on the edge and so needs no room                                                | comment corrected: the dot reaches 4px past the side, within the 30px gap |
| `diagram-ui/tests/golden/goldens/`         | exact SVGs for the example models and fixtures                                                    | regenerated; every role line's end and every dot moves                    |
| `diagram/tests/layout/EdgeRouting.test.ts` | pins the fixed-end rule                                                                           | pins the nearest-side rule                                                |
| `diagram/tests/layout/metrics.test.ts`     | definitions on hand-built graphs, ranges over the corpus                                          | definitions and ceilings for the new measures                             |

Not affected: the VS Code webview draws through `@barwise/diagram-ui`,
so it changes with `RoleEdge` and needs no edit. The layout laws
(`diagram-layout-laws.spec.md`) stay true: a side midpoint lies on the
role box, so every edge still ends on its node.

## Target architecture

```
@barwise/diagram (pure)
  roleConnectionPoint(ft, role, toward: Position): Position
    sides of the role box, minus those shared with a neighbour
    -> the side midpoint nearest `toward` (ties: left, right, top, bottom)
  routeRoleEdges: toward = the player's centre; the player's border point
    is then taken toward that anchor, as now
  computeLayoutMetrics(graph) -> { ...as now,
    roleEdgeCrossings, roleEdgesThroughNodes, roleEdgesThroughOwnFactType }

@barwise/diagram-ui
  RoleEdge: the line only
  OrmDiagram: after the nodes, a dot at points[last] (the role end) of
    each mandatory role edge, radius as now
```

## Alternatives considered

- **Attach at the point of the role box nearest the player (anywhere on
  its border).** Shortest lines, but two roles of one fact type could
  end a pixel apart at a corner, and the dot would sit on a corner. The
  owner asked for side midpoints.
- **Keep the dot on the line, between the role and the player, as
  now.** It reads as part of the line rather than the role. NORMA draws
  the dot at the object type end; the owner asked for the role end, so
  this follows the owner, and the difference from NORMA is said here so a
  reader comparing the two knows it is chosen.
- **Choose the side by the direction of the player rather than the
  nearest midpoint.** Gives the same side in nearly every case and needs
  an angle convention; the distance rule needs none.

## Workstreams (each independently shippable)

### 1. The line measures

Add the three counts to `computeLayoutMetrics`, defined over straight
segments: two lines cross when their interiors intersect and they share
no end; a line passes through a node when a point of its interior lies
inside the node's box shrunk by one pixel (an ellipse for a value type).
Unit tests on hand-built graphs pin each definition, and the corpus test
records today's sums over its five models as ceilings. First, so the
second workstream's effect shows as a number.

### 2. Nearest-side anchors and the dot at the anchor

Change `roleConnectionPoint`, `RoleEdge` and `OrmDiagram` as above, and
correct the `CollisionResolver` comment. Regenerate the goldens with
`UPDATE_GOLDEN=1`, and re-record all three ceilings to what this
measures: lines through their own fact type fall, and lines through
other nodes may rise slightly, as the reading shows (1,561 to 1,596
pairs over 56 models), because a line that no longer starts on the far
side of its fact type can reach a node it used to miss.

## API and migration impact

- `roleConnectionPoint` gains a third parameter; its callers are
  `routeRoleEdges` and the tests. `computeLayoutMetrics` gains fields
  and stays internal to the package, as its spec's note says.
- Every golden SVG with a role line changes. No other package changes.

## Open decisions (for review)

- **Sides that carry decoration.** On a horizontal fact type the top of
  a role box carries its uniqueness bar and the bottom the frequency
  label and the fact type's name; on a vertical one they sit left and
  right. Over the 56 models, 812 of the 1,896 anchors (43%) would land
  on such a side, so the line starts under the bar or passes the name.
  Recommended: anchor there as asked, and judge it on the screenshots;
  if a line through the name reads badly, a follow-up moves the name to
  a side no line uses. The alternative, preferring the two ends unless
  the player is well above or below, departs from the owner's words.

- **The middle role whose player sits beyond an end.** Its line crosses
  a neighbour's box (the 20 left). Recommended: accept it here and leave
  it to the bent-line work, since a fix needs a bend.

## Risks and testing

- The goldens change wholesale, which hides a wrong line among right
  ones. Review is by picture: the example diagrams before and after,
  rendered on a private page for the owner, alongside the metric deltas.
- The laws suite and the existing metric ranges must still pass.

## Non-goals

- No change to where nodes go. Crossings and lines through other nodes
  are measured here and reduced in a later pass.
