import { readFileSync } from "node:fs";
import { syncLatency } from "./history/metrics.mjs";
import assert from "node:assert/strict";

function read(path) {
  const samples = JSON.parse(readFileSync(path, "utf8"));
  assert.equal(samples.length, 60);
  return samples;
}
const base = read("base-startup.json");
const head = read("head-startup.json");
console.log("## Cold browser startup (advisory)\n");
console.log("| Screen | Metric | Base | Head | Change |");
console.log("|---|---|---:|---:|---:|");
for (const screen of ["login", "dashboard", "board"]) {
  function metrics(samples) {
    const rows = samples.filter((s) => s.screen === screen);
    assert.equal(rows.length, 20);
    const sorted = (values) => {
      assert.ok(values.every((v) => Number.isFinite(v) && v > 0));
      return values.sort((a, b) => a - b);
    };
    const median = (v) => (v[9] + v[10]) / 2;
    const time = sorted(rows.map((r) => r.ms));
    const bytes = sorted(
      rows.map((r) => r.scripts.reduce((sum, s) => sum + s.bytes, 0)),
    );
    return {
      "Median ms": median(time),
      "P95 ms": time[18],
      "Median decoded JS kB": median(bytes) / 1000,
    };
  }
  const before = metrics(base),
    after = metrics(head);
  for (const key of Object.keys(before)) {
    const delta = 100 * (after[key] / before[key] - 1);
    console.log(
      "|",
      screen,
      "|",
      key,
      "|",
      before[key].toFixed(1),
      "|",
      after[key].toFixed(1),
      "|",
      delta.toFixed(1) + "%",
      "|",
    );
  }
}
console.log(
  "\n20 fresh Chromium contexts per screen on a local Worker. Positive changes mean slower or larger.",
);
const latency = (revision) =>
  syncLatency(JSON.parse(readFileSync(revision + "-sync.json", "utf8")));
const previous = latency("base"),
  current = latency("head");
console.log("\n## Click to remote canvas (ms)\n");
console.log("| Metric | Base | Head | Change |");
console.log("|---|---:|---:|---:|");
for (const key of ["median", "p95"]) {
  const delta = 100 * (current[key] / previous[key] - 1);
  console.log(
    "|",
    key,
    "|",
    previous[key].toFixed(1),
    "|",
    current[key].toFixed(1),
    "|",
    delta.toFixed(1) + "%",
    "|",
  );
}
console.log(
  "\n20 inserts after four warmups in two Chromium processes on loopback.",
);
