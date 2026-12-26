import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { read, syncLatency } from "./metrics.mjs";

const history = read("archive/docs/history.json");
const main = (sha) => history.find((r) => r.kind === "main" && r.sha === sha);
const additions = [];
const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();
mkdirSync("measurements", { recursive: true });

// The #16 merge also contains #15's reporting scripts. Verify the actual
// benchmark inputs, including the manifest apart from the extra CLI command.
for (const [pr, sha, head] of [
  [
    15,
    "adaf9059277652b892a3e2e2dcbd21923b8aa6d4",
    "daba818c51d852f3d239f47e2428246c475e8af1",
  ],
  [
    16,
    "947264251ed8ad856319c2472d4917f5694b3cb6",
    "d81eb1264bd3a51f4bb415cfbe0ab48c72edc589",
  ],
]) {
  if (main(sha)) continue;
  const source = history.find(
    (r) => r.kind === "head" && r.sha === head && r.pr === pr,
  );
  if (!source) throw Error("Missing imported run for #" + pr);
  git(
    "diff",
    "--exit-code",
    head,
    sha,
    "--",
    ".",
    ":!README.md",
    ":!CHANGELOG.md",
    ":!.github/workflows/performance.yml",
    ":!scripts/analyze.mjs",
    ":!package.json",
  );
  const manifest = (ref) => {
    const pkg = JSON.parse(git("show", ref + ":package.json"));
    delete pkg.scripts.analyze;
    return JSON.stringify(pkg);
  };
  if (manifest(head) !== manifest(sha))
    throw Error("Benchmark manifest changed");
  additions.push({
    ...source,
    kind: "main",
    sha,
    date: git("show", "-s", "--format=%cI", sha),
    environment:
      source.environment + " · reconstructed from " + head.slice(0, 7),
  });
}

// Run the same two-browser harness on both sides of the flush interval change.
for (const sha of [
  "dfc0fb36f3ce80ed0f473cf7901be3646d4d2b46",
  "15c9300e2bdb94a0fbad98e9a10c3b1f775c3595",
]) {
  const row = main(sha);
  if (!row) throw Error("Missing main snapshot " + sha);
  if (row.values["sync / click to remote canvas / median"] !== undefined)
    continue;
  const cwd = mkdtempSync(join(tmpdir(), "history-"));
  try {
    const run = (cmd, ...args) =>
      execFileSync(cmd, args, { cwd, stdio: "inherit" });
    const tar = join(cwd, "source.tar");
    git("archive", "-o", tar, sha);
    run("tar", "-xf", tar);
    for (const file of [
      "startup.config.ts",
      "sync.bench.ts",
      "sync-client.ts",
      "sign-in.ts",
    ])
      copyFileSync("tests/" + file, join(cwd, "tests", file));
    run("npm", "ci");
    run(
      "npx",
      "playwright",
      "test",
      "--config",
      "tests/startup.config.ts",
      "sync.bench.ts",
    );
    const raw = join(cwd, "test-results/sync.json");
    const stats = syncLatency(read(raw));
    copyFileSync(raw, "measurements/" + sha + "-sync.json");
    additions.push({
      sha,
      values: Object.fromEntries(
        Object.entries(stats).map(([k, v]) => [
          "sync / click to remote canvas / " + k,
          v,
        ]),
      ),
    });
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}
writeFileSync("measurements/backfill.json", JSON.stringify(additions));
