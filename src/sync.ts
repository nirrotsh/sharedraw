import type { OrderedExcalidrawElement } from "@excalidraw/excalidraw/element/types";

export const PATCH_LIMIT = 400_000;
const encoder = new TextEncoder();
export function patchBytes(data: string) {
  return encoder.encode(data).byteLength;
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

// Acknowledgements arrive in order over one WebSocket. Keep the exact edits
// from each outstanding batch so reconnect can retry only unconfirmed work.
export class SceneSync<T extends Version & Order = OrderedExcalidrawElement> {
  private scene = new Map<string, T>();
  private queued = new Map<string, T>();
  private sent: T[][] = [];
  get awaitingAck() {
    return this.sent.length > 0;
  }
  get saving() {
    return this.queued.size > 0 || this.sent.length > 0;
  }
  get elements() {
    return structuredClone([...this.scene.values()].sort(byIndex));
  }
  local(e: T) {
    if (!newer(e, this.scene.get(e.id))) return;
    // Excalidraw can mutate elements in place during gestures.
    const copy = structuredClone(e);
    this.scene.set(e.id, copy);
    this.queued.set(e.id, copy);
  }
  receive(elements: readonly T[], ack = false) {
    if (ack) this.sent.shift();
    let changed = false;
    for (const e of elements) {
      if (!newer(e, this.scene.get(e.id))) continue;
      this.scene.set(e.id, e);
      this.queued.delete(e.id);
      changed = true;
    }
    return changed;
  }
  initialize(elements: readonly T[], editable: boolean) {
    const retry = editable
      ? [...this.sent.flat(), ...this.queued.values()]
      : [];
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
        size += patchBytes(item) + (batch.length ? 1 : 0);
        if (size > PATCH_LIMIT) break;
        batch.push(e);
        parts.push(item);
      }
      if (!batch.length)
        throw Error("One drawing element exceeds the sync limit.");
      send(prefix + parts.join(",") + "]}");
      for (const e of batch) this.queued.delete(e.id);
      this.sent.push(batch);
    }
  }
}
