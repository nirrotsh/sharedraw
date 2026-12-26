import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  readFileSync,
  writeFileSync,
  copyFileSync,
  appendFileSync,
} from "node:fs";
import {
  sqliteMetrics,
  compare,
  metrics,
  read,
  references,
} from "./metrics.mjs";

const history = read("archive/docs/history.json");
const pin = readFileSync("scripts/history/baseline.txt", "utf8").trim();
const refs = references(history, pin);
const dir = "measurements/";
mkdirSync(dir, { recursive: true });
// Capture sizes before Playwright rebuilds dist without a manifest.
const sizes = execFileSync(process.execPath, ["scripts/bundle-size.mjs"]);
function sample(i, control = false, startup = true) {
  const cwd = control ? "control" : ".";
  const prefix = dir + (control ? "control-" : "") + i + "-";
  writeFileSync(
    prefix + "time.json",
    execFileSync(process.execPath, ["scripts/bench.mjs"], { cwd }),
  );
  if (startup) {
    execFileSync(
      "npx",
      ["playwright", "test", "--config", "tests/startup.config.ts"],
      { cwd, stdio: "inherit" },
    );
    copyFileSync(cwd + "/test-results/sync.json", prefix + "sync.json");
    copyFileSync(cwd + "/test-results/startup.json", prefix + "startup.json");
  }
  return metrics(prefix, control);
}
writeFileSync(dir + "0-size.json", sizes);
const samples = [sample(0)];
const controls = [];
const initial = compare(samples, refs);
if (initial.some((r) => r.confirm)) {
  const startup = initial.some(
    (r) => r.confirm && /^(startup|sync) /.test(r.name),
  );
  for (let i = 0; i < 3; i++) {
    if (i > 0) {
      writeFileSync(dir + i + "-size.json", sizes);
      samples.push(sample(i, false, startup));
    }
    controls.push(sample(i, true, startup));
  }
}
const rows = compare(samples, refs, controls);
const fmt = (n) => (n === null ? "—" : n.toFixed(1) + "%");
const lines = [
  "## Cumulative performance",
  "",
  "Percent change against main. Positive means slower or larger. Timing overruns require confirmation against the pinned code on the same runner.",
  "",
  "| Metric | Previous | Last 10 median | Version start | Fixed | Paired | Result |",
  "|---|---:|---:|---:|---:|---:|---|",
  ...rows.map((r) =>
    [
      "",
      r.name,
      ...r.deltas.map(fmt),
      fmt(r.paired),
      r.fail ? "Over budget" : r.warn ? "Watch" : "OK",
      "",
    ].join(" | "),
  ),
  "",
  "Fixed reference " +
    pin.slice(0, 7) +
    " · " +
    samples.length +
    " measurement set(s).",
];
console.log(lines.join("\n"));
if (process.env.GITHUB_STEP_SUMMARY)
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join("\n") + "\n");
writeFileSync(
  dir + "result.json",
  JSON.stringify({
    version: read("package.json").version,
    environment: [
      process.env.ImageOS,
      process.env.RUNNER_ARCH,
      process.version,
      read("node_modules/@playwright/test/package.json").version,
    ].join(" · "),
    values: {
      ...Object.fromEntries(rows.map((r) => [r.name, r.value])),
      // Exact statement budgets are enforced by the Worker test, including zero.
      ...sqliteMetrics(read(dir + "sqlite.json")),
    },
  }),
);
if (
  process.env.GITHUB_EVENT_NAME === "pull_request" &&
  rows.some((r) => r.fail)
)
  process.exitCode = 1;
