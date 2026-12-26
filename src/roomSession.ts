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
  let socket: Transport | undefined,
    peer: string | undefined,
    editable = false,
    disposed = false,
    attempts = 0;
  let retry: number | undefined,
    deadline: number | undefined,
    heartbeat: number | undefined,
    pongDeadline: number | undefined;
  function stopTimers() {
    clock.clearTimeout(deadline);
    clock.clearTimeout(heartbeat);
    clock.clearTimeout(pongDeadline);
  }
  function detach(code?: number) {
    stopTimers();
    clock.clearTimeout(retry);
    pongDeadline = undefined;
    peer = undefined;
    if (!socket) return;
    socket.onmessage = socket.onclose = null;
    if (socket.readyState < 2) socket.close(code);
    socket = undefined;
  }
  function stop(code?: number) {
    disposed = true;
    clock.clearInterval(interval);
    clock.clearInterval(renewal);
    detach(code);
  }
  function disconnect(code: number) {
    if (disposed) return;
    detach(code >= 3000 && code <= 4999 ? code : 4001);
    options.offline();
    if (disposed) return;
    if (code === 4008) {
      stop();
      return options.pause(
        "The last edit could not sync due to a board or drawing limit.",
      );
    }
    if (code === 4003 || ++attempts > 4) {
      stop();
      if (code !== 4003 && sync.saving)
        options.pause("Unable to confirm your changes.");
      else options.failed();
      return;
    }
    options.reconnecting();
    if (disposed) return;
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
      if (!send(heartbeatRequest)) return;
      pongDeadline = clock.setTimeout(() => disconnect(4010), 10000);
    }, 25000);
  }
  function send(data: string) {
    if (!peer || !socket) return false;
    if (socket.readyState !== 1) {
      disconnect(4010);
      return false;
    }
    try {
      socket.send(data);
      return true;
    } catch {
      disconnect(4010);
      return false;
    }
  }
  function flush() {
    if (!peer || !editable || socket?.readyState !== 1 || !sync.saving) return;
    const current = socket;
    let transportFailure = false;
    try {
      const waiting = sync.awaitingAck;
      sync.flush((data) => {
        try {
          current.send(data);
        } catch (error) {
          transportFailure = true;
          throw error;
        }
      });
      if (!waiting && sync.awaitingAck) watchProgress();
    } catch (e) {
      if (transportFailure) return disconnect(4010);
      stop(4008);
      options.offline();
      options.pause(
        e instanceof Error ? e.message : "Unable to sync the drawing.",
      );
    }
  }
  // Handshake alone must not reset the retry budget for unsaved edits.
  function connect() {
    if (disposed) return;
    try {
      socket = options.open();
    } catch {
      return disconnect(4010);
    }
    const current = socket;
    watchProgress();
    current.onclose = (event) => {
      if (current === socket) disconnect(event.code);
    };
    current.onmessage = (event) => {
      if (disposed || current !== socket) return;
      if (typeof event.data !== "string") return disconnect(4010);
      let msg: RoomEvent<T>;
      try {
        msg = JSON.parse(event.data);
      } catch {
        return disconnect(4010);
      }
      if (!msg || typeof msg !== "object" || Array.isArray(msg))
        return disconnect(4010);
      if (msg.type === "init") {
        if (
          peer ||
          typeof msg.peer?.id !== "string" ||
          !msg.peer.id.trim() ||
          !["host", "editor", "viewer"].includes(msg.peer.role) ||
          !Array.isArray(msg.elements) ||
          !msg.board ||
          !msg.brief
        )
          return disconnect(4010);
        const reconciling = sync.saving;
        try {
          options.receive(msg);
        } catch {
          return disconnect(4010);
        }
        if (disposed || current !== socket) return;
        clock.clearTimeout(deadline);
        if (reconciling && !sync.saving) attempts = 0;
        peer = msg.peer.id;
        editable = msg.peer.role === "host" || msg.peer.role === "editor";
        ping();
        options.report();
        flush();
        return;
      }
      if (!peer) return;
      if (msg.type === "pong") {
        if (pongDeadline === undefined) return;
        clock.clearTimeout(pongDeadline);
        pongDeadline = undefined;
        if (!sync.saving) attempts = 0;
        ping();
        return;
      }
      if (msg.type === "ack" && !sync.awaitingAck) return;
      options.receive(msg);
      if (disposed || current !== socket) return;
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
    options.renew(peer).catch((error: unknown) => {
      if (current !== socket || !peer || disposed) return;
      const status =
        error && typeof error === "object" && "status" in error
          ? error.status
          : undefined;
      disconnect(
        status === 401 || status === 403 || status === 404 ? 4003 : 4001,
      );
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
    send,
    dispose: () => stop(),
  };
}
