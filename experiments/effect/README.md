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
in-flight storage operation. The test completes the erase after timeout and
checks that directory removal never starts. Combining timeout and retry can
start overlapping erasures, so keep those policies separate. Tests cover
synchronous throws and exhaustion of the retry at either step.
Production relies on the scheduled sweep and idempotent storage operations.
Neither experimental policy is enabled by the adapter.

## Local measurements

One run on Node 24.22.1, macOS x64, Effect 4.2.2 and esbuild 0.28.2.

| Implementation | Minified Worker bytes | Gzip bytes |       Wall µs/op |        CPU µs/op |
| -------------- | --------------------: | ---------: | ---------------: | ---------------: |
| Promise        |             1,155,642 |    286,057 | 0.33 (0.31–0.43) | 0.35 (0.31–0.48) |
| Effect         |             1,189,367 |    297,986 | 3.09 (2.92–4.24) | 3.83 (3.53–5.22) |

The pilot added 11,929 compressed bytes in this build. The benchmark substitutes
the deletion adapter in memory and checks that only the pilot imports Effect.
Both builds use the same esbuild flags. Wrangler may produce different sizes.

Timings are medians (min–max) of 11 alternating batches of 100,000 successful calls after
10,000 warmups per adapter. In-memory async operations isolate orchestration
overhead. Process CPU includes runtime and GC work. No Cloudflare traffic,
D1 writes, Durable Object calls or production latency measurements are involved.
The ratio varies by machine. This excludes failure paths, module startup and
execution inside workerd. These timings are descriptive and do not gate CI.
The workflow runs for experiment changes or manual dispatch. Rerun it after
Worker or dependency changes before using the figures for a new decision.
