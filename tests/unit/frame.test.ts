import { test } from "node:test";
import assert from "node:assert/strict";
import { roomFrame } from "../../src/roomFrame.ts";
test("render one combined update per burst and skip scene work for pointers", () => {
  const pending = new Map<number, FrameRequestCallback>();
  const draws: boolean[][] = [];
  let next = 0;
  const frame = roomFrame((...changes) => draws.push(changes), {
    requestAnimationFrame(callback) {
      pending.set(next, callback);
      return next++;
    },
    cancelAnimationFrame(id) {
      pending.delete(id);
    },
  });
  for (let i = 0; i < 100; i++) {
    frame.schedule("cursors");
    frame.schedule("scene");
  }
  assert.equal(pending.size, 1);
  pending.get(0)!(0);
  frame.schedule("cursors");
  frame.flush();
  frame.schedule("scene");
  frame.cancel();
  frame.flush();
  assert.equal(pending.size, 0);
  assert.deepEqual(draws, [
    [true, true],
    [false, true],
  ]);
});

test("one scene change renders on the next frame without any further updates", () => {
  const pending: FrameRequestCallback[] = [];
  const draws: boolean[][] = [];
  const frame = roomFrame((...changes) => draws.push(changes), {
    requestAnimationFrame(callback) {
      pending.push(callback);
      return 1;
    },
    cancelAnimationFrame() {},
  });
  frame.schedule("scene");
  assert.equal(pending.length, 1);
  assert.deepEqual(draws, []);
  pending.shift()!(16);
  assert.deepEqual(draws, [[true, false]]);
  assert.equal(pending.length, 0);
});
