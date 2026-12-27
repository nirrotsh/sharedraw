import * as Effect from "effect/Effect";
import type { DeletionResult, DeletionSteps } from "../../worker/lifecycle.ts";

type Pending = Extract<DeletionResult, { status: "pending" }>;
function attempt(steps: DeletionSteps, step: keyof DeletionSteps) {
  return Effect.tryPromise({
    try: () => steps[step](),
    catch: (): Pending => ({ status: "pending", step }),
  });
}

// The scheduled sweep owns retries. Do not retry a timeout while storage may still be running.
export function deletion(steps: DeletionSteps) {
  return Effect.gen(function* () {
    yield* attempt(steps, "eraseRoom");
    yield* attempt(steps, "removeRecord");
    return { status: "deleted" } as const;
  });
}
export function effectDeletion(steps: DeletionSteps): Promise<DeletionResult> {
  return Effect.runPromise(
    Effect.match(deletion(steps), {
      onSuccess: (result) => result,
      onFailure: (pending) => pending,
    }),
  );
}
