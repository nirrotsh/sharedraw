import type { BoardFailureCode } from "../src/contracts";
// The directory row is the retry record. Only remove it after room erasure.
export interface DeletionSteps {
  eraseRoom(): Promise<void>;
  removeRecord(): Promise<void>;
}
export type DeletionResult =
  { status: "deleted" } | { status: "pending"; step: keyof DeletionSteps };
export async function completeDeletion(
  steps: DeletionSteps,
): Promise<DeletionResult> {
  for (const step of ["eraseRoom", "removeRecord"] as const) {
    try {
      await steps[step]();
    } catch {
      return { status: "pending", step };
    }
  }
  return { status: "deleted" };
}

export type ClaimOutcome =
  | { status: "claimed" }
  | { status: "pending"; step: "transfer" | "directory" }
  | { status: "unavailable"; reason: "missing" | "expired" | "superseded" };

export const boardFailures = {
  quota: [409, "Delete a board to stay within the 100-board limit."],
  creationExpired: [503, "Board creation expired. Try again."],
  creationUnconfirmed: [
    503,
    "Could not confirm board creation. Refresh your boards before retrying.",
  ],
  unavailable: [404, "Board unavailable."],
  invalidClaim: [
    403,
    "Check your key or whether the boards have already expired or moved.",
  ],
  claimUnconfirmed: [
    503,
    "Could not confirm the transfer. Wait for the next recovery sweep (up to 15 minutes), then refresh your boards before retrying.",
  ],
  deletionUnconfirmed: [
    503,
    "Could not confirm deletion. Refresh your boards before retrying.",
  ],
} as const satisfies Record<BoardFailureCode, readonly [number, string]>;
