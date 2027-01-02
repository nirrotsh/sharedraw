import { test } from "node:test";
import assert from "node:assert/strict";
import {
  boardInput,
  memberInput,
  renewalInput,
  validCoordinate,
  parseHostInput,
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
    { title: "ok", sourceId: "invalid" },
    { title: "ok", sourceId: crypto.randomUUID(), prompt: "override" },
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
      parseHostInput("invite", {
        role: "editor",
        guest: true,
        name: "Test",
        hours,
      }),
    );
  for (const hours of [null, true, [], 0, 25, 1.5, "2e0"])
    assert.ok(
      !parseHostInput("invite", {
        role: "viewer",
        guest: true,
        name: "Test",
        hours,
      }),
    );
  assert.ok(!parseHostInput("access", { id: "x", role: "host" }));
  assert.ok(!parseHostInput("timer", { closed: true }));
  assert.ok(!parseHostInput("download", { id: {} }));
  assert.ok(!parseHostInput("constructor", {}));
});
test("pointer coordinates match scene bounds", () => {
  for (const n of [-1e7, 0, 1e7]) assert.ok(validCoordinate(n));
  for (const n of [NaN, Infinity, -1e8, 1e7 + 1, "1", null])
    assert.ok(!validCoordinate(n));
});

test("room schemas preserve valid requests and normalize guest fields", () => {
  assert.ok(memberInput.safeParse({ lookupOnly: true }).success);
  assert.ok(renewalInput.safeParse({ peer: "a-1" }).success);
  assert.ok(!renewalInput.safeParse({ peer: " " }).success);
  for (const op of ["timer", "end", "snapshot", "people"]) {
    assert.ok(parseHostInput(op, {}));
    assert.ok(!parseHostInput(op, { extra: 1 }));
  }
  assert.ok(parseHostInput("access", { id: "grant", role: "remove" }));
  assert.ok(parseHostInput("download", { id: "shot" }));
  assert.ok(parseHostInput("invite", { role: "viewer" }));
  assert.ok(
    !parseHostInput("invite", { role: "viewer", guest: false, hours: 2 }),
  );
  assert.deepEqual(
    parseHostInput("invite", {
      role: "editor",
      guest: true,
      name: "  A\u030A  ",
      hours: "2",
    }),
    { role: "editor", guest: true, name: "Å", hours: 2 },
  );
});
