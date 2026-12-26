import { heartbeatRequest, type RoomEvent } from "./shared.ts";

type Transport = Pick<
  WebSocket,
  "readyState" | "send" | "close" | "onclose" | "onmessage"
>;
type Clock = Pick<
  Window,
  "setInterval" | "clearInterval" | "setTimeout" | "clearTimeout"
>;
interface SessionOptions<T> {
  open(): Transport;
  renew(peer: string): Promise<void>;
  sync: {
    readonly saving: boolean;
    readonly awaitingAck: boolean;
    flush(send: (data: string) => void): void;
  };
  receive(event: RoomEvent<T>): void;
  offline(): void;
  report(): void;
  reconnecting(): void;
  failed(): void;
  pause(reason: string): void;
}

export function roomSession<T>(
  options: SessionOptions<T>,
  clock: Clock = window,
) {
  const { sync } = options;
  let socket: Transport,
    peer: string | undefined,
    editable = false,
    disposed = false,
    attempts = 0;
  let retry = 0,
    deadline = 0,
    heartbeat = 0,
    pongDeadline = 0;
  function stopTimers() {
    clock.clearTimeout(deadline);
    clock.clearTimeout(heartbeat);
    clock.clearTimeout(pongDeadline);
  }
  function detach(code?: number) {
    stopTimers();
    peer = undefined;
    socket.onmessage = socket.onclose = null;
    if (socket.readyState < 2) socket.close(code);
  }
  function disconnect(code: number) {
    detach(code >= 3000 && code <= 4999 ? code : 4001);
    options.offline();
    if (code === 4008)
      return options.pause(
        "The last edit could not sync due to a board or drawing limit.",
      );
    if (code === 4003 || ++attempts > 4) {
      if (code !== 4003 && sync.saving)
        options.pause("Unable to confirm your changes.");
      else options.failed();
      return;
    }
    options.reconnecting();
    retry = clock.setTimeout(
      connect,
      code === 4001 ? 100 : code === 4013 ? 1500 : attempts * 500,
    );
  }
  function watchProgress() {
    clock.clearTimeout(deadline);
    deadline = clock.setTimeout(() => disconnect(4010), 12000);
  }
  function ping() {
    clock.clearTimeout(heartbeat);
    heartbeat = clock.setTimeout(() => {
      if (!peer) return;
      if (socket.readyState !== 1) return disconnect(4010);
      socket.send(heartbeatRequest);
      pongDeadline = clock.setTimeout(() => disconnect(4010), 10000);
    }, 25000);
  }
  function flush() {
    if (!peer || !editable || socket.readyState !== 1 || !sync.saving) return;
    try {
      const waiting = sync.awaitingAck;
      sync.flush((data) => socket.send(data));
      if (!waiting && sync.awaitingAck) watchProgress();
    } catch (e) {
      detach(4008);
      options.offline();
      options.pause((e as Error).message);
    }
  }
  // Handshake alone must not reset the retry budget for unsaved edits.
  function connect() {
    const current = (socket = options.open());
    watchProgress();
    current.onclose = (event) => disconnect(event.code);
    current.onmessage = (event) => {
      if (disposed || current !== socket) return;
      let msg: RoomEvent<T>;
      try {
        msg = JSON.parse(event.data);
      } catch {
        return disconnect(4010);
      }
      if (!msg || typeof msg !== "object") return disconnect(4010);
      if (msg.type === "init") {
        clock.clearTimeout(deadline);
        const reconciling = sync.saving;
        options.receive(msg);
        if (reconciling && !sync.saving) attempts = 0;
        peer = msg.peer.id;
        editable = msg.peer.role !== "viewer";
        ping();
        options.report();
        flush();
        return;
      }
      if (!peer) return;
      if (msg.type === "pong") {
        clock.clearTimeout(pongDeadline);
        if (!sync.saving) attempts = 0;
        ping();
        return;
      }
      options.receive(msg);
      if (msg.type === "ack") {
        attempts = 0;
        clock.clearTimeout(deadline);
        if (sync.awaitingAck) watchProgress();
      }
      if (msg.type === "ack" || msg.type === "patch") options.report();
    };
  }
  const renewal = clock.setInterval(() => {
    if (!peer) return;
    const current = socket;
    options.renew(peer).catch((error) => {
      if (current !== socket || !peer || disposed) return;
      disconnect([401, 403, 404].includes(error?.status) ? 4003 : 4001);
    });
  }, 240000);
  const interval = clock.setInterval(flush, 32);
  connect();
  return {
    get canEdit() {
      return !!peer && editable;
    },
    get active() {
      return !!peer;
    },
    flush,
    send(data: string) {
      if (peer && socket.readyState === 1) socket.send(data);
    },
    dispose() {
      disposed = true;
      clock.clearInterval(interval);
      clock.clearInterval(renewal);
      clock.clearTimeout(retry);
      detach();
    },
  };
}
