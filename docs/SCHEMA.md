# Graph schema v0.3

`graph.json` is the stable boundary between analysis and reviewer surfaces.

```json
{
  "schemaVersion": "0.3",
  "sourceRoot": ".",
  "basis": "heuristic",
  "nodes": [{
    "id": "relative/path.ts",
    "kind": "route|component|state|test",
    "label": "Human label",
    "source": {"path": "relative/path.ts", "line": 1}
  }],
  "edges": [{"from": "a.ts", "to": "b.ts", "relation": "imports|tests"}],
  "limitations": ["..."],
  "filters": {"include": [], "exclude": []}
}
```

Consumers must treat `basis` and `limitations` as part of the evidence. A heuristic graph
must not be presented as an AST or runtime trace. Adapters may add fields, but should preserve
the provenance shape and schema version their output implements.

## Open Proof Bundle Protocol (PBP) v1

Visual verification bundles (`compare.json`) and browser sign-off receipts follow Draft 2020-12 JSON Schema defined in [`schemas/pbp-v1.schema.json`](../schemas/pbp-v1.schema.json), covering Git provenance fingerprints, spatial `diffBounds` + `regionSummary`, DOM geometry audits (`occludedCtas`, `clippedElements`), deterministic AI fix prompts, and optional human sign-off receipts.
