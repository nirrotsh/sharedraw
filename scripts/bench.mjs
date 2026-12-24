import assert from "node:assert/strict";
import { SceneSync, PATCH_LIMIT } from "../src/sync.ts";
import { Scene } from "../worker/scene.ts";
import { parsePatch } from "../worker/shapes.ts";

const rect = {
  type: "rectangle",
  id: "A",
  version: 1,
  versionNonce: 2,
  index: "a0",
  isDeleted: false,
  x: 0,
  y: 0,
  width: 60,
  height: 30,
  angle: 0,
  strokeColor: "#111111",
  backgroundColor: "transparent",
  fillStyle: "solid",
  strokeWidth: 2,
  strokeStyle: "solid",
  roundness: null,
  roughness: 1,
  opacity: 100,
  seed: 4,
  updated: 100,
  locked: false,
  link: null,
  frameId: null,
  groupIds: [],
  boundElements: null,
};

const results = {};
function measure(name, run) {
  const samples = [];
  for (let i = 0; i < 120; i++) {
    const start = performance.now();
    const count = run(i + 2);
    const elapsed = performance.now() - start;
    assert.ok(count > 0, name);
    if (i >= 20) samples.push(elapsed);
  }
  samples.sort((a, b) => a - b);
  results[name] = { median: (samples[49] + samples[50]) / 2, p95: samples[94] };
}

for (const size of [100, 1000, 2000]) {
  const shapes = Array.from({ length: size }, (_, i) => ({
    ...rect,
    id: "r" + i,
    x: i,
    index: "a0" + String(i).padStart(4, "0") + "V",
  }));
  const patch = shapes.slice(0, 50);
  assert.equal(parsePatch(shapes)?.length, size);
  const scene = new Scene(shapes);
  const sync = new SceneSync();
  sync.initialize(shapes, true);

  measure("remote edit + copy / " + size, (version) => {
    if (!sync.receive([{ ...shapes[0], version, x: version }])) return 0;
    return sync.elements.length === size;
  });
  measure(
    "apply edit / " + size,
    (version) =>
      scene.apply([{ ...shapes[0], version, x: version }], () => {})?.changed
        .length,
  );
  measure("order scene / " + size, () => scene.ordered().length === size);
  measure("reconnect / " + size, () => {
    sync.initialize(shapes, true);
    return sync.elements.length === size;
  });
  if (size === 100) {
    measure("validate 50 shapes", () => parsePatch(patch)?.length === 50);
    measure("local edit + flush 50 shapes", (version) => {
      for (const shape of patch) sync.local({ ...shape, version, x: version });
      let bytes = 0;
      sync.flush((data) => {
        bytes += Buffer.byteLength(data);
      });
      sync.receive([], true);
      return bytes > 0 && bytes <= PATCH_LIMIT && !sync.saving;
    });
  }
}
console.log(JSON.stringify(results, null, 2));
