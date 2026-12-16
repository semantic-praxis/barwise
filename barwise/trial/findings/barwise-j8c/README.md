# barwise-j8c: an imported OpenAPI model does not survive barwise's own OpenAPI round trip

```sh
npm run trial:generate -- --customer C01 --tier small
cd trial/customers/C01-hospital/generated/small
barwise import model fhir-openapi.openapi.json --format openapi --output /tmp/in.orm.yaml
barwise export /tmp/in.orm.yaml --format openapi --output /tmp/out.json
barwise import model /tmp/out.json --format openapi --output /tmp/back.orm.yaml
barwise diff /tmp/in.orm.yaml /tmp/back.orm.yaml | head -30
```

Expected: only the deltas `trial/loss-sets/openapi.json` declares.

Observed (2.0.1, C01): 143 deltas. Reference mode `patientId` comes
back as `patient_id`; Provider, which had no preferred identifier,
comes back with one (`Provider has ProviderId`); reference fact types
such as `Patient references Payer` come back named by their property
(`Patient payerId Payer`), with new object types such as
`ProviderHasProvider`; definitions change. C07 shows the same with 140.

The kernel round trip (`model-roundtrip:openapi`, barwise-a0h) changes
no reference mode and no preferred identifier, so this is how the
importer names what it reads, not the value-type loss a0h covers.

Until barwise-sxh these two rows were classed as the export's comment
header. The imported models carry no validation errors, so no header
was written; the rows had been failing for this reason instead.
