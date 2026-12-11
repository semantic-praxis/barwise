/**
 * A NORMA file lists each internal constraint from its fact, under
 * <orm:InternalConstraints>, and also declares it at model level with its
 * own role sequence. The importer attached internal uniqueness and
 * frequency constraints only through the per-fact reference, so a file
 * declaring them at model level alone lost them, with exit 0 and no
 * warning, while the mandatory beside them survived (barwise-nm4;
 * reproduction in trial/findings/barwise-nm4/). The imported model then
 * allowed what the source forbids.
 */
import { describe, expect, it } from "vitest";
import { parseNormaXml } from "../src/norma/NormaXmlParser.js";
import { mapUnderNormaIds } from "./helpers/underNormaIds.js";

const SUBJECT_ROLE = "_00000143-0000-4000-8000-000000000000";
const ARM_ROLE = "_00000144-0000-4000-8000-000000000000";

/** One binary fact type; `constraints` goes in the model-level section, `refs` in the fact's. */
function file(constraints: string, refs = "", arm = ""): string {
  return `<?xml version="1.0" encoding="utf-8"?>
<ormRoot:ORM2 xmlns:orm="http://schemas.neumont.edu/ORM/2006-04/ORMCore" xmlns:ormRoot="http://schemas.neumont.edu/ORM/2006-04/ORMRoot">
  <orm:ORMModel id="_00000001-0000-4000-8000-000000000000" Name="Randomization">
    <orm:Objects>
      <orm:EntityType id="_00000007-0000-4000-8000-000000000000" Name="Arm" _ReferenceMode="arm_code">${arm}</orm:EntityType>
      <orm:EntityType id="_0000000C-0000-4000-8000-000000000000" Name="RandomizedSubject" _ReferenceMode="usubjid" />
    </orm:Objects>
    <orm:Facts>
      <orm:Fact id="_00000142-0000-4000-8000-000000000000" _Name="RandomizedSubject is assigned to Arm">
        <orm:FactRoles>
          <orm:Role id="${SUBJECT_ROLE}" Name="is assigned to">
            <orm:RolePlayer ref="_0000000C-0000-4000-8000-000000000000" />
          </orm:Role>
          <orm:Role id="${ARM_ROLE}" Name="is assigned">
            <orm:RolePlayer ref="_00000007-0000-4000-8000-000000000000" />
          </orm:Role>
        </orm:FactRoles>
        <orm:ReadingOrders>
          <orm:ReadingOrder id="_00000145-0000-4000-8000-000000000000">
            <orm:Readings><orm:Reading id="_00000146-0000-4000-8000-000000000000"><orm:Data>{0} is assigned to {1}</orm:Data></orm:Reading></orm:Readings>
            <orm:RoleSequence><orm:Role ref="${SUBJECT_ROLE}" /><orm:Role ref="${ARM_ROLE}" /></orm:RoleSequence>
          </orm:ReadingOrder>
        </orm:ReadingOrders>
        ${refs ? `<orm:InternalConstraints>${refs}</orm:InternalConstraints>` : ""}
      </orm:Fact>
    </orm:Facts>
    <orm:Constraints>
      ${constraints}
    </orm:Constraints>
  </orm:ORMModel>
</ormRoot:ORM2>`;
}

function uniqueness(id: string, roles: string[], extra = ""): string {
  return `<orm:UniquenessConstraint id="${id}" Name="IUC${
    id.slice(6, 8)
  }" IsInternal="true"${extra}><orm:RoleSequence>${
    roles.map((r) => `<orm:Role ref="${r}" />`).join("")
  }</orm:RoleSequence></orm:UniquenessConstraint>`;
}

const MANDATORY =
  `<orm:MandatoryConstraint id="_00000148-0000-4000-8000-000000000000" Name="MC72" IsSimple="true"><orm:RoleSequence><orm:Role ref="${SUBJECT_ROLE}" /></orm:RoleSequence></orm:MandatoryConstraint>`;
const UC = "_00000147-0000-4000-8000-000000000000";

function constraintsOf(xml: string) {
  const model = mapUnderNormaIds(parseNormaXml(xml));
  return model.getFactTypeByName("RandomizedSubject is assigned to Arm")!.internalConstraints;
}

describe("internal constraints declared at model level only (barwise-nm4)", () => {
  it("keeps an internal uniqueness no fact references, beside the mandatory", () => {
    const cs = constraintsOf(file(uniqueness(UC, [SUBJECT_ROLE]) + MANDATORY));
    expect(cs.map((c) => c.type).sort()).toEqual(["internal_uniqueness", "mandatory"]);
    expect(cs.find((c) => c.type === "internal_uniqueness")).toMatchObject({
      roleIds: [SUBJECT_ROLE],
    });
  });

  // The three controls the reproduction names.
  it.each([
    ["spanning both roles", [SUBJECT_ROLE, ARM_ROLE]],
    ["on the other role", [ARM_ROLE]],
  ])("keeps one %s", (_label, roles) => {
    const cs = constraintsOf(file(uniqueness(UC, roles)));
    expect(cs).toHaveLength(1);
    expect(cs[0]).toMatchObject({ type: "internal_uniqueness", roleIds: roles });
  });

  it("keeps a deontic one deontic", () => {
    const cs = constraintsOf(file(uniqueness(UC, [SUBJECT_ROLE], ` Modality="Deontic"`)));
    expect(cs[0]).toMatchObject({ type: "internal_uniqueness", modality: "deontic" });
  });

  it("keeps an internal frequency no fact references", () => {
    const cs = constraintsOf(file(
      `<orm:FrequencyConstraint id="_00000149-0000-4000-8000-000000000000" Name="FC1" MinFrequency="2" MaxFrequency="3"><orm:RoleSequence><orm:Role ref="${ARM_ROLE}" /></orm:RoleSequence></orm:FrequencyConstraint>`,
    ));
    expect(cs).toHaveLength(1);
    expect(cs[0]).toMatchObject({ type: "frequency", roleIds: [ARM_ROLE], min: 2, max: 3 });
  });

  // The trial's legacy generator omits every per-fact reference, the
  // preferred identifier's included, so the identifier must still resolve.
  it("keeps one an entity names as its preferred identifier, as that identifier", () => {
    const xml = file(uniqueness(UC, [SUBJECT_ROLE]), "", `<orm:PreferredIdentifier ref="${UC}" />`);
    const model = mapUnderNormaIds(parseNormaXml(xml));
    const arm = model.getObjectTypeByName("Arm")!;
    const id = model.preferredIdentifierOf(arm.id);
    expect(id).toBeDefined();
    expect(model.getConstraint(id!)).toMatchObject({
      type: "internal_uniqueness",
      roleIds: [SUBJECT_ROLE],
    });
  });

  // Attached to the fact type holding all its roles, or not at all: one
  // holding only some of them would keep a narrower constraint than the
  // file states, which allows tuples the source forbids.
  it("leaves one whose roles no single fact type holds", () => {
    const cs = constraintsOf(
      file(uniqueness(UC, [SUBJECT_ROLE, "_000001FF-0000-4000-8000-000000000000"])),
    );
    expect(cs.filter((c) => c.type === "internal_uniqueness")).toEqual([]);
  });

  // The referenced path is unchanged: one constraint, not a second copy
  // from the model-level declaration.
  it("adds no copy of one the fact does reference", () => {
    const cs = constraintsOf(
      file(uniqueness(UC, [SUBJECT_ROLE]), `<orm:UniquenessConstraint ref="${UC}" />`),
    );
    expect(cs).toHaveLength(1);
  });
});
