# barwise-76l: the trial NORMA generator writes no external uniqueness, ring or deontic constraints

A defect in the trial harness, not in barwise.

```sh
npm run trial:generate -- --customer C09
f=trial/customers/C09-pharma/generated/small/legacy-norma.orm
grep -c '<orm:RingConstraint' "$f"                                       # 0
grep -o '<orm:UniquenessConstraint[^>]*>' "$f" | grep -vc 'IsInternal="true"'  # 0
grep -c 'Modality=' "$f"                                                 # 0
grep -n 'external_uniqueness\|type: ring\|modality: deontic' trial/customers/C09-pharma/kernel.orm.yaml
```

The kernel holds two external uniqueness constraints (the composite
subject key Study, Site and SubjectNumber; Subject and VisitNumber), one
acyclic ring constraint on AdverseEvent follow-up, and two deontic
mandatory constraints (MedDRA coding, SAE reporting). The generated NORMA
file carries none of them, and writes the two deontic mandatories as
alethic ones. `trial/lib/generators/norma.mjs` says why in its header: it
is deliberately minimal.

So five persona checks over `legacy-norma` cannot pass whatever the
importer does:

- clinical-data-manager: both composite keys, and the deontic coding rule.
- pharmacovigilance-lead: the deontic SAE reporting rule, and the acyclic
  follow-up ring (both its population check and its verbalization).

These rows were classified as barwise-nm4 until nm4's fix cleared the one
check in them that was the importer's (an internal uniqueness constraint
no fact referenced). What remained was this.

The fix is in the generator: write the three constraint kinds as the
NORMA tool does, or declare each check not expressible for this
generator in `customer.yaml`, with the reason.
