import { readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import semver from "semver";

const read = (path) => JSON.parse(readFileSync(path, "utf8"));
const { version } = read("package.json");
const lock = read("package-lock.json");
assert.equal(lock.version, version, "Lockfile version mismatch");
assert.equal(lock.packages[""].version, version, "Root package mismatch");

const log = readFileSync("CHANGELOG.md", "utf8");
const [, pending, ...releases] = log.split(/^## /m);
assert.equal(pending?.split("\n")[0], "Unreleased");
let previous;
for (const section of releases) {
  const heading = section.split("\n")[0];
  const match = /^(\S+) - \d{4}-\d{2}-\d{2}$/.exec(heading);
  assert.ok(
    match && semver.valid(match[1]) === match[1],
    "Invalid heading: " + heading,
  );
  const current = match[1];
  if (previous)
    assert.ok(semver.gt(previous, current), "Expected newest versions first");
  else
    assert.equal(
      current,
      version,
      "Latest changelog version must match package.json",
    );
  assert.match(section, /^- \S/m, "Missing changes for " + current);
  previous = current;
}
assert.ok(previous, "Missing version history");

const action = process.argv[2];
if (action !== "check") {
  assert.ok(
    ["major", "minor", "patch"].includes(action),
    "Choose major, minor or patch",
  );
  assert.match(pending, /^- \S/m, "Add changes under Unreleased first");
  const next = semver.inc(version, action);
  const date = new Date().toISOString().slice(0, 10);
  execFileSync(
    process.execPath,
    [
      process.env.npm_execpath,
      "version",
      next,
      "--no-git-tag-version",
      "--ignore-scripts",
    ],
    { stdio: "inherit" },
  );
  writeFileSync(
    "CHANGELOG.md",
    log.replace(/^## Unreleased$/m, `## Unreleased\n\n## ${next} - ${date}`),
  );
}
