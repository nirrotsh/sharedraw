import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { roomSession } from "../../src/roomSession.ts";

function setup(t: TestContext, renew = async (_peer: string) => {}) {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const sent: string[] = [],
    states: string[] = [];
  const open = () => ({
    readyState: 1,
    onclose: null as WebSocket["onclose"],
    onmessage: null as WebSocket["onmessage"],
    send(data: unknown) {
      sent.push(String(data));
    },
    close() {
      this.readyState = 3;
    },
  });
  const sockets: ReturnType<typeof open>[] = [];
  const sync = {
    saving: false,
    awaitingAck: false,
    flush(send: (data: string) => void) {
      if (!this.awaitingAck) {
        this.awaitingAck = true;
        send("edit");
      }
    },
  };
  const session = roomSession(
    {
      open() {
        const socket = open();
        sockets.push(socket);
        return socket;
      },
      renew,
      sync,
      receive(msg) {
        if (msg.type === "ack") sync.saving = sync.awaitingAck = false;
      },
      report() {},
      pause() {
        states.push("paused");
      },
      failed() {
        states.push("failed");
      },
      offline() {},
      reconnecting() {
        states.push("retry");
      },
    },
    globalThis as unknown as Window,
  );
  const latest = () => sockets.at(-1)!;
  function message(value: object) {
    latest().onmessage?.call(
      latest() as unknown as WebSocket,
      new MessageEvent("message", { data: JSON.stringify(value) }),
    );
  }
  const init = (role = "editor") =>
    message({ type: "init", peer: { role, id: "me" } });
  const close = (code: number) =>
    latest().onclose?.call(
      latest() as unknown as WebSocket,
      { code } as CloseEvent,
    );
  const tick = (ms: number) => t.mock.timers.tick(ms);
  return { tick, session, sent, sockets, states, init, message, close, sync };
}
test("handshake timeout retries and disposal cancels pending reconnect", (t) => {
  const q = setup(t);
  q.tick(12000);
  q.tick(499);
  assert.equal(q.sockets.length, 1);
  q.tick(1);
  assert.equal(q.sockets.length, 2);
  q.close(4001);
  q.session.dispose();
  q.tick(300000);
  assert.equal(q.sockets.length, 2);
});
test("silent viewer times out after a missed pong without sending edits", (t) => {
  const q = setup(t);
  q.init("viewer");
  q.sync.saving = true;
  q.tick(25000);
  assert.deepEqual(q.sent, ['{"type":"ping"}']);
  q.tick(10000);
  assert.equal(q.session.active, false);
  assert.deepEqual(q.states, ["retry"]);
});
test("acknowledgement clears the write deadline and a later stalled edit retries", (t) => {
  const q = setup(t);
  q.init();
  q.sync.saving = true;
  q.session.flush();
  q.message({ type: "ack" });
  q.tick(12000);
  assert.equal(q.session.active, true);
  q.sync.saving = true;
  q.session.flush();
  q.tick(12000);
  assert.deepEqual(q.states, ["retry"]);
});
test("fresh handshakes alone cannot exhaustively retry an unsaved edit", (t) => {
  const q = setup(t);
  q.sync.saving = true;
  for (let i = 0; i < 5; i++) {
    q.init();
    q.close(4001);
    q.tick(100);
  }
  assert.equal(q.sockets.length, 5);
  assert.equal(q.states.at(-1), "paused");
});
test("a denied renewal terminates only the session that requested it", async (t) => {
  let reject!: (error: unknown) => void;
  const q = setup(
    t,
    () =>
      new Promise<void>((_, fail) => {
        reject = fail;
      }),
  );
  function renew() {
    for (let i = 0; i < 9; i++) {
      q.tick(25000);
      q.message({ type: "pong" });
    }
    q.tick(15000);
  }
  q.init();
  renew();
  q.close(4001);
  q.tick(100);
  q.init();
  reject({ status: 403 });
  await Promise.resolve();
  assert.equal(q.session.active, true);
  renew();
  reject({ status: 403 });
  await Promise.resolve();
  assert.equal(q.states.at(-1), "failed");
});
