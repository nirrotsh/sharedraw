import { z } from "zod";

const coordinate = z.number().min(-1e7).max(1e7);
const point = z.tuple([coordinate, coordinate]);
const id = z
  .string()
  .regex(/^[\w-]{1,100}$/)
  .refine((s) => !Object.hasOwn(Object.prototype, s));
const color = z
  .string()
  .regex(/^(transparent|#[0-9a-f]{3,8}|[a-z]{1,25}|rgba?\([\d., %]{1,50}\))$/i);
const index = z
  .string()
  .regex(/^[A-Za-z][A-Za-z0-9]{1,127}$/)
  .refine((key) => {
    // Excalidraw fractional keys encode the integer part's length in the first letter.
    const head = key.charCodeAt(0);
    const length = head >= 97 ? head - 97 + 2 : 90 - head + 2;
    return (
      key.length >= length &&
      key !== "A" + "0".repeat(26) &&
      (key.length === length || !key.endsWith("0"))
    );
  });
// Parse into allowlisted fields. Custom metadata and unknown fields never enter room storage.
const base = z.object({
  id,
  index,
  version: z.int().positive(),
  versionNonce: z.int(),
  isDeleted: z.boolean(),
  x: coordinate,
  y: coordinate,
  width: coordinate,
  height: coordinate,
  angle: coordinate,
  strokeColor: color,
  backgroundColor: color,
  fillStyle: z.enum(["hachure", "cross-hatch", "solid", "zigzag"]),
  strokeWidth: z.number().min(0).max(100),
  strokeStyle: z.enum(["solid", "dashed", "dotted"]),
  roundness: z
    .object({ type: z.int().min(1).max(3), value: coordinate.optional() })
    .nullable(),
  roughness: z.number().min(0).max(10),
  opacity: z.number().min(0).max(100),
  seed: z.int(),
  updated: z.number(),
  locked: z.boolean(),
  link: z.null(),
  frameId: id.nullable(),
  groupIds: z.array(id).max(64),
  boundElements: z
    .array(z.object({ id, type: z.enum(["text", "arrow"]) }))
    .max(2000)
    .nullable(),
});
const binding = z
  .object({
    elementId: id,
    focus: coordinate,
    gap: coordinate,
    fixedPoint: point.optional(),
  })
  .nullable();
const head = z
  .enum([
    "arrow",
    "bar",
    "dot",
    "circle",
    "circle_outline",
    "triangle",
    "triangle_outline",
    "diamond",
    "diamond_outline",
    "crowfoot_one",
    "crowfoot_many",
    "crowfoot_one_or_many",
  ])
  .nullable();
const points = z.array(point).min(1).max(20000);
const shape = z.discriminatedUnion("type", [
  base.extend({ type: z.enum(["rectangle", "ellipse", "diamond"]) }),
  base.extend({
    type: z.literal("frame"),
    name: z.string().max(2000).nullable(),
  }),
  base.extend({
    type: z.literal("text"),
    text: z.string().max(100000),
    originalText: z.string().max(100000),
    fontSize: z.number().positive().max(5000),
    fontFamily: z.int().min(1).max(20),
    textAlign: z.enum(["left", "right", "center"]),
    verticalAlign: z.enum(["top", "middle", "bottom"]),
    containerId: id.nullable(),
    autoResize: z.boolean(),
    lineHeight: z.number().positive().max(10),
  }),
  base.extend({
    type: z.literal("freedraw"),
    points,
    pressures: z.array(z.number().min(0).max(1)).max(20000),
    simulatePressure: z.boolean(),
    lastCommittedPoint: point.nullable(),
  }),
  base.extend({
    type: z.enum(["line", "arrow"]),
    points,
    lastCommittedPoint: point.nullable(),
    startBinding: binding,
    endBinding: binding,
    startArrowhead: head,
    endArrowhead: head,
    elbowed: z.boolean().optional(),
    fixedSegments: z
      .array(
        z.object({ start: point, end: point, index: z.int().nonnegative() }),
      )
      .max(2000)
      .nullish(),
    startIsSpecial: z.boolean().nullish(),
    endIsSpecial: z.boolean().nullish(),
  }),
]);
export type Shape = z.infer<typeof shape>;
export const MAX_SHAPES = 2000;
export function parsePatch(input: unknown): Shape[] | null {
  if (!Array.isArray(input) || !input.length || input.length > MAX_SHAPES)
    return null;
  const seen = new Set<string>(),
    result: Shape[] = [];
  for (const raw of input) {
    const parsed = shape.safeParse(raw);
    if (!parsed.success || seen.has(parsed.data.id)) return null;
    seen.add(parsed.data.id);
    result.push(parsed.data);
  }
  return result;
}
