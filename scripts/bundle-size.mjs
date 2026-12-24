import { readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";

const manifest = JSON.parse(readFileSync("dist/.vite/manifest.json", "utf8"));
const bytes = (path) => gzipSync(readFileSync(path)).length;
// Count static imports once, even when the bundler splits vendor chunks.
const loaded = new Set();
function load(key) {
  if (loaded.has(key)) return 0;
  loaded.add(key);
  const chunk = manifest[key];
  if (!chunk) throw new Error("Missing build entry " + key);
  return (
    bytes("dist/" + chunk.file) +
    (chunk.imports ?? []).reduce((sum, dep) => sum + load(dep), 0)
  );
}
console.log(
  JSON.stringify({
    "Initial JS": load("index.html"),
    "Additional room JS": load("src/Room.tsx"),
    "Worker JS": bytes(".wrangler/bundle/index.js"),
  }),
);
