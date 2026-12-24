import { test } from "node:test";
import assert from "node:assert/strict";
import { inviteCode, normalizeCode, displayName } from "../../worker/access.ts";
import {
  closeLease,
  handleAlarm,
  hasConnectionSlot,
  sweepDirectory,
} from "../../worker/expiry.ts";

test("chat codes accept pasted separators and display names are bounded", () => {
  const code = inviteCode();
  assert.match(code, /^[A-HJ-NP-Z2-9]{12}$/);
  assert.equal(
    normalizeCode(
      " " + code.slice(0, 4).toLowerCase() + "-" + code.slice(4) + " ",
    ),
    code,
  );
  assert.equal(displayName("   Alex   "), "Alex");
  assert.equal(displayName("A".repeat(41)), "");
  assert.equal(displayName("A\nB"), "");
});
test("closing a disconnected guest does not interrupt broadcasts", () => {
  const socket = {
    close() {
      throw Error("already gone");
    },
  } as unknown as WebSocket;
  assert.doesNotThrow(() => closeLease(socket, true));
});
test("lease alarm closes stale sockets and never schedules later than board expiry", async () => {
  const calls: number[] = [];
  const storage = {
    getAlarm: async () => null,
    setAlarm: async (n: number) => {
      calls.push(n);
    },
    deleteAll: async () => assert.fail(),
  } as unknown as DurableObjectStorage;
  const socket = (until: number) =>
    ({
      deserializeAttachment: () => ({ until }),
      close: (code: number) => calls.push(code),
    }) as unknown as WebSocket;
  await handleAlarm(storage, [socket(20), socket(60), socket(70)], 100, 20);
  await handleAlarm(storage, [socket(120)], 100, 60);
  assert.deepEqual(calls, [4001, 60, 100]);
});
test("expiry erases the room even if closing a socket and deleting the directory entry fail", async () => {
  let purged = false;
  const storage = {
    deleteAll: async () => {
      purged = true;
    },
  } as unknown as DurableObjectStorage;
  const socket = {
    deserializeAttachment: () => ({ until: 200 }),
    close() {
      throw Error("already closed");
    },
  } as unknown as WebSocket;
  const db = {
    prepare() {
      throw Error("D1 unavailable");
    },
  } as unknown as D1Database;
  await assert.rejects(sweepDirectory(db, 100));
  await handleAlarm(storage, [socket], 100, 100);
  assert.ok(purged);
});

test("expiry cleanup retries failed storage deletion without reading attachments", async () => {
  let attempts = 0,
    reads = 0;
  const socket = {
    deserializeAttachment() {
      reads++;
      throw Error("invalid lease");
    },
    close() {},
  } as unknown as WebSocket;
  const storage = {
    deleteAll: async () => {
      if (++attempts === 1) throw Error("transient");
    },
  } as unknown as DurableObjectStorage;
  await assert.rejects(handleAlarm(storage, [socket], 10, 11), /transient/);
  await handleAlarm(storage, [socket], 10, 12);
  assert.equal(attempts, 2);
  assert.equal(reads, 0);
});

test("lease cleanup preserves an earlier directory flush", async () => {
  const storage = {
    getAlarm: async () => 30,
    setAlarm: async () => assert.fail("postponed flush"),
  } as unknown as DurableObjectStorage;
  await handleAlarm(storage, [], 100, 20);
});

test("connection caps count only live leases and allow expired peers to reconnect", () => {
  const closed: number[] = [];
  const socket = (user: string, until = 30) =>
    ({
      readyState: 1,
      deserializeAttachment: () => ({ user, until }),
      close: (code: number) => closed.push(code),
    }) as unknown as WebSocket;
  const own = Array.from({ length: 4 }, () => socket("me"));
  assert.equal(hasConnectionSlot([...own, socket("me")], "me", 20), false);
  const room = [
    ...own,
    ...Array.from({ length: 59 }, (_, i) => socket(String(i))),
  ];
  assert.equal(hasConnectionSlot([...room, socket("other")], "me", 20), false);
  assert.equal(hasConnectionSlot([...room, socket("me", 20)], "me", 20), true);
  assert.deepEqual(closed, [4001]);
});
