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
test("permanent and redeemed grants reserve numbered names until expiry", () => {
  const permanent: Grant = { id: "1", user: "one", name: "Alex", role: "host" };
  const guest: Grant = {
    id: "2",
    user: "two",
    name: "Alex (2)",
    role: "viewer",
    expires: 100,
    guestHours: 1,
  };
  assert.ok(active(permanent, 101));
  assert.ok(active(guest, 99));
  assert.equal(availableName([permanent, guest], "Alex", 99), "Alex (3)");
  assert.equal(availableName([permanent, guest], "Alex", 100), "Alex (2)");
});
test("numbered names never split an emoji at the truncation boundary", () => {
  const prefix = "a".repeat(34);
  const name = prefix + "😀xyz";
  const grant: Grant = { id: "1", user: "one", role: "editor", name };
  assert.equal(availableName([grant], name, 0), prefix + " (2)");
});
