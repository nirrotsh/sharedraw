import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

function compare(kind, metrics, warning, budget, digits) {
  const read = (revision) =>
    JSON.parse(readFileSync(revision + "-" + kind + ".json", "utf8"));
  const base = read("base");
  const head = read("head");
  assert.ok(Object.keys(base).length);
  assert.deepEqual(Object.keys(base).sort(), Object.keys(head).sort());
  for (const name of Object.keys(base)) {
    for (const metric of metrics) {
      const before = metric ? base[name][metric] : base[name];
      const after = metric ? head[name][metric] : head[name];
      assert.ok(
        [before, after].every((x) => Number.isFinite(x) && x > 0),
        name,
      );
      const delta = (100 * (after - before)) / before;
      const status =
        delta > budget ? "Over budget" : delta > warning ? "Watch" : "OK";
      console.log(
        "|",
        name,
        metric,
        "|",
        before.toFixed(digits),
        "|",
        after.toFixed(digits),
        "|",
        delta.toFixed(1) + "%",
        "|",
        status,
        "|",
      );
    }
  }
}
console.log("## Performance comparison (advisory)\n");
console.log(
  "Time in ms, compressed JS in bytes. Positive changes mean slower or larger.\n",
);
console.log("| Workload | Base | Head | Change | Status |");
console.log("|---|---:|---:|---:|---|");
compare("size", [""], 3, 5, 0);
compare("time", ["median", "p95"], 10, 15, 4);
console.log(
  "\nWatch / budget thresholds are +3% / +5% for size and +10% / +15% for time.",
);
