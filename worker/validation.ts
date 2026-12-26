import { z } from "zod";

export const boardInput = z.strictObject({
  title: z.string().trim().min(1).max(90),
  prompt: z.string().max(2000).optional(),
  tasks: z.string().max(1500).optional(),
  temporary: z.boolean().optional(),
});
const role = z.enum(["viewer", "editor"]);
const id = z.string().min(1).max(100);
const empty = z.strictObject({});
const invite = z.strictObject({
  role,
  guest: z.boolean().optional(),
  name: z.string().max(40).optional(),
  // Existing clients send the HTML number input as a decimal string.
  hours: z
    .union([
      z.number(),
      z
        .string()
        .regex(/^[0-9]{1,2}$/)
        .transform(Number),
    ])
    .pipe(z.int().min(1).max(24))
    .optional(),
});
const access = z.strictObject({
  id,
  role: z.enum(["viewer", "editor", "remove"]),
});
const download = z.strictObject({ id });
export const memberInput = z.strictObject({
  lookupOnly: z.boolean().optional(),
});
export const renewalInput = z.strictObject({ peer: id });
export function validHostInput(action: string, body: unknown) {
  switch (action) {
    case "invite":
      return invite.safeParse(body).success;
    case "access":
      return access.safeParse(body).success;
    case "download":
      return download.safeParse(body).success;
    case "timer":
    case "end":
    case "snapshot":
    case "people":
      return empty.safeParse(body).success;
    default:
      return false;
  }
}

// Match the scene coordinate bounds without running a schema on every pointer.
export function validCoordinate(n: unknown): n is number {
  return typeof n === "number" && Math.abs(n) <= 1e7;
}
