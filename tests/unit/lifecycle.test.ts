import { boardFailureCode } from "../../src/contracts.ts";
import test from "node:test";
import assert from "node:assert/strict";
import {
  completeDeletion,
  type DeletionSteps,
} from "../../worker/lifecycle.ts";
for (const failure of ["eraseRoom", "removeRecord"] as const) {
  test("deletion recovers after " + failure + " fails", async () => {
    let erased = false,
      removed = false,
      fail = true;
    const calls: string[] = [];
    const steps: DeletionSteps = {
      async eraseRoom() {
        calls.push("eraseRoom");
        if (fail && failure === "eraseRoom") throw Error();
        erased = true;
      },
      async removeRecord() {
        calls.push("removeRecord");
        assert.ok(erased);
        if (fail) throw Error();
        removed = true;
      },
    };
    assert.deepEqual(await completeDeletion(steps), {
      status: "pending",
      step: failure,
    });
    assert.equal(removed, false);
    assert.deepEqual(
      calls,
      failure === "eraseRoom" ? ["eraseRoom"] : ["eraseRoom", "removeRecord"],
    );
    fail = false;
    assert.deepEqual(await completeDeletion(steps), { status: "deleted" });
    assert.equal(removed, true);
    assert.deepEqual(await completeDeletion(steps), { status: "deleted" });
  });
}

test("the client accepts only known lifecycle codes", () => {
  assert.equal(boardFailureCode("claimUnconfirmed"), "claimUnconfirmed");
  for (const value of ["constructor", "unknown", undefined, {}, null])
    assert.equal(boardFailureCode(value), undefined);
});
