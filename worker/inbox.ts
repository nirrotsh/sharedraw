import { DurableObject } from "cloudflare:workers";
import { heartbeatRequest, heartbeatReply } from "../src/shared";
import { failure } from "./http";

// One hibernating object per recipient. Invitation details always require a
// fresh authenticated HTTP request, even on an already-open connection.
export class Inbox extends DurableObject {
  fetch(request: Request) {
    if (this.ctx.getWebSockets().length >= 32)
      return failure("Too many inbox connections.", 429);
    const [client, socket] = Object.values(new WebSocketPair());
    this.ctx.setWebSocketAutoResponse(
      new WebSocketRequestResponsePair(heartbeatRequest, heartbeatReply),
    );
    this.ctx.acceptWebSocket(socket);
    socket.serializeAttachment(Number(request.headers.get("X-Until")));
    return new Response(null, { status: 101, webSocket: client });
  }

  changed() {
    for (const socket of this.ctx.getWebSockets()) {
      try {
        if (socket.deserializeAttachment() > Date.now()) socket.send("changed");
        else socket.close(4001, "Session expired");
      } catch {
        // A closing tab must not prevent delivery to the others.
      }
    }
  }

  webSocketMessage(socket: WebSocket) {
    socket.close(1008, "Read only");
  }
}
