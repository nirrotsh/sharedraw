import { DurableObject } from "cloudflare:workers";
import { heartbeatRequest, heartbeatReply } from "../src/shared";
import { closeLease } from "./expiry";
import { failure } from "./http";
import type { Env } from "./index";

// One hibernating object per recipient. Invitation details always require a
// fresh authenticated HTTP request, even on an already-open connection.
export class Inbox extends DurableObject<Env> {
  async fetch(request: Request) {
    const id = request.headers.get("X-Session");
    const until = Number(request.headers.get("X-Until"));
    if (!id || !Number.isFinite(until) || until <= Date.now())
      return failure("Session expired.", 401);
    const sockets = this.activeSockets();
    if (sockets.size >= 32) {
      await this.checkSessions(sockets);
      if (this.activeSockets().size >= 32)
        return failure("Too many inbox connections.", 429);
    }
    const [client, socket] = Object.values(new WebSocketPair());
    this.ctx.setWebSocketAutoResponse(
      new WebSocketRequestResponsePair(heartbeatRequest, heartbeatReply),
    );
    this.ctx.acceptWebSocket(socket);
    socket.serializeAttachment({ id, until });
    return new Response(null, { status: 101, webSocket: client });
  }

  private activeSockets() {
    const sockets = new Map<WebSocket, string>();
    const now = Date.now();
    for (const socket of this.ctx.getWebSockets()) {
      if (socket.readyState !== 1) continue;
      const lease = socket.deserializeAttachment();
      if (lease?.id && lease.until > now) sockets.set(socket, lease.id);
      else closeLease(socket, false);
    }
    return sockets;
  }

  // Check revocations in one indexed query only on delivery or at capacity.
  // Keep the snapshot so sockets opened during the query aren't sent a signal
  // based on a session we didn't check.
  private async checkSessions(sockets: Map<WebSocket, string>) {
    if (!sockets.size) return;
    const { results } = await this.env.DB.prepare(
      "SELECT id FROM session WHERE id IN (SELECT value FROM json_each(?))",
    )
      .bind(JSON.stringify([...new Set(sockets.values())]))
      .all<{ id: string }>();
    const valid = new Set(results.map((row) => row.id));
    for (const [socket, id] of sockets) {
      if (
        !valid.has(id) ||
        socket.deserializeAttachment().until <= Date.now()
      ) {
        sockets.delete(socket);
        closeLease(socket, false);
      }
    }
  }

  async changed() {
    const sockets = this.activeSockets();
    try {
      await this.checkSessions(sockets);
    } catch (error) {
      // Reconnect and fetch a fresh snapshot if validation was unavailable.
      for (const socket of sockets.keys()) closeLease(socket, false);
      throw error;
    }
    for (const socket of sockets.keys()) {
      try {
        socket.send("changed");
      } catch {
        // A closing tab must not prevent delivery to the others.
      }
    }
  }

  webSocketMessage(socket: WebSocket) {
    socket.close(1008, "Read only");
  }
}
