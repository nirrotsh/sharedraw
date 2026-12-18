import { test } from "node:test";
import assert from "node:assert/strict";
import { parsePatch } from "../../worker/shapes.ts";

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
test("parse supported drawing data and strip arbitrary metadata", () => {
  assert.deepEqual(parsePatch([{ ...rect, customData: { unknown: 42 } }]), [
    rect,
  ]);
  assert.ok(
    parsePatch([
      {
        ...rect,
        type: "arrow",
        points: [
          [0, 0],
          [10, 20],
        ],
        lastCommittedPoint: null,
        startBinding: null,
        endBinding: { elementId: "B", focus: 0, gap: 1 },
        startArrowhead: null,
        endArrowhead: "arrow",
        elbowed: false,
      },
    ]),
  );
});
test("malformed drawing rejects the entire batch", () => {
  for (const fields of [
    { type: "image" },
    { link: "https://example.com" },
    { index: "z1" },
    { version: 0 },
    { isDeleted: "true" },
    { id: "constructor" },
    { x: Infinity },
    { boundElements: [{}] },
    { type: "text", text: 12 },
    { type: "freedraw", points: [[1]] },
    { strokeColor: "url(external)" },
    { id: "A" },
  ]) {
    assert.equal(parsePatch([rect, { ...rect, id: "B", ...fields }]), null);
  }
});

import { Scene } from "../../worker/scene.ts";
test("a failed write leaves versions unchanged, conflicts preserve deletion records", () => {
  const [a] = parsePatch([rect])!;
  const scene = new Scene([a]);
  const del = { ...a, version: 2, isDeleted: true };
  assert.throws(() =>
    scene.apply([del], () => {
      throw Error("failure");
    }),
  );
  assert.deepEqual(scene.ordered(), [a]);
  assert.deepEqual(scene.apply([del], () => {})?.changed, [del]);
  assert.deepEqual(scene.apply([a], () => assert.fail())?.conflicts, [del]);
  assert.equal(scene.ordered()[0].isDeleted, true);
});
test("room capacity accounts for replacements, utf8 and commas, including after wake", () => {
  const [a] = parsePatch([rect])!;
  const scene = new Scene([a]);
  for (let i = 2; i < 3000; i++)
    assert.ok(scene.apply([{ ...a, version: i }], () => {}));
  const batch = Array.from({ length: 1999 }, (_, i) => ({ ...a, id: "B" + i }));
  assert.ok(scene.apply(batch, () => {}));
  const wake = new Scene(scene.ordered());
  assert.equal(
    wake.apply([{ ...a, id: "extra" }], () => assert.fail()),
    null,
  );
  const big = {
    ...a,
    type: "frame" as const,
    name: "界".repeat(2000),
    version: 5000,
  };
  assert.equal(
    wake.apply(
      batch.slice(0, 200).map((b) => ({ ...big, id: b.id })),
      () => assert.fail(),
    ),
    null,
  );
  assert.ok(wake.apply([big], () => {}));
});
