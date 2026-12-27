# Board deletion experiment

**Recommendation: keep the current Promise implementation.** Two sequential
operations and a durable retry record already express the required recovery
policy. Effect adds a typed failure channel and composable timeouts and retries.
Here, both implementations still need the same storage interface, ordering
guarantees and scheduled sweep. Revisit this decision if multiple workflows
need shared cancellation or resource management.

## Reproduce from the repository root

Use Node 24. The root install supplies the real Worker dependencies, TypeScript
and Node types. The separate lockfile keeps Effect out of production.

```sh
npm ci
npm ci --prefix experiments/effect
npm test --prefix experiments/effect
npm run bench --prefix experiments/effect
```

Tests run both implementations through a room failure, a directory failure
and successful replay. The pilot also demonstrates an opt-in timeout and one
bounded retry. Timing out a Promise does not guarantee cancellation of an
in-flight storage operation. Retrying the whole workflow can repeat erasure.
Production relies on the scheduled sweep and idempotent storage operations.
Neither experimental policy is enabled by the adapter.

## Local measurements

One run on Node 24.22.1, macOS x64, Effect 4.2.2 and esbuild 0.28.2.

| Implementation | Minified Worker bytes | Gzip bytes | Wall µs/op | CPU µs/op |
| -------------- | --------------------: | ---------: | ---------: | --------: |
| Promise        |             1,155,496 |    285,980 |       0.44 |      0.63 |
| Effect         |             1,189,221 |    297,908 |       3.60 |      4.81 |

The pilot added 11,928 compressed bytes in this build. The benchmark substitutes
the deletion adapter in memory and checks that only the pilot imports Effect.
Both builds use the same esbuild flags. Wrangler may produce different sizes.

Timings are medians of 11 alternating batches of 3,000 successful calls after
1,000 warmups per adapter. In-memory async operations isolate orchestration
overhead. Process CPU includes runtime and GC work. No Cloudflare traffic,
D1 writes, Durable Object calls or production latency measurements are involved.
These timings are descriptive and do not gate CI.
