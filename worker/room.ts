import { handleAlarm } from "./expiry";
import { PATCH_LIMIT, patchBytes } from "../src/sync";
import { Scene } from "./scene";
import { DurableObject } from "cloudflare:workers";
import type { Env } from "./index";
import { failure } from "./http";
import {
  type RoomEvent,
  heartbeatRequest,
  heartbeatReply,
  type Board,
  type Brief,
  type Role,
  type Peer,
  type Person,
  day,
} from "../src/shared";
type Actor = { id: string; email: string; until: number };
type Connection = { user: string; peer: Peer; until: number };
import { type Shape, parsePatch } from "./shapes";
type Grant = {
  email: string;
  role: Role;
  user?: string;
  digest?: string;
  expires?: number;
};
type State = { board: Board; brief: Brief; grants: Grant[] };
const hash = async (s: string) =>
  Array.from(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)),
    ),
    (b) => b.toString(16).padStart(2, "0"),
  ).join("");
const attachment = (ws: WebSocket): Connection => ws.deserializeAttachment();
export class Room extends DurableObject<Env> {
  private sql = this.ctx.storage.sql;
  private rates = new WeakMap<WebSocket, { second: number; count: number }>();
  private initialized =
    this.sql
      .exec("SELECT name FROM sqlite_master WHERE type='table' AND name='meta'")
      .toArray().length > 0;
  private createTables() {
    this.sql.exec(
      "CREATE TABLE IF NOT EXISTS meta (id INTEGER PRIMARY KEY,value TEXT); CREATE TABLE IF NOT EXISTS shapes (id TEXT PRIMARY KEY,value TEXT); CREATE TABLE IF NOT EXISTS shots(id TEXT PRIMARY KEY,time INTEGER,value TEXT)",
    );
  }
  private state(): State | undefined {
    if (!this.initialized) return undefined;
    const row = this.sql
      .exec<{ value: string }>("SELECT value FROM meta")
      .toArray()[0];
    return row && JSON.parse(row.value);
  }
  private save(s: State) {
    this.sql.exec("INSERT OR REPLACE INTO meta VALUES(1,?)", JSON.stringify(s));
  }
  private cache?: Scene;
  private get scene() {
    return (this.cache ??= new Scene(
      this.sql
        .exec<{ value: string }>("SELECT value FROM shapes")
        .toArray()
        .map((row) => JSON.parse(row.value) as Shape),
    ));
  }
  async initialize(
    board: Board,
    owner: Actor,
    prompt: string,
    tasks: string[],
  ) {
    if (this.state()) throw Error("Board exists");
    this.createTables();
    this.initialized = true;
    this.save({
      board,
      brief: {
        prompt,
        tasks,
        checked: tasks.map(() => false),
        started: null,
        elapsed: 0,
        closed: false,
      },
      grants: [{ user: owner.id, email: owner.email, role: "host" }],
    });
    await this.ctx.storage.setAlarm(board.expires);
  }
  private broadcast(data: RoomEvent<Shape>, skip?: WebSocket) {
    const json = JSON.stringify(data);
    for (const ws of this.ctx.getWebSockets())
      if (ws !== skip && ws.readyState === 1) {
        if (attachment(ws).until <= Date.now())
          this.closePeer(ws, 4001, "Renew session");
        else this.send(ws, json);
      }
  }
  private presence() {
    this.broadcast({
      type: "peers",
      peers: this.ctx
        .getWebSockets()
        .filter((w) => w.readyState === 1)
        .map((w) => attachment(w).peer),
    });
  }
  private disconnect(user: string, code: number) {
    for (const ws of this.ctx.getWebSockets())
      if (attachment(ws).user === user)
        this.closePeer(ws, code, "Access changed");
  }
  async maySignIn(email: string, secret: string) {
    const digest = secret ? await hash(secret) : null;
    const s = this.state(),
      now = Date.now();
    return (
      !!s &&
      s.board.expires > now &&
      s.grants.some(
        (g) =>
          g.email === email &&
          (!!g.user ||
            (!s.brief.closed && g.digest === digest && (g.expires ?? 0) > now)),
      )
    );
  }
  async fetch(req: Request) {
    const actor: Actor = JSON.parse(
      decodeURIComponent(req.headers.get("X-Actor")!),
    );
    const action = new URL(req.url).pathname.slice(1);
    const body =
      req.method === "POST" ? await req.json<Record<string, unknown>>() : {};
    const secret =
      action === "invite"
        ? crypto.randomUUID() + crypto.randomUUID()
        : String(body.secret ?? "");
    // All async parsing and hashing precedes the single synchronous membership decision.
    const digest = ["invite", "join"].includes(action)
      ? await hash(secret)
      : "";
    const s = this.state(),
      now = Date.now();
    if (!s || s.board.expires <= now)
      return failure("Board unavailable or expired.", 404);
    const { grants, brief } = s;
    const me = grants.find((g) => g.user === actor.id);
    if (action === "member") return Response.json({ member: !!me });
    if (action === "join") return this.join(s, actor, digest, now);
    if (!me) return failure("You no longer have access.", 403);
    if (action === "live") return this.openRoom(s, actor, me.role, now);
    if (action === "renew") {
      const socket = this.ctx.getWebSockets().find((ws) => {
        const c = attachment(ws);
        return (
          c.user === actor.id &&
          c.peer.id === body.peer &&
          c.peer.role === me.role &&
          c.until > now &&
          ws.readyState === 1
        );
      });
      if (!socket) return failure("Connection expired.", 409);
      socket.serializeAttachment({
        ...attachment(socket),
        until: Math.min(now + 5 * 60000, actor.until),
      });
      return Response.json({ ok: true });
    }
    if (action === "check" && me.role !== "viewer") {
      const { index, done } = body;
      if (
        typeof index !== "number" ||
        !Number.isInteger(index) ||
        index < 0 ||
        index >= brief.tasks.length ||
        typeof done !== "boolean"
      )
        return failure("Invalid checklist update.");
      brief.checked[index] = done;
      return this.publishBrief(s);
    }
    if (me.role !== "host") return failure("Host access required.", 403);
    switch (action) {
      case "people":
        return this.directory(grants, now);
      case "invite":
      case "access":
        return this.manageAccess(s, me, action, body, now, digest, secret);
      case "snapshot":
      case "download":
        return this.snapshot(action, body);
      case "end":
        s.grants = [me];
        brief.closed = true;
        for (const g of grants)
          if (g !== me && g.user) this.disconnect(g.user, 4003);
        break;
      case "timer":
        if (brief.closed) return failure("Interview ended.");
        break;
      default:
        return failure("Unknown action");
    }
    if (brief.started) {
      brief.elapsed += now - brief.started;
      brief.started = null;
    } else if (!brief.closed) brief.started = now;
    return this.publishBrief(s);
  }
  private publishBrief(s: State) {
    this.save(s);
    this.broadcast({ type: "brief", brief: s.brief });
    return Response.json({ ok: true });
  }
  private join(s: State, actor: Actor, digest: string, now: number) {
    const { grants, brief } = s;
    const invite = grants.find(
      (g) =>
        g.digest === digest &&
        g.email === actor.email &&
        (g.expires ?? 0) > now,
    );
    if (!invite || brief.closed)
      return failure(
        "This invitation has expired, was used, or belongs to a different email.",
        403,
      );
    Object.assign(invite, {
      user: actor.id,
      digest: undefined,
      expires: undefined,
    });
    this.save(s);
    return Response.json({ ok: true });
  }
  private async openRoom(s: State, actor: Actor, role: Role, now: number) {
    const [client, ws] = Object.values(new WebSocketPair());
    const peer = {
      id: crypto.randomUUID(),
      name: actor.email.split("@")[0],
      role,
    };
    const until = Math.min(actor.until, now + 5 * 60_000);
    ws.serializeAttachment({ user: actor.id, peer, until });
    this.ctx.setWebSocketAutoResponse(
      new WebSocketRequestResponsePair(heartbeatRequest, heartbeatReply),
    );
    this.ctx.acceptWebSocket(ws);
    this.send(
      ws,
      JSON.stringify({
        type: "init",
        peer,
        board: s.board,
        brief: s.brief,
        elements: this.scene.ordered(),
      } satisfies RoomEvent<Shape>),
    );
    this.presence();
    const alarm = await this.ctx.storage.getAlarm();
    if (!alarm || alarm > until) await this.ctx.storage.setAlarm(until);
    return new Response(null, { status: 101, webSocket: client });
  }
  private directory(grants: Grant[], now: number) {
    const people: Person[] = grants
      .filter((g) => g.user || (g.expires ?? 0) > now)
      .map((g) => ({ email: g.email, role: g.role, pending: !g.user }));
    return Response.json({
      people,
      shots: this.sql
        .exec("SELECT id,time FROM shots ORDER BY time DESC")
        .toArray(),
    });
  }
  private manageAccess(
    s: State,
    me: Grant,
    action: "invite" | "access",
    body: Record<string, unknown>,
    now: number,
    digest: string,
    secret: string,
  ) {
    const { grants, brief } = s;
    const email = String(body.email ?? "")
        .trim()
        .toLowerCase(),
      role = body.role;
    const target = grants.find((g) => g.email === email);
    if (action === "invite") {
      if (
        brief.closed ||
        target?.user ||
        !/^\S+@\S+\.\S+$/.test(email) ||
        email.length > 254 ||
        (role !== "viewer" && role !== "editor")
      )
        return failure("Check the address and existing access.");
      s.grants = grants.filter(
        (g) => g.email !== email && (g.user || (g.expires ?? 0) > now),
      );
      if (s.grants.length >= 32) return failure("Room is full.");
      s.grants.push({ email, role, digest, expires: now + day });
      this.save(s);
      return Response.json({ secret });
    } else if (action === "access" && target && target !== me) {
      if (role === "remove") s.grants = grants.filter((g) => g !== target);
      else if (role === "editor" || role === "viewer") target.role = role;
      else return failure("Unknown role");
      this.save(s);
      if (target.user)
        this.disconnect(target.user, role === "remove" ? 4003 : 4001);
      return Response.json({ ok: true });
    }
    return failure("Unknown recipient.");
  }
  private snapshot(
    action: "snapshot" | "download",
    body: Record<string, unknown>,
  ) {
    if (action === "snapshot") {
      if (this.sql.exec("SELECT id FROM shots").toArray().length >= 12)
        return failure("Snapshot limit reached.");
      const elements = this.scene.ordered().filter((e) => !e.isDeleted);
      if (!elements.length)
        return failure("Add a drawing before saving a snapshot.");
      this.sql.exec(
        "INSERT INTO shots VALUES(?,?,?)",
        crypto.randomUUID(),
        Date.now(),
        JSON.stringify(elements),
      );
      return Response.json({ ok: true });
    } else {
      const row = this.sql
        .exec<{ value: string }>(
          "SELECT value FROM shots WHERE id=?",
          String(body.id),
        )
        .toArray()[0];
      return row
        ? new Response(row.value, {
            headers: { "Content-Type": "application/json" },
          })
        : failure("Snapshot unavailable.");
    }
  }
  webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer) {
    const now = Date.now(),
      c = attachment(ws),
      s = this.state();
    if (!s || s.board.expires <= now) return ws.close(4003, "Expired");
    if (c.until <= now) return ws.close(4001, "Renew session");
    const grant = s.grants.find((g) => g.user === c.user);
    if (!grant || grant.role !== c.peer.role)
      return ws.close(4003, "Access changed");
    const second = Math.floor(now / 1000);
    let rate = this.rates.get(ws);
    if (rate?.second !== second) {
      rate = { second, count: 0 };
      this.rates.set(ws, rate);
    }
    if (++rate.count > 80) return ws.close(4013, "Slow down");
    if (
      typeof raw !== "string" ||
      raw.length > PATCH_LIMIT ||
      patchBytes(raw) > PATCH_LIMIT
    )
      return ws.close(4008, "Limit exceeded");
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return ws.close(4008, "Invalid JSON");
    }
    if (
      msg?.type === "pointer" &&
      Number.isFinite(msg.x) &&
      Number.isFinite(msg.y)
    ) {
      this.broadcast(
        { type: "pointer", id: c.peer.id, x: msg.x, y: msg.y },
        ws,
      );
      return;
    }
    if (grant.role === "viewer") return ws.close(4003, "Read only");
    const edits = msg?.type === "patch" ? parsePatch(msg.elements) : null;
    if (!edits) return ws.close(4008, "Unsupported drawing");
    const result = this.scene.apply(edits, (writes) => {
      this.ctx.storage.transactionSync(() => {
        for (const { element, json } of writes)
          this.sql.exec(
            "INSERT OR REPLACE INTO shapes VALUES(?,?)",
            element.id,
            json,
          );
      });
    });
    if (!result) return ws.close(4008, "Board full");
    const { changed, conflicts } = result;
    if (changed.length)
      this.broadcast({ type: "patch", elements: changed }, ws);
    this.send(
      ws,
      JSON.stringify({
        type: "ack",
        elements: conflicts,
      } satisfies RoomEvent<Shape>),
    );
  }
  webSocketClose(ws: WebSocket) {
    this.closePeer(ws, 1000, "Closed");
    this.presence();
  }
  private send(ws: WebSocket, json: string) {
    try {
      ws.send(json);
    } catch {
      this.closePeer(ws);
    }
  }
  private closePeer(ws: WebSocket, code = 1011, reason = "Connection error") {
    try {
      ws.close(code, reason);
    } catch {
      /* The transport is already gone. */
    }
  }
  webSocketError(ws: WebSocket) {
    this.closePeer(ws);
    this.presence();
  }
  async alarm() {
    const s = this.state();
    if (!s) return;
    const now = Date.now();
    await handleAlarm(
      this.ctx.storage,
      this.ctx.getWebSockets(),
      s.board.expires,
      now,
    );
    if (s.board.expires <= now) {
      this.cache = undefined;
      this.initialized = false;
    }
  }
}
