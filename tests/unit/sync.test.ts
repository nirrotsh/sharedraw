import { test } from "node:test";
import assert from "node:assert/strict";
import {
  SceneSync,
  patchBudget,
  PATCH_LIMIT,
  byIndex,
  newer,
} from "../../src/sync.ts";
const item = (id: string, version = 1, text = "") => ({
  id,
  index: "a0",
  version,
  versionNonce: 1,
  text,
});
const create = () => new SceneSync<ReturnType<typeof item>>();
test("remote winner before first flush clears saving and never echoes", () => {
  const q = create();
  q.local(item("a"));
  assert.ok(q.saving);
  q.receive([item("a", 2)]);
  assert.equal(q.saving, false);
  q.flush(() => assert.fail());
  assert.equal(newer({ ...item("a"), versionNonce: 2 }, item("a")), false);
  assert.deepEqual(
    [item("a"), item("Z")].sort(byIndex).map((e) => e.id),
    ["Z", "a"],
  );
});
test("encoded batches respect the wire limit and track individual acknowledgements", () => {
  const q = create(),
    messages: string[] = [];
  for (let i = 0; i < 6; i++) q.local(item(String(i), 1, '"'.repeat(100001)));
  q.flush((data) => messages.push(data));
  assert.equal(messages.length, 4);
  q.receive([], true);
  q.receive([], true);
  q.flush((data) => messages.push(data));
  assert.equal(messages.length, 6);
  for (const msg of messages) {
    assert.ok(msg.length <= PATCH_LIMIT);
    assert.equal(JSON.parse(msg).elements.length, 1);
  }
  for (let i = 0; i < 3; i++) q.receive([], true);
  assert.ok(q.saving);
  q.receive([], true);
  assert.ok(!q.saving);
});
test("oversized element stays available for local export", () => {
  const q = create();
  q.local(item("a", 1, "x".repeat(PATCH_LIMIT)));
  assert.throws(() => q.flush(() => assert.fail()), /sync limit/);
  assert.ok(q.saving);
  assert.equal(q.elements.length, 1);
});
test("reconnect retries newest unsaved change, honors conflicts and role loss", () => {
  const q = create();
  q.local(item("a"));
  q.local(item("b"));
  q.flush(() => {});
  q.local(item("a", 2));
  q.initialize([item("b", 3)], true);
  q.flush((data) =>
    assert.deepEqual(JSON.parse(data).elements, [item("a", 2)]),
  );
  assert.equal(q.elements[1].version, 3);
  q.initialize([item("b", 3)], false);
  assert.ok(!q.saving);
  assert.deepEqual(q.elements, [item("b", 3)]);
});
test("batch sizes count multibyte UTF-8 rather than UTF-16 units", () => {
  const q = create(),
    frames: string[] = [];
  for (const id of ["a", "b"]) q.local(item(id, 1, "界".repeat(70000)));
  q.flush((frame) => frames.push(frame));
  assert.equal(frames.length, 2);
  assert.ok(frames.every((frame) => Buffer.byteLength(frame) <= PATCH_LIMIT));
});

test("cached ordering follows moves, inserts, equal indices and reconnects", () => {
  const q = create();
  const ids = () => q.elements.map((e) => e.id);
  q.initialize([item("b"), item("a")], true);
  assert.deepEqual(ids(), ["a", "b"]);
  q.receive([{ ...item("a", 2), index: "a1" }]);
  assert.deepEqual(ids(), ["b", "a"]);
  q.local({ ...item("b", 2), index: "a2" });
  assert.deepEqual(ids(), ["a", "b"]);
  q.local(item("c"));
  assert.deepEqual(ids(), ["c", "a", "b"]);
  q.initialize([item("x")], false);
  assert.deepEqual(ids(), ["x"]);
});

test("editor copies cannot mutate nested scene data or pending writes", () => {
  const shape = {
    ...item("a"),
    points: [[1, 2]],
    groups: [] as string[],
    binding: { point: [3, 4] },
  };
  const q = new SceneSync<typeof shape>();
  q.local(shape);
  const [rendered] = q.elements;
  rendered.points[0][0] = 99;
  rendered.groups.push("changed");
  rendered.binding.point.pop();
  rendered.version++;
  assert.deepEqual(q.elements, [shape]);
  q.flush((raw) => assert.deepEqual(JSON.parse(raw).elements, [shape]));
  q.receive([{ ...shape, version: 3 }], true);
  assert.equal(q.elements[0].version, 3);
});

test("large gestures stay under the socket budget and deliver the latest positions", () => {
  let now = 0,
    bytes = 0;
  const q = new SceneSync<ReturnType<typeof item>>(patchBudget(() => now));
  const delivered = new Map<string, number>();
  function flush() {
    q.flush((data) => {
      bytes += Buffer.byteLength(data);
      for (const e of JSON.parse(data).elements) delivered.set(e.id, e.version);
    });
    while (q.awaitingAck) q.receive([], true);
  }
  for (let v = 1; v <= 32; v++) {
    for (let i = 0; i < 500; i++) q.local(item(String(i), v, "x".repeat(430)));
    flush();
    now += 32;
  }
  assert.ok(bytes > 0 && bytes < 10 * PATCH_LIMIT);
  assert.ok(q.saving);
  now += 1000;
  flush();
  assert.equal(q.saving, false);
  assert.equal(delivered.size, 500);
  assert.deepEqual([...new Set(delivered.values())], [32]);
});
