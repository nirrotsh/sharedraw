import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  copyFileSync,
  appendFileSync,
} from "node:fs";
import { compare, metrics, read, references } from "./metrics.mjs";

const history = read("archive/docs/history.json");
const pin = readFileSync("scripts/history/baseline.txt", "utf8").trim();
const refs = references(history, pin);
const dir = "measurements/";
mkdirSync(dir, { recursive: true });
function capture(file, script) {
  writeFileSync(
    file,
    execFileSync(process.execPath, ["scripts/" + script + ".mjs"]),
  );
}
function sample(i) {
  const prefix = dir + i + "-";
  capture(prefix + "size.json", "bundle-size");
  capture(prefix + "time.json", "bench");
  if (existsSync("tests/startup.bench.ts")) {
    execFileSync("npm", ["run", "bench:startup"], { stdio: "inherit" });
    copyFileSync("test-results/startup.json", prefix + "startup.json");
  }
  return metrics(prefix);
}
const samples = [sample(0)];
if (compare(samples, refs).some((r) => r.confirm))
  samples.push(sample(1), sample(2));
const rows = compare(samples, refs);
const fmt = (n) => (n === null ? "—" : n.toFixed(1) + "%");
const lines = [
  "## Cumulative performance",
  "",
  "Percent change against main. Positive means slower or larger. Timing overruns trigger two additional runs.",
  "",
  "| Metric | Previous | Last 10 median | Version start | Fixed | Result |",
  "|---|---:|---:|---:|---:|---|",
  ...rows.map((r) =>
    [
      "",
      r.name,
      ...r.deltas.map(fmt),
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
    values: Object.fromEntries(rows.map((r) => [r.name, r.value])),
  }),
);
if (
  process.env.GITHUB_EVENT_NAME === "pull_request" &&
  rows.some((r) => r.fail)
)
  process.exitCode = 1;
