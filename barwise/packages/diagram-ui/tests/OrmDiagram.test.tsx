/**
 * Tests for OrmDiagram's interactive-state rendering.
 *
 * renderDiagramSvg.test covers the static path; this covers the props the
 * static renderer always passes as null/0 -- selection, highlight dimming,
 * and live drag offset -- by rendering the pure component directly with
 * react-dom/server.
 */
import { generateDiagram } from "@barwise/diagram";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ModelBuilder } from "../../core/tests/helpers/ModelBuilder.js";
import { OrmDiagram } from "../src/OrmDiagram.js";

type DiagramModel = Parameters<typeof generateDiagram>[0];
const NONE: ReadonlySet<string> = new Set();

function twoEntityModel(): DiagramModel {
  return new ModelBuilder("M")
    .withEntityType("A", { referenceMode: "id" })
    .withEntityType("B", { referenceMode: "id" })
    .withBinaryFactType("A relates to B", {
      role1: { player: "A", name: "relates to" },
      role2: { player: "B", name: "is related to by" },
    })
    .build();
}

async function objectTypeNodeId(model: DiagramModel): Promise<{
  layout: Awaited<ReturnType<typeof generateDiagram>>["layout"];
  id: string;
}> {
  const { layout } = await generateDiagram(model);
  const id = layout.nodes.find((n) => n.kind === "object_type")!.id;
  return { layout, id };
}

describe("OrmDiagram interactive rendering", () => {
  it("draws a selection outline for the selected node", async () => {
    const { layout, id } = await objectTypeNodeId(twoEntityModel());
    const out = renderToStaticMarkup(
      <OrmDiagram
        graph={layout}
        ghostIds={NONE}
        selectedId={id}
        highlightIds={null}
        dragId={null}
        dragDx={0}
        dragDy={0}
      />,
    );
    // The selection rectangle uses COLOR_SELECTION.
    expect(out).toContain("#0a84ff");
  });

  it("dims nodes outside the highlight set", async () => {
    const { layout, id } = await objectTypeNodeId(twoEntityModel());
    const out = renderToStaticMarkup(
      <OrmDiagram
        graph={layout}
        ghostIds={NONE}
        selectedId={null}
        highlightIds={new Set([id])}
        dragId={null}
        dragDx={0}
        dragDy={0}
      />,
    );
    // Non-highlighted elements render at 0.15 opacity.
    expect(out).toContain("0.15");
  });

  it("applies a live translate to the dragged node", async () => {
    const { layout, id } = await objectTypeNodeId(twoEntityModel());
    const out = renderToStaticMarkup(
      <OrmDiagram
        graph={layout}
        ghostIds={NONE}
        selectedId={null}
        highlightIds={null}
        dragId={id}
        dragDx={10}
        dragDy={5}
      />,
    );
    expect(out).toContain("translate(10,5)");
  });
  it("dims a ghost constraint node and its edges, and only a ghost one", async () => {
    const model = new ModelBuilder("M")
      .withEntityType("A", { referenceMode: "id" })
      .withEntityType("B", { referenceMode: "id" })
      .withBinaryFactType("A likes B", {
        role1: { player: "A", name: "likes" },
        role2: { player: "B", name: "is liked by" },
      })
      .withBinaryFactType("A hates B", {
        role1: { player: "A", name: "hates" },
        role2: { player: "B", name: "is hated by" },
      })
      .build();
    model.addConstraint({
      type: "exclusion",
      roleIds: [
        model.getFactTypeByName("A likes B")!.roles[0]!.id,
        model.getFactTypeByName("A hates B")!.roles[0]!.id,
      ],
    });
    const { layout } = await generateDiagram(model);
    const constraintId = layout.nodes.find((n) => n.kind === "constraint")!.id;
    const render = (ghostIds: ReadonlySet<string>) =>
      renderToStaticMarkup(
        <OrmDiagram
          graph={layout}
          ghostIds={ghostIds}
          selectedId={null}
          highlightIds={null}
          dragId={null}
          dragDx={0}
          dragDy={0}
        />,
      );
    const solid = render(NONE);
    expect(solid).not.toContain("data-ghost");
    expect(solid).not.toContain("opacity:0.35");

    const ghost = render(new Set([constraintId]));
    expect(ghost).toMatch(/data-kind="constraint"[^>]*data-ghost="true"[^>]*opacity:0.45/);
    expect(ghost.match(/data-kind="constraint-edge"[^>]*opacity:0.35/g)).toHaveLength(2);
  });
});
