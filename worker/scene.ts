import { newer, byIndex } from "../src/sync.ts";
import { MAX_SHAPES, type Shape } from "./shapes.ts";

export const MAX_BYTES = 1_500_000;
const encoder = new TextEncoder();
function record(element: Shape) {
  const json = JSON.stringify(element);
  return { element, json, bytes: encoder.encode(json).length };
}

// A room is the only writer. Hydrate once after wake, then account for each
// replacement using its previous serialized size. Only snapshots and joins sort.
export class Scene {
  private rows = new Map<string, ReturnType<typeof record>>();
  private bytes = 2; // [] including brackets
  constructor(elements: Shape[]) {
    for (const e of elements) {
      const row = record(e);
      this.bytes += row.bytes + (this.rows.size ? 1 : 0);
      this.rows.set(e.id, row);
    }
  }
  ordered() {
    return [...this.rows.values()].map((row) => row.element).sort(byIndex);
  }
  apply(
    uniqueEdits: Shape[],
    persist: (writes: { element: Shape; json: string }[]) => void,
  ) {
    let bytes = this.bytes,
      count = this.rows.size;
    const writes: ReturnType<typeof record>[] = [],
      conflicts: Shape[] = [];
    for (const e of uniqueEdits) {
      const old = this.rows.get(e.id);
      if (old && !newer(e, old.element)) {
        conflicts.push(old.element);
        continue;
      }
      const row = record(e);
      if (!old && count++ > 0) bytes++;
      bytes += row.bytes - (old?.bytes ?? 0);
      writes.push(row);
    }
    if (count > MAX_SHAPES || bytes > MAX_BYTES) return null;
    if (writes.length) persist(writes);
    // Keep the cached scene unchanged on a rejected edit or failed transaction.
    for (const row of writes) this.rows.set(row.element.id, row);
    this.bytes = bytes;
    return { changed: writes.map((row) => row.element), conflicts };
  }
}
