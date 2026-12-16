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
const SCREENED_ROLE = "_00000153-0000-4000-8000-000000000000";
const ARM_ROLE = "_00000144-0000-4000-8000-000000000000";

/** One binary fact type; `constraints` goes in the model-level section, `refs` in the fact's. */
function file(constraints: string, refs = "", arm = "", second = false): string {
  return `<?xml version="1.0" encoding="utf-8"?>
<ormRoot:ORM2 xmlns:orm="http://schemas.neumont.edu/ORM/2006-04/ORMCore" xmlns:ormRoot="http://schemas.neumont.edu/ORM/2006-04/ORMRoot">
  <orm:ORMModel id="_00000001-0000-4000-8000-000000000000" Name="Randomization">
    <orm:Objects>
      <orm:EntityType id="_00000007-0000-4000-8000-000000000000" Name="Arm" _ReferenceMode="arm_code">${arm}</orm:EntityType>
      <orm:EntityType id="_0000000C-0000-4000-8000-000000000000" Name="RandomizedSubject" _ReferenceMode="usubjid" />
      ${
    second
      ? `<orm:EntityType id="_0000000D-0000-4000-8000-000000000000" Name="Site" _ReferenceMode="site_code" />`
      : ""
  }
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
      ${second ? SECOND_FACT : ""}
    </orm:Facts>
    <orm:Constraints>
      ${constraints}
    </orm:Constraints>
  </orm:ORMModel>
</ormRoot:ORM2>`;
}

/** RandomizedSubject was screened at Site: a second fact type for a constraint to span. */
const SECOND_FACT =
  `<orm:Fact id="_00000152-0000-4000-8000-000000000000" _Name="RandomizedSubject was screened at Site">
        <orm:FactRoles>
          <orm:Role id="${SCREENED_ROLE}" Name="was screened at">
            <orm:RolePlayer ref="_0000000C-0000-4000-8000-000000000000" />
          </orm:Role>
          <orm:Role id="_00000154-0000-4000-8000-000000000000" Name="screened">
            <orm:RolePlayer ref="_0000000D-0000-4000-8000-000000000000" />
          </orm:Role>
        </orm:FactRoles>
        <orm:ReadingOrders>
          <orm:ReadingOrder id="_00000155-0000-4000-8000-000000000000">
            <orm:Readings><orm:Reading id="_00000156-0000-4000-8000-000000000000"><orm:Data>{0} was screened at {1}</orm:Data></orm:Reading></orm:Readings>
            <orm:RoleSequence><orm:Role ref="${SCREENED_ROLE}" /><orm:Role ref="_00000154-0000-4000-8000-000000000000" /></orm:RoleSequence>
          </orm:ReadingOrder>
        </orm:ReadingOrders>
      </orm:Fact>`;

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
  // Arm is identified by the subject assigned to it: one-to-one, with the
  // uniqueness on the identifying role named as the identifier.
  const ONE_TO_ONE = uniqueness(UC, [SUBJECT_ROLE])
    + uniqueness("_0000014A-0000-4000-8000-000000000000", [ARM_ROLE])
    + `<orm:MandatoryConstraint id="_0000014B-0000-4000-8000-000000000000" Name="MC2" IsSimple="true"><orm:RoleSequence><orm:Role ref="${ARM_ROLE}" /></orm:RoleSequence></orm:MandatoryConstraint>`;

  it("keeps one an entity names as its preferred identifier, as that identifier", () => {
    const xml = file(ONE_TO_ONE, "", `<orm:PreferredIdentifier ref="${UC}" />`);
    const model = mapUnderNormaIds(parseNormaXml(xml));
    const arm = model.getObjectTypeByName("Arm")!;
    const id = model.preferredIdentifierOf(arm.id);
    expect(id).toBeDefined();
    expect(model.getConstraint(id!)).toMatchObject({
      type: "internal_uniqueness",
      roleIds: [SUBJECT_ROLE],
    });
  });

  // A copy the fact does list, not marked preferred, must not crowd out
  // the unlisted one the entity names: the identifier would name nothing.
  it("keeps the named identifier beside an identical uniqueness the fact lists", () => {
    const listed = "_0000014C-0000-4000-8000-000000000000";
    const xml = file(
      ONE_TO_ONE + uniqueness(listed, [SUBJECT_ROLE]),
      `<orm:UniquenessConstraint ref="${listed}" />`,
      `<orm:PreferredIdentifier ref="${UC}" />`,
    );
    const model = mapUnderNormaIds(parseNormaXml(xml));
    const id = model.preferredIdentifierOf(model.getObjectTypeByName("Arm")!.id);
    expect(id).toBeDefined();
    expect(model.getConstraint(id!)).toMatchObject({
      type: "internal_uniqueness",
      roleIds: [SUBJECT_ROLE],
    });
  });

  // Attached to the fact type holding all its roles, or not at all: one
  // holding only some of them would keep a uniqueness over fewer roles than
  // the file states, which forbids tuples the source allows.
  it.each([
    ["two fact types", [SUBJECT_ROLE, SCREENED_ROLE]],
    ["a fact type and a role no fact holds", [
      SUBJECT_ROLE,
      "_000001FF-0000-4000-8000-000000000000",
    ]],
  ])("leaves one whose roles span %s", (_label, roles) => {
    const model = mapUnderNormaIds(parseNormaXml(file(uniqueness(UC, roles), "", "", true)));
    const internal = model.factTypes.flatMap((ft) => ft.internalConstraints)
      .filter((c) => c.type === "internal_uniqueness");
    expect(internal).toEqual([]);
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
