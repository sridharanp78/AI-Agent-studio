# Loop Over Items

The **Loop Over Items** node runs a connected workflow body once per input batch. It supports a real loop-back connection and a separate done output.

## Canvas wiring

1. Connect the incoming workflow path to the Loop Over Items input.
2. Connect the node's **LOOP** output to the first node in the body.
3. Connect the final body node back to the Loop Over Items input.
4. Connect the node's **DONE** output to the path that should run after all batches finish.

The engine removes the loop-back edge only for topological scheduling, executes the body subgraph once per batch, aggregates each body's outputs, then activates the DONE branch. Body nodes are not executed a second time by the outer scheduler.

## Parameters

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

- `batchSize`: items grouped into each loop pass (1–1,000; default 1).
- `maxIterations`: maximum source items accepted (1–5,000; default 5,000).
- `mapping`: optional safe JSON mapping applied independently to each source item before batching.

## Output and execution records

- `items`: final items returned by the terminal node(s) of the loop body.
- `batches`: final items grouped by loop pass.
- `loop.iterations`: completed batch passes.
- `loop.itemIterations`: number of source items processed.
- `items[].loop.iteration`: one-based batch pass number.
- `items[].loop.itemIteration`: one-based item position across the whole input.
- `items[].loop.batchIndex` and `batchItemIndex`: zero-based batch and in-batch positions.
- Body execution records include `loopNodeId`, `loopIteration`, and `loopBatchIndex`.
- Each body node's output entry contains an `iterations` array with its per-pass outputs.

## Safety limits

- Maximum 5,000 input items and 1,000 items per batch.
- Maximum 10,000 loop-body node executions per workflow run.
- A loop body containing AI or external-service nodes is limited to 10 batch passes.
- One Loop Over Items node is allowed per workflow execution; nested Loop nodes are not yet supported.
- Trigger nodes cannot appear inside a loop body. Body nodes cannot have incoming connections from outside the loop.
- Empty input completes with zero passes. Invalid limits, missing loop-back connections, and malformed branch wiring fail closed.

The loop body reuses the normal workflow executor, so supported nodes keep their existing validation and execution behavior. Integrations that are not configured remain blocked.
