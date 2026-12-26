import { test } from "node:test";
import assert from "node:assert/strict";
import {
  boardInput,
  validCoordinate,
  validHostInput,
} from "../../worker/validation.ts";
test("board fields respect UI limits without coercing values", () => {
  assert.ok(
    boardInput.safeParse({
      title: "x".repeat(90),
      prompt: "x".repeat(2000),
      tasks: "x".repeat(1500),
    }).success,
  );
  for (const body of [
    { title: " " },
    { title: "x".repeat(91) },
    { title: "ok", temporary: 1 },
    { title: "ok", tasks: [] },
    { title: "ok", prompt: "x".repeat(2001) },
  ])
    assert.ok(!boardInput.safeParse(body).success);
});
test("host actions reject invalid roles, coerced hours and unknown fields", () => {
  for (const hours of ["2", 1, 24])
    assert.ok(
      validHostInput("invite", {
        role: "editor",
        guest: true,
        name: "Test",
        hours,
      }),
    );
  for (const hours of [true, [], 0, 25, 1.5, "2e0"])
    assert.ok(!validHostInput("invite", { role: "viewer", hours }));
  assert.ok(!validHostInput("access", { id: "x", role: "host" }));
  assert.ok(!validHostInput("timer", { closed: true }));
  assert.ok(!validHostInput("download", { id: {} }));
  assert.ok(!validHostInput("constructor", {}));
});
test("pointer coordinates match scene bounds", () => {
  for (const n of [-1e7, 0, 1e7]) assert.ok(validCoordinate(n));
  for (const n of [NaN, Infinity, -1e8, 1e7 + 1, "1", null])
    assert.ok(!validCoordinate(n));
});
