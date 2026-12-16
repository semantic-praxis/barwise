/**
 * Law: every counterexample the generator emits trips its own rule.
 *
 * `CounterexampleGenerator.test.ts` states this by example, over one
 * hand-built constraint-rich model. That model is a readable record of
 * the cases its author thought of; this asserts the same thing over
 * every model the arbitrary reaches, which is the difference that
 * matters for an omission-shaped defect. Spec:
 * docs/specs/core-model-laws.spec.md, WS3.
 *
 * A failure prints the seed and the shrunk model, so one recorded value
 * reproduces it.
 */

/** See `serialization.law.test.ts`: 250 runs under parallel coverage. */
const LAW_TIMEOUT_MS = 120_000;

import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { generateCounterexamples } from "../../src/counterexample/CounterexampleGenerator.js";
import { CONSTRAINT_TYPES } from "../../src/model/Constraint.js";
import { arbOrmModel, RUNS, SEED } from "../arbitraries/model.js";
import {
  counterexampleRoundTripFailure,
  expectedRuleFor,
  type LocalStray,
  localStrays,
  rulesFromKind,
} from "../helpers/counterexampleRules.js";

describe("law: a counterexample is the inverse of population validation", () => {
  it("every generated counterexample trips its own rule", { timeout: LAW_TIMEOUT_MS }, () => {
    fc.assert(
      fc.property(arbOrmModel(), (model) => {
        expect(counterexampleRoundTripFailure(model)).toBeUndefined();
      }),
      { seed: SEED, numRuns: RUNS },
    );
  });
});

describe("coverage: the law reaches every constraint kind that has a generator", () => {
  /**
   * The law above is vacuous for a kind the generator never emits over
   * these models, and the reader cannot tell which kinds those are. This
   * names them: every kind mapped to a rule must be exercised by at
   * least one sampled model, and the expected set is derived from the
   * metamodel's own list rather than restated, so a new constraint kind
   * with a generator fails here until the arbitrary can build one.
   */
  const models = fc.sample(arbOrmModel(), { seed: SEED, numRuns: RUNS });

  it("emits a counterexample for each mapped kind", () => {
    const seen = new Set<string>();
    for (const model of models) {
      for (const ce of generateCounterexamples(model)) seen.add(ce.constraintType);
    }
    const mapped = CONSTRAINT_TYPES.filter((type) => expectedRuleFor(type) !== null);
    expect([...seen].sort()).toEqual([...mapped].sort());
  });
});

/**
 * The rules a counterexample still trips besides its own, by data it
 * minted itself, inside the fact types it populated -- with the reason
 * each is still open.
 *
 * A RATCHET, not an allowance. The law below fails on a rule id that is
 * not here AND on one that is here and no longer strays, so this list
 * always enumerates exactly what is open, the way
 * `audit-baseline.json` and `rubric-baseline.json` do for their
 * findings.
 *
 * Keyed to rule ids and a count rather than to the 56
 * (constraint kind -> rule) pairs the sweep measures. Pairs assert more
 * and are a worse artifact: any change to `arbOrmModel` reshuffles all
 * 56 rows, and a contributor facing 56 diff lines regenerates the
 * baseline instead of reading it. Rule ids survive a reshuffle, and the
 * count still only comes down deliberately.
 *
 * Spec: `docs/specs/counterexample-stray-rules.spec.md`.
 */
const LOCAL_STRAY_BASELINE = {
  // 123 until a constraint across fact types stopped having a host fact
  // type (orm-format-3 WS3c): the 12 more are join exclusions whose
  // generated host was unpopulated, which used to count them non-local.
  // Checked by diffing the per-pair stray table from the old and the new
  // classifier over the sampled models: all 12 are
  // join-exclusion-violation, and no other kind moved.
  // Their reach is all that decides now. The count rose because what it
  // measures was corrected, not because a stray came back.
  // 141 from 135 when the arbitrary's preferred identifier gained the
  // uniqueness on its value's role, without which it identifies nothing
  // (orm-format-3 WS4a). The per-pair diff: all six are new
  // internal_uniqueness counterexamples, tripping rules already listed
  // (value-type data type 2, join exclusion 2, value-type domain 1, value
  // comparison 1); no other kind moved.
  // 110 from 141 when `join_ring` joined the constraint kinds
  // (join-ring-constraint WS1). Unlike the two notes above, this is not a
  // per-pair diff: adding a kind reshuffles every draw of the seeded
  // sample, so the two samples hold different models. The reshuffled
  // sample also reached three generator gaps -- a mandatory, a ring and
  // an external uniqueness counterexample minted from a domain naming one
  // value, which then satisfied its own constraint -- and those
  // generators now emit none there, which removes their strays too.
  // 108 from 110 when the arbitrary stopped building join constraints
  // over one path taken twice (barwise-1014). The draws are unchanged, so
  // this is a per-pair diff, and only join rows moved: join exclusion 25
  // to 3, and join subset (13) and join equality (7) appear, since a join
  // over two different paths can now fail. What strays is what the
  // minter cannot see, as for the sibling-role rows below: the tuples it
  // mints must also match each other across the operands (a fact type
  // read both ways asks for each tuple reversed, too), and only fact
  // types the counterexample populated count.
  // 73 from 108 when a value type that admits no value became a model
  // error, `constraint/value-type-admits-nothing` (barwise-1017). Its
  // strays are the model's, reported once by that rule, so
  // `modelExplainedRuleIds` stops counting them; the sample is unchanged,
  // and all 35 were the two value-type rules.
  occurrences: 73,
  reasons: {
    // barwise-cfv: the minter offers no value the player's data type and
    // domain BOTH admit, where one exists -- a boolean over a range
    // holding 1 gets an enumerated "v1". What is left once contradictory
    // value types are excluded (barwise-1017).
    "population/value-type-data-type-violation": "no candidate clears both layers",
    "population/value-type-domain-violation": "no candidate clears both layers",
    // barwise-1015: the minter knows what each ROLE admits, not what the
    // fact type's other constraints require of the tuple as a whole --
    // distinct values under irreflexivity, ordered ones under a value
    // comparison, a bounded count under a cardinality.
    "population/ring-violation": "sibling-role constraint",
    "population/join-ring-violation": "sibling-role constraint",
    "population/join-exclusion-violation": "sibling-role constraint",
    "population/join-subset-violation": "sibling-role constraint",
    "population/join-equality-violation": "sibling-role constraint",
    "population/frequency-violation": "sibling-role constraint",
    "population/value-comparison-violation": "sibling-role constraint",
    "population/unary-role-cardinality-violation": "sibling-role constraint",
    "population/exclusion-violation": "sibling-role constraint",
    "population/exclusive-or-violation": "sibling-role constraint",
    "population/mandatory-violation": "sibling-role constraint",
    "population/disjunctive-mandatory-violation": "sibling-role constraint",
  } as Record<string, string>,
};

/**
 * The (constraint kind -> stray rule) breakdown, most frequent first.
 *
 * Attached to the failure messages below rather than kept as a separate
 * sweep script. barwise-995's number was produced by a sweep that was
 * never committed, so the next reader could neither reproduce it nor
 * see what made it up (barwise-999). A count that moves and a reader
 * who then has to rebuild the instrument is the same problem as a count
 * that goes stale.
 */
function strayTable(strays: readonly LocalStray[]): string {
  const counts = new Map<string, number>();
  for (const s of strays) {
    const key = `${s.constraintType} -> ${s.ruleId}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([key, n]) => `  ${String(n).padStart(4)}  ${key}`)
    .join("\n");
}

describe("ratchet: a counterexample's own filler values break less than they did", () => {
  const models = fc.sample(arbOrmModel(), { seed: SEED, numRuns: RUNS });
  const strays = models.flatMap((model) => localStrays(model));

  it("trips no rule the baseline does not name", () => {
    const seen = [...new Set(strays.map((s) => s.ruleId))].sort();
    const named = Object.keys(LOCAL_STRAY_BASELINE.reasons).sort();
    // Both directions in one assertion: a new stray rule and a baseline
    // row that has been fixed are the same kind of staleness.
    expect(seen, `local strays by (kind -> rule):\n${strayTable(strays)}`).toEqual(named);
  });

  it("trips exactly as many as the baseline records", () => {
    // Exact, not a ceiling. A ceiling lets an improvement go unrecorded,
    // and the next reader cannot tell whether 40 under a cap of 123 is
    // progress or a measurement that stopped working.
    expect(strays.length, `local strays by (kind -> rule):\n${strayTable(strays)}`)
      .toBe(LOCAL_STRAY_BASELINE.occurrences);
  });
});

describe("the two constraint-kind tables agree where both speak", () => {
  it("every expected rule is one the kind can produce", () => {
    // `RULE_BY_TYPE` says which rule a counterexample of a kind must
    // trip; `RULES_FROM_KIND` says which rules the kind can report at
    // all. A hand-maintained pair either drifts or is checked.
    for (const type of CONSTRAINT_TYPES) {
      const expected = expectedRuleFor(type);
      if (expected === null) continue;
      expect(rulesFromKind(type)).toContain(expected);
    }
  });
});
