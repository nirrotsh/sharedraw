import { z } from "zod";

import { boardIdPattern } from "../src/shared.ts";

const boardOptions = z.strictObject({
  title: z
    .string()
    .trim()
    .min(1)
    .max(90)
    .regex(/^[^\p{Cc}]+$/u),
  temporary: z.boolean().optional(),
});
export const boardInput = z.union([
  boardOptions.extend({
    sourceId: z.string().regex(boardIdPattern),
    includeDrawing: z.boolean().optional(),
  }),
  boardOptions.extend({
    prompt: z.string().max(2000).optional(),
    drawing: z.literal("eurovision").optional(),
    tasks: z.string().max(1500).optional(),
  }),
]);
export type BoardInput = z.infer<typeof boardInput>;
const role = z.enum(["viewer", "editor"]);
const id = z.string().regex(/^[\w-]{1,100}$/);
const empty = z.strictObject({});
const invite = z.union([
  z.strictObject({ role, guest: z.literal(false).optional() }),
  z.strictObject({
    role,
    guest: z.literal(true),
    name: z.string().trim().normalize().min(1).max(40),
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
  }),
]);
const access = z.strictObject({
  id,
  role: z.enum(["viewer", "editor", "remove"]),
});
const download = z.strictObject({ id });
export const memberInput = z.strictObject({
  lookupOnly: z.boolean().optional(),
});
export const renewalInput = z.strictObject({ peer: id });
export function parseHostInput(action: string, body: unknown) {
  switch (action) {
    case "invite":
      return invite.safeParse(body).data;
    case "access":
      return access.safeParse(body).data;
    case "download":
      return download.safeParse(body).data;
    case "timer":
    case "end":
    case "snapshot":
    case "people":
      return empty.safeParse(body).data;
    default:
      return undefined;
  }
}

// Match the scene coordinate bounds without running a schema on every pointer.
export function validCoordinate(n: unknown): n is number {
  return typeof n === "number" && Math.abs(n) <= 1e7;
}
