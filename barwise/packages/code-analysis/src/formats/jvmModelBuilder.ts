/**
 * Shared model builder for JVM languages (Java, Kotlin).
 *
 * Builds an ORM model from a CodeContext, handling annotation-based
 * constraints and JVM-specific patterns in addition to the common
 * type/validation/state transition extraction.
 */

import { OrmModel } from "@barwise/core";
import type { AnnotationConstraintContext, CodeContext } from "../types.js";
import {
  hasIdentifierMember,
  identifierMember,
  leftOutNames,
  skippedByName,
  skippedWarning,
  snakeIdName,
} from "./nonEntityNames.js";

/**
 * Build an ORM model from a JVM CodeContext.
 *
 * Handles:
 * 1. @Entity annotations -> entity types
 * 2. Enums -> value types with value constraints
 * 3. Interfaces and classes without @Entity -> entity types (heuristic)
 * 4. @ManyToOne/@OneToMany -> fact types
 * 5. @NotNull -> mandatory notes (tracked in warnings for now)
 * 6. @Size, @Min, @Max -> value constraint notes
 * 7. State transitions from switch/if patterns
 */
export function buildModelFromJvmContext(
  context: CodeContext,
  modelName: string,
  warnings: string[],
): OrmModel {
  const model = new OrmModel({ name: modelName });

  // Track which classes are annotated with @Entity
  const entityAnnotatedClasses = new Set<string>();
  for (const ann of context.annotations) {
    if (ann.annotation === "Entity" && ann.targetKind === "class") {
      entityAnnotatedClasses.add(ann.targetName);
    }
  }

  // 1. Enums become value types with value constraints
  for (const type of context.types) {
    if (type.kind === "enum" && type.members && type.members.length > 0) {
      model.addObjectType({
        name: type.name,
        kind: "value",
        dataType: { name: "text" },
        valueConstraint: {
          values: [...type.members],
        },
      });
    }
  }

  // 2. @Entity-annotated classes become entity types
  for (const className of entityAnnotatedClasses) {
    const existing = model.getObjectTypeByName(className);
    if (existing) continue;

    const typeDef = context.types.find((t) => t.name === className);
    model.addObjectType({
      name: className,
      kind: "entity",
      referenceMode: inferReferenceMode(
        className,
        typeDef?.members,
        context.annotations,
        typeDef?.filePath,
      ),
    });
  }

  // 3. Interfaces and classes without @Entity become entity types, unless the
  // name marks them as non-entities; each skip is named below
  // (docs/specs/code-import-non-entity-names.spec.md).
  const skipped: string[] = [];
  for (const type of context.types) {
    if (type.kind === "interface" || type.kind === "class") {
      if (model.getObjectTypeByName(type.name)) continue;

      const identified = hasIdentifierMember(type.name, type.members)
        || context.annotations.some((a) =>
          a.annotation === "Id" && a.className === type.name && a.filePath === type.filePath
        );
      if (skippedByName(type.name, "jvm", identified)) {
        skipped.push(type.name);
        continue;
      }

      model.addObjectType({
        name: type.name,
        kind: "entity",
        referenceMode: inferReferenceMode(
          type.name,
          type.members,
          context.annotations,
          type.filePath,
        ),
      });
    }
  }

  // 4. Type aliases with string literal unions become value types
  for (const type of context.types) {
    if (type.kind === "type_alias" && type.members && type.members.length > 0) {
      if (model.getObjectTypeByName(type.name)) continue;

      model.addObjectType({
        name: type.name,
        kind: "value",
        dataType: { name: "text" },
        valueConstraint: {
          values: [...type.members],
        },
      });
    }
  }

  // 5. @ManyToOne/@OneToMany annotations -> fact types
  for (const ann of context.annotations) {
    if (ann.annotation === "ManyToOne" || ann.annotation === "OneToOne") {
      const sourceEntity = model.getObjectTypeByName(ann.className);
      // Try to infer target entity from field name (PascalCase)
      const targetName = toPascalCase(ann.targetName);
      const targetEntity = model.getObjectTypeByName(targetName);

      if (sourceEntity && targetEntity && sourceEntity.id !== targetEntity.id) {
        try {
          const factName = `${ann.className} has ${targetName}`;
          model.addFactType({
            name: factName,
            roles: [
              { name: ann.className, playerId: sourceEntity.id },
              { name: targetName, playerId: targetEntity.id },
            ],
            readings: [`{0} has {1}`],
          });
        } catch {
          // May fail if fact type already exists
        }
      }
    }
  }

  // 6. Track annotation constraints in warnings for review
  const constraintAnnotations = context.annotations.filter((a) =>
    ["NotNull", "NotBlank", "NotEmpty", "Size", "Min", "Max", "Pattern", "Column"].includes(
      a.annotation,
    )
  );

  for (const ann of constraintAnnotations) {
    const paramStr = Object.entries(ann.parameters)
      .map(([k, v]) => `${k}=${String(v)}`)
      .join(", ");
    const detail = paramStr ? `(${paramStr})` : "";
    warnings.push(
      `Annotation @${ann.annotation}${detail} on ${ann.className}.${ann.targetName} -- `
        + `review for ORM constraint mapping (${ann.filePath}:${ann.line})`,
    );
  }

  // 7. State transitions suggest value constraints
  for (const transition of context.stateTransitions) {
    if (transition.transitions && transition.transitions.length > 0) {
      const allValues = new Set<string>();
      for (const t of transition.transitions) {
        allValues.add(t.from);
        allValues.add(t.to);
      }

      const typeName = toPascalCase(transition.stateField);
      if (!model.getObjectTypeByName(typeName)) {
        model.addObjectType({
          name: typeName,
          kind: "value",
          dataType: { name: "text" },
          valueConstraint: {
            values: [...allValues],
          },
        });
      }
    }
  }

  // Built last: a skipped name the code also declares as an enum or a type
  // alias may have arrived since as a value type, and is not left out.
  const skipWarning = skippedWarning(
    leftOutNames(skipped, context.types, (n) => model.getObjectTypeByName(n) !== undefined),
    "jvm",
  );
  if (skipWarning) warnings.push(skipWarning);

  if (context.types.length === 0 && context.annotations.length === 0) {
    warnings.push("No types or annotations found in scope");
  }

  return model;
}

/**
 * Infer a reference mode for an entity type.
 *
 * For JVM entities, check for @Id-annotated fields first,
 * then fall back to member-based inference.
 */
function inferReferenceMode(
  typeName: string,
  members: readonly string[] | undefined,
  annotations: readonly AnnotationConstraintContext[],
  filePath: string | undefined,
): string {
  // Check for @Id annotation on a field in this class. The file is matched
  // too when it is known, as in the non-entity rescue, so a same-named
  // class elsewhere cannot lend its @Id field.
  const idAnnotation = annotations.find(
    (a) =>
      a.annotation === "Id" && a.className === typeName
      && (filePath === undefined || a.filePath === filePath),
  );
  if (idAnnotation) {
    return idAnnotation.targetName;
  }

  return identifierMember(typeName, members) ?? snakeIdName(typeName);
}

function toPascalCase(name: string): string {
  return name
    .replace(/[-_](\w)/g, (_, c: string) => c.toUpperCase())
    .replace(/^(\w)/, (_, c: string) => c.toUpperCase());
}
