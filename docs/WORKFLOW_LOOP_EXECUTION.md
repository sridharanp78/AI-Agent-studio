# Loop Over Items

The **Loop Over Items** workflow node performs bounded per-item processing on an incoming item array.

## Parameters

Configure the node's JSON parameters:

```json
{
  "batchSize": 25,
  "maxIterations": 5000,
  "mapping": {
    "displayName": "{{name}}",
    "processed": true
  }
}
```

- `batchSize`: number of processed items grouped into each output batch (1–1,000; default 1).
- `maxIterations`: hard cap on the number of source items (1–5,000; default 5,000).
- `mapping`: optional safe JSON mapping evaluated independently against each item. Exact expressions preserve the source value's type.

## Output

The node returns:
- `items`: all processed items in their original order.
- `batches`: the processed items grouped by `batchSize`.
- `loop`: completion summary with total iterations and batch count.
- `items[].loop`: per-item `iteration`, `itemIndex`, `batchIndex`, `batchItemIndex`, `isFirst`, `isLast`, and `totalItems`.

Empty input completes with zero iterations and no batches. Invalid limits or inputs exceeding `maxIterations` fail before processing. Per-item mappings use the same bounded transform evaluator and prototype-property protections as the Transform node.

## Current execution boundary

This is bounded per-item iteration and batching. The workflow engine does not yet execute an arbitrary cyclic graph body once per item or implement n8n's complete Split In Batches continuation semantics. Downstream workflow nodes receive the completed item collection and its batch metadata.
