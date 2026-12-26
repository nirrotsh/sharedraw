import { execFileSync } from "node:child_process";
import { writeFileSync, copyFileSync, mkdirSync, cpSync } from "node:fs";
import { applyBackfill, read } from "./metrics.mjs";
const { GITHUB_SHA: sha, GITHUB_RUN_ID: run } = process.env;
const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();
const file = "archive/docs/history.json";
const history = read(file);
applyBackfill(
  history,
  read("measurements/backfill.json"),
  Number(run),
  read("measurements/result.json").environment,
);
const pr = git("show", "-s", "--format=%s", sha).match(
  /(?:Merge pull request #|\(#)(\d+)/,
);
const row = {
  kind: "main",
  sha,
  pr: pr ? Number(pr[1]) : null,
  run: Number(run),
  date: git("show", "-s", "--format=%cI", sha),
  ...read("measurements/result.json"),
};
if (!history.some((r) => r.kind === "main" && r.sha === sha)) history.push(row);
history.sort((a, b) => Date.parse(a.date) - Date.parse(b.date));
const json = (v) => JSON.stringify(v, null, 2) + "\n";
writeFileSync(file, json(history));
mkdirSync("archive/releases", { recursive: true });
const seen = new Set();
for (const item of history) {
  if (item.kind !== "main" || seen.has(item.version)) continue;
  seen.add(item.version);
  writeFileSync("archive/releases/" + item.version + ".json", json(item));
}
cpSync("measurements", "archive/raw/" + run, { recursive: true });
copyFileSync("scripts/history/index.html", "archive/docs/index.html");
