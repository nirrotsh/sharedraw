import { test } from "node:test";
import assert from "node:assert/strict";
import { authorizeEmail } from "../../worker/access.ts";
import { handleAlarm, sweepDirectory } from "../../worker/expiry.ts";

test("hosted OTP checks budget before any room lookup and delegates clean links and invitations", async () => {
  let allowed = false,
    lookups = 0;
  const email = "guest@example.com",
    boardId = crypto.randomUUID();
  const env = {
    DB: {
      prepare: () => ({
        bind: (id: string) => ({
          first: async () => (id === boardId ? { ok: 1 } : null),
        }),
      }),
    },
    HOST_EMAILS: "host@example.com",
    AUTH_LIMIT: { limit: async () => ({ success: allowed }) },
    ROOMS: {
      getByName: () => {
        lookups++;
        return {
          maySignIn: async (user: string, secret: string) =>
            user === email && (!secret || secret === "valid"),
        };
      },
    },
  } as unknown as Parameters<typeof authorizeEmail>[0];
  const auth = (body: object) =>
    authorizeEmail(env, false, "client", { email, ...body });
  assert.equal(((await auth({ boardId })) as Response).status, 429);
  assert.equal(lookups, 0);
  allowed = true;
  assert.equal(await auth({ email: "HOST@example.com" }), "host@example.com");
  assert.equal(((await auth({ boardId: "invalid" })) as Response).status, 403);
  assert.equal(
    ((await auth({ boardId: crypto.randomUUID() })) as Response).status,
    403,
  );
  assert.equal(lookups, 0);
  assert.equal(await auth({ boardId }), email);
  assert.equal(await auth({ boardId, invite: "valid" }), email);
  assert.equal(
    ((await auth({ boardId, invite: "wrong" })) as Response).status,
    403,
  );
});
test("lease alarm closes stale sockets and never schedules later than board expiry", async () => {
  const calls: number[] = [];
  const storage = {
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
