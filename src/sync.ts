import type { OrderedExcalidrawElement } from "@excalidraw/excalidraw/element/types";

export const PATCH_LIMIT = 400_000;
const encoder = new TextEncoder();
export function patchBytes(data: string) {
  return encoder.encode(data).byteLength;
}
// Allow a full scene immediately, leaving headroom for pointers and network jitter.
export function patchBudget(now = () => performance.now()) {
  const capacity = 4 * PATCH_LIMIT;
  let available = capacity,
    last = now();
  return (bytes: number) => {
    const time = now();
    available = Math.min(
      capacity,
      available + (Math.max(0, time - last) * capacity) / 1000,
    );
    last = time;
    if (bytes > available) return false;
    available -= bytes;
    return true;
  };
}
type Version = { version: number; versionNonce: number };
type Order = { index: string; id: string };
export function newer(e: Version, old?: Version) {
  return (
    !old ||
    e.version > old.version ||
    (e.version === old.version && e.versionNonce < old.versionNonce)
  );
}
export function byIndex(a: Order, b: Order) {
  if (a.index !== b.index) return a.index < b.index ? -1 : 1;
  return a.id === b.id ? 0 : a.id < b.id ? -1 : 1;
}

// Excalidraw mutates the objects it receives. Copy the mostly scalar
// element once and deep-copy mutable fields such as points and bindings.
function editorCopy<T extends Order>(element: T): T {
  const copy = { ...element };
  const fields: Record<string, unknown> = copy;
  for (const key in fields) {
    const field = fields[key];
    if (field !== null && typeof field === "object") {
      fields[key] =
        Array.isArray(field) && !field.length
          ? field.slice()
          : structuredClone(field);
    }
  }
  return copy;
}

// Acknowledgements arrive in order over one WebSocket. Keep the exact edits
// from each outstanding batch so reconnect can retry only unconfirmed work.
export class SceneSync<T extends Version & Order = OrderedExcalidrawElement> {
  private readonly allow?: (bytes: number) => boolean;
  constructor(allow?: (bytes: number) => boolean) {
    this.allow = allow;
  }
  private scene = new Map<string, T>();
  private orderedIds?: string[];
  private queued = new Map<string, T>();
  private sent: T[][] = [];
  get awaitingAck() {
    return this.sent.length > 0;
  }
  get saving() {
    return this.queued.size > 0 || this.sent.length > 0;
  }
  get elements() {
    this.orderedIds ??= [...this.scene.values()].sort(byIndex).map((e) => e.id);
    return this.orderedIds.map((id) => editorCopy(this.scene.get(id)!));
  }
  private replace(element: T) {
    if (this.scene.get(element.id)?.index !== element.index)
      this.orderedIds = undefined;
    this.scene.set(element.id, element);
  }
  local(e: T) {
    if (!newer(e, this.scene.get(e.id))) return;
    // Excalidraw can mutate elements in place during gestures.
    const copy = structuredClone(e);
    this.replace(copy);
    this.queued.set(e.id, copy);
  }
  receive(elements: readonly T[], ack = false) {
    if (ack) this.sent.shift();
    let changed = false;
    for (const e of elements) {
      if (!newer(e, this.scene.get(e.id))) continue;
      this.replace(e);
      this.queued.delete(e.id);
      changed = true;
    }
    return changed;
  }
  initialize(elements: readonly T[], editable: boolean) {
    const retry = editable
      ? [...this.sent.flat(), ...this.queued.values()]
      : [];
    this.orderedIds = undefined;
    this.scene = new Map(elements.map((e) => [e.id, e]));
    this.sent = [];
    this.queued.clear();
    for (const e of retry) this.local(e);
  }
  // Include the envelope and commas. A single element cannot be split safely.
  flush(send: (data: string) => void) {
    while (this.queued.size && this.sent.length < 4) {
      const batch: T[] = [],
        parts: string[] = [];
      const prefix = '{"type":"patch","elements":[';
      let size = prefix.length + 2;
      for (const e of this.queued.values()) {
        const item = JSON.stringify(e);
        const nextSize = size + patchBytes(item) + (batch.length ? 1 : 0);
        if (nextSize > PATCH_LIMIT) break;
        size = nextSize;
        batch.push(e);
        parts.push(item);
      }
      if (!batch.length)
        throw Error("One drawing element exceeds the sync limit.");
      // Keep unsent elements queued so later gestures replace stale positions.
      if (this.allow && !this.allow(size)) return;
      send(prefix + parts.join(",") + "]}");
      for (const e of batch) this.queued.delete(e.id);
      this.sent.push(batch);
    }
  }
}
