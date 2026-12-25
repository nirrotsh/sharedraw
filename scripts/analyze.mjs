import { build } from "vite";
import { gzipSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import assert from "node:assert/strict";

const { output } = await build({
  build: { manifest: true },
  logLevel: "error",
});
const chunks = new Map(
  output.filter((item) => item.type === "chunk").map((c) => [c.fileName, c]),
);
const phases = new Map();
function mark(file, phase) {
  if (phases.has(file)) return;
  phases.set(file, phase);
  for (const dep of chunks.get(file).imports)
    if (chunks.has(dep)) mark(dep, phase);
}
for (const [source, phase] of [
  ["index.html", "Initial"],
  ["src/Room.tsx", "Board"],
]) {
  const entry = [...chunks.values()].find(
    (c) => c.facadeModuleId === resolve(source),
  );
  assert.ok(entry, "Missing build entry " + source);
  mark(entry.fileName, phase);
}

function contributors(modules) {
  const sizes = new Map();
  for (const [id, info] of Object.entries(modules)) {
    const path = id.split("node_modules/").at(-1);
    const name = id.includes("node_modules/")
      ? path
          .split("/")
          .slice(0, path.startsWith("@") ? 2 : 1)
          .join("/")
      : "App / runtime";
    sizes.set(name, (sizes.get(name) ?? 0) + info.renderedLength);
  }
  return Object.fromEntries([...sizes].sort((a, b) => b[1] - a[1]));
}

const rows = [...chunks.values()]
  .map((chunk) => ({
    file: chunk.fileName,
    phase: phases.get(chunk.fileName) ?? "Other",
    bytes: Buffer.byteLength(chunk.code),
    gzip: gzipSync(chunk.code).length,
    imports: chunk.imports,
    dynamicImports: chunk.dynamicImports,
    renderedLengths: contributors(chunk.modules),
  }))
  .sort((a, b) => b.bytes - a.bytes);

mkdirSync("test-results", { recursive: true });
writeFileSync("test-results/bundle.json", JSON.stringify(rows, null, 2));
console.log("### JavaScript bundle analysis\n");
console.log(
  "| Static dependency group | File | kB | gzip kB | Top contributors |",
);
console.log("|---|---|---:|---:|---|");
for (const row of rows.filter(
  (r, i) => i < 10 || r.bytes > 500000 || r.phase !== "Other",
)) {
  console.log(
    "|",
    row.phase,
    "|",
    row.file,
    "|",
    (row.bytes / 1000).toFixed(1),
    "|",
    (row.gzip / 1000).toFixed(1),
    "|",
    Object.keys(row.renderedLengths).slice(0, 3).join(", "),
    "|",
  );
}
console.log(
  "\nBoard excludes initial imports. Other chunks are outside both static graphs. Contributors rank by bundler rendered length before final minification.",
);
