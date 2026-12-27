import test from "node:test";
import assert from "node:assert/strict";
import * as Effect from "effect/Effect";
import {
  completeDeletion,
  type DeletionSteps,
} from "../../worker/lifecycle.ts";
import { effectDeletion, deletion } from "./deletion.ts";

for (const run of [completeDeletion, effectDeletion]) {
  for (const failure of ["eraseRoom", "removeRecord"] as const) {
    test(
      run.name + " defers " + failure + " failure until replay",
      async () => {
        const calls: string[] = [];
        let fail = true;
        const steps: DeletionSteps = {
          async eraseRoom() {
            calls.push("eraseRoom");
            if (fail && failure === "eraseRoom") throw Error("offline");
          },
          async removeRecord() {
            calls.push("removeRecord");
            if (fail) throw Error("unavailable");
          },
        };
        assert.deepEqual(await run(steps), {
          status: "pending",
          step: failure,
        });
        assert.deepEqual(
          calls,
          failure === "eraseRoom"
            ? ["eraseRoom"]
            : ["eraseRoom", "removeRecord"],
        );
        fail = false;
        calls.length = 0;
        assert.deepEqual(await run(steps), { status: "deleted" });
        assert.deepEqual(calls, ["eraseRoom", "removeRecord"]);
      },
    );
  }
}
test("a simulated timeout never advances to the directory step", async () => {
  let release!: () => void;
  const erase = new Promise<void>((resolve) => {
    release = resolve;
  });
  let removed = false;
  const stalled = deletion({
    eraseRoom: () => erase,
    async removeRecord() {
      removed = true;
    },
  });
  const result = await Effect.runPromise(
    Effect.match(Effect.timeout(stalled, "20 millis"), {
      onSuccess: () => "unexpected",
      onFailure: (e) => ("step" in e ? e.step : e._tag),
    }),
  );
  assert.equal(result, "TimeoutError");
  release();
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(removed, false);
});
test("an optional single retry replays an idempotent workflow", async () => {
  let erases = 0,
    attempts = 0;
  const program = deletion({
    async eraseRoom() {
      erases++;
    },
    async removeRecord() {
      if (++attempts === 1) throw Error("retry");
    },
  });
  assert.deepEqual(
    await Effect.runPromise(Effect.retry(program, { times: 1 })),
    { status: "deleted" },
  );
  assert.equal(erases, 2);
});

for (const run of [completeDeletion, effectDeletion]) {
  test(run.name + " handles synchronous room errors", async () => {
    assert.deepEqual(
      await run({
        eraseRoom() {
          throw Error("offline");
        },
        async removeRecord() {
          assert.fail();
        },
      }),
      { status: "pending", step: "eraseRoom" },
    );
  });
}
for (const step of ["eraseRoom", "removeRecord"] as const) {
  test("one retry exhausts at " + step, async () => {
    let attempts = 0;
    const program = deletion({
      async eraseRoom() {
        attempts++;
        if (step === "eraseRoom") throw Error("offline");
      },
      async removeRecord() {
        throw Error("unavailable");
      },
    });
    const result = await Effect.runPromise(
      Effect.match(Effect.retry(program, { times: 1 }), {
        onSuccess: () => assert.fail(),
        onFailure: (e) => e,
      }),
    );
    assert.equal(attempts, 2);
    assert.deepEqual(result, { status: "pending", step });
  });
}
