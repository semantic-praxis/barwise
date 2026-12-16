# barwise-hex: the C05 merge base holds a subset constraint naming a missing role

```sh
barwise validate trial/findings/barwise-hex/base.orm.yaml
barwise merge trial/findings/barwise-hex/base.orm.yaml trial/findings/barwise-hex/incoming.orm.yaml --output /tmp/merged.orm.yaml
```

`base` is the model the trial holds for C05 at sprint 5 before the merge
step. `incoming` is `base` with "Material is component of Material"
renamed to "Material is part of Material", nothing else.

Expected: a base with no dangling reference, so the rename merges.

Observed (2026-12-11): `validate` reports that the subset constraint over
"Batch is released to StorageLocation" names role
`unresolved.r-inspection-lot-inspects-batch-batch`, which no fact type has
(`constraint/across-fact-types-unknown-role`). The merge refuses on that
error and names it. The refusal is correct; the open question is which
earlier step left the base with the dangling role.

This directory was `barwise-nqd`, which reported that the merge refused
without naming the error. The merge now names it.
