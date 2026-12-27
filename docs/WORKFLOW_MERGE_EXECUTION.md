# Merge node

The Merge node waits for its connected input branches and combines their item collections. Connect at least two incoming branches.

## Modes

### Append (default)

Concatenate all input item arrays in connection order.

```json
{ "mode": "append" }
```

### Combine by position

Merge objects at the same zero-based item position. If an item is missing on one branch, fields from the other branches are retained. When fields collide, `preferLast` (default) uses the last input; `preferInput1` keeps the first input's value.

```json
{ "mode": "combineByPosition", "conflictResolution": "preferLast" }
```

### Combine by matching fields

Join exactly two input branches using one or more field paths. Matching keys are compared as stable composite values. Duplicate keys produce one output for each matching pair.

```json
{ "mode": "combineByFields", "fields": ["customerId"], "joinMode": "inner" }
```

- `inner`: only matching items.
- `left`: keep all left items and add matching right fields.
- `outer`: keep unmatched items from both branches.

### Choose branch

Pass through one connected input, selected by one-based input index.

```json
{ "mode": "chooseBranch", "inputIndex": 2 }
```

## Limits and safety

- At least two connected inputs are required.
- Maximum output is 5,000 items by default; configure a lower `maxItems` if needed.
- Matching field paths use the same safe path parser as other data nodes; prototype properties are rejected.
- Object merges reject prototype keys and do not mutate source items.
