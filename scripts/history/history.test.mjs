import test from "node:test";
import assert from "node:assert/strict";
import {
  applyBackfill,
  sqliteMetrics,
  compare,
  references,
  syncLatency,
} from "./metrics.mjs";
test("rolling history excludes PRs and keeps release and fixed anchors", () => {
  const rows = Array.from({ length: 12 }, (_, i) => ({
    kind: "main",
    sha: String(i),
    version: i < 8 ? "0.1.0" : "0.1.1",
    values: { size: i + 1 },
  }));
  rows.push({ kind: "head", values: { size: 500 } });
  const refs = references(rows, "0");
  assert.deepEqual(
    Object.values(refs).map((r) => r.size),
    [12, 7.5, 9, 1],
  );
  assert.throws(() => references(rows, "absent"));
});
test("small PR changes accumulate against the fixed baseline", () => {
  const [size] = compare([{ "gzip / Initial": 112 }], {
    previous: { "gzip / Initial": 111 },
    fixed: { "gzip / Initial": 100 },
  });
  assert.ok(size.fail);
  assert.equal(size.confirm, false);
});
test("time budgets require confirmation and reject transient spikes", () => {
  for (const [key, limit] of [
    ["startup / board", 25],
    ["sync / click", 25],
    ["cpu / sort", 20],
  ]) {
    const refs = { fixed: { [key]: 100 } };
    const sample = (n) => ({ [key]: n });
    const check = (...values) =>
      compare(
        values.map(sample),
        refs,
        values.map(() => sample(100)),
      )[0];
    assert.ok(check(130).confirm);
    assert.ok(!check(130, 100, 100).fail);
    assert.ok(!check(130, 105, 131).fail);
    assert.ok(check(130, 132, 131).fail);
    const slowMachine = [130, 131, 132].map(sample);
    assert.ok(!compare(slowMachine, refs, slowMachine)[0].fail);
    assert.ok(!check(100 + limit, 100 + limit, 100 + limit).fail);
    assert.ok(check(100 + limit).warn);
  }
});

test("CPU-only retries keep the original sync measurement", () => {
  const [row] = compare(
    [{ "sync / click": 42 }, {}, {}],
    { fixed: { "sync / click": 40 } },
    [{}, {}, {}],
  );
  assert.equal(row.value, 42);
  assert.equal(row.paired, null);
});

test("sync latency uses 20 valid samples and nearest-rank p95", () => {
  const samples = Array.from({ length: 20 }, (_, i) => 20 - i);
  assert.deepEqual(syncLatency(samples), { median: 10.5, p95: 19 });
  assert.throws(() => syncLatency(samples.slice(1)));
  samples[0] = 0;
  assert.throws(() => syncLatency(samples));
});

test("SQLite reports preserve zeros and reject missing or invalid counts", () => {
  const stats = { reads: 0, writes: 2 };
  const frames = { pointers: stats, patch: stats, replay: stats };
  const report = { cold: frames, warm: frames, "after flush": frames };
  const values = sqliteMetrics(report);
  assert.equal(Object.keys(values).length, 18);
  assert.equal(values["sqlite / warm / pointers / reads"], 0);
  assert.equal(values["sqlite / after flush / patch / writes"], 2);
  assert.throws(() => sqliteMetrics({ cold: frames }));
  stats.reads = -1;
  assert.throws(() => sqliteMetrics(report));
});

test("backfill preserves imported PRs, existing results and original run links on retry", () => {
  const key = "sync / click to remote canvas / median";
  const history = [
    { kind: "head", sha: "a", run: 1, values: { cpu: 5 } },
    { kind: "main", sha: "b", run: 2, values: { cpu: 8 } },
  ];
  const additions = [
    { ...history[0], kind: "main" },
    { sha: "b", values: { [key]: 42 } },
  ];
  applyBackfill(history, additions, 3, "runner");
  applyBackfill(history, additions, 4, "different runner");
  assert.equal(history.length, 3);
  assert.equal(history[0].kind, "head");
  assert.equal(history[2].kind, "main");
  assert.deepEqual(history[1], {
    kind: "main",
    sha: "b",
    run: 2,
    values: { cpu: 8, [key]: 42 },
    syncRun: 3,
    syncEnvironment: "runner",
  });
});
