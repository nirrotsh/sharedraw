import { test } from "node:test";
import assert from "node:assert/strict";
import { active, availableName, type Grant } from "../../worker/grants.ts";
test("guest names remain reserved until the grant expires", () => {
  const grant: Grant = {
    name: "Alex",
    id: "1",
    role: "editor",
    guestHours: 1,
    expires: 100,
  };
  assert.equal(availableName([grant], "alex", 99), "alex (2)");
  assert.equal(active(grant, 100), false);
  assert.equal(availableName([grant], "alex", 100), "alex");
});
test("pending account invitations do not reserve a name until claimed", () => {
  const grant: Grant = { name: "Alex", id: "1", role: "viewer" };
  assert.equal(availableName([grant], "Alex", 0), "Alex");
  assert.equal(
    availableName([{ ...grant, user: "user" }], "Alex", 0),
    "Alex (2)",
  );
});
