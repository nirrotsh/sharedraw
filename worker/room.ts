import { DurableObject } from "cloudflare:workers";
import { type Env, failure } from "./index";
import {
  type Board,
  type Brief,
  type Role,
  type Peer,
  type Person,
  allowedTypes,
  day,
} from "../src/shared";
type Actor = { id: string; email: string; until: number };
type Connection = { user: string; peer: Peer; until: number };
type Shape = {
  id: string;
  type: string;
  version: number;
  versionNonce: number;
  index: string;
  link: null;
  x: number;
  y: number;
  width: number;
  height: number;
  text?: string;
  points?: number[][];
};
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
const valid = (e: Shape) =>
  e &&
  allowedTypes.includes(e.type) &&
  typeof e.id === "string" &&
  /^[\w-]{1,100}$/.test(e.id) &&
  typeof e.index === "string" &&
  /^[a-zA-Z][a-zA-Z0-9]{1,127}$/.test(e.index) &&
  Number.isSafeInteger(e.version) &&
  e.version > 0 &&
  Number.isSafeInteger(e.versionNonce) &&
  !e.link &&
  [e.x, e.y, e.width, e.height].every(
    (n) => Number.isFinite(n) && Math.abs(n) < 1e7,
  ) &&
  (e.type !== "text" || typeof e.text === "string") &&
  (!["arrow", "line", "freedraw"].includes(e.type) ||
    (Array.isArray(e.points) &&
      e.points.every(
        (p) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite),
      )));
const attachment = (ws: WebSocket): Connection => ws.deserializeAttachment();
export class Room extends DurableObject<Env> {
  private sql = this.ctx.storage.sql;
  private rates = new WeakMap<WebSocket, { second: number; count: number }>();
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql.exec(
      "CREATE TABLE IF NOT EXISTS meta (id INTEGER PRIMARY KEY,value TEXT); CREATE TABLE IF NOT EXISTS shapes (id TEXT PRIMARY KEY,value TEXT); CREATE TABLE IF NOT EXISTS shots(id TEXT PRIMARY KEY,time INTEGER,value TEXT)",
    );
  }
  private state(): State | undefined {
    const row = this.sql
      .exec<{ value: string }>("SELECT value FROM meta")
      .toArray()[0];
    return row && JSON.parse(row.value);
  }
  private save(s: State) {
    this.sql.exec("INSERT OR REPLACE INTO meta VALUES(1,?)", JSON.stringify(s));
  }
  private elements() {
    return this.sql
      .exec<{ value: string }>("SELECT value FROM shapes")
      .toArray()
      .map((row) => JSON.parse(row.value) as Shape)
      .sort((a, b) =>
        a.index < b.index
          ? -1
          : a.index > b.index
            ? 1
            : a.id.localeCompare(b.id),
      );
  }
  async initialize(
    board: Board,
    owner: Actor,
    prompt: string,
    tasks: string[],
  ) {
    if (this.state()) throw Error("Board exists");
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
  private broadcast(data: unknown, skip?: WebSocket) {
    const json = JSON.stringify(data);
    for (const ws of this.ctx.getWebSockets())
      if (ws !== skip && ws.readyState === 1) {
        if (attachment(ws).until <= Date.now()) ws.close(4001, "Renew session");
        else ws.send(json);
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
      if (attachment(ws).user === user) ws.close(code, "Access changed");
  }
  async fetch(req: Request) {
    const actor: Actor = JSON.parse(req.headers.get("X-Actor")!);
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
    if (action === "join") {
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
    if (!me) return failure("You no longer have access.", 403);
    if (action === "live") {
      const [client, ws] = Object.values(new WebSocketPair());
      const peer = {
        id: crypto.randomUUID(),
        name: actor.email.split("@")[0],
        role: me.role,
      };
      const until = Math.min(actor.until, now + 5 * 60_000);
      ws.serializeAttachment({ user: actor.id, peer, until });
      this.ctx.acceptWebSocket(ws);
      ws.send(
        JSON.stringify({
          type: "init",
          peer,
          board: s.board,
          brief,
          elements: this.elements(),
        }),
      );
      this.presence();
      const alarm = await this.ctx.storage.getAlarm();
      if (!alarm || alarm > until) await this.ctx.storage.setAlarm(until);
      return new Response(null, { status: 101, webSocket: client });
    }
    if (
      action === "check" &&
      me.role !== "viewer" &&
      typeof body.index === "number" &&
      Number.isInteger(body.index) &&
      body.index >= 0 &&
      body.index < brief.tasks.length
    ) {
      brief.checked[body.index] = body.done === true;
    } else {
      if (me.role !== "host") return failure("Host access required.", 403);
      if (action === "people") {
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
      } else if (action === "end") {
        s.grants = [me];
        brief.closed = true;
        for (const g of grants)
          if (g !== me && g.user) this.disconnect(g.user, 4003);
      } else if (action === "timer" && !brief.closed) {
        if (brief.started) {
          brief.elapsed += now - brief.started;
          brief.started = null;
        } else brief.started = now;
      } else if (action === "snapshot") {
        if (this.sql.exec("SELECT id FROM shots").toArray().length >= 12)
          return failure("Snapshot limit reached.");
        this.sql.exec(
          "INSERT INTO shots VALUES(?,?,?)",
          crypto.randomUUID(),
          now,
          JSON.stringify(this.elements()),
        );
        return Response.json({ ok: true });
      } else if (action === "download") {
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
      } else return failure("Unknown action");
    }
    if (brief.closed && brief.started) {
      brief.elapsed += now - brief.started;
      brief.started = null;
    }
    this.save(s);
    this.broadcast({ type: "brief", brief });
    return Response.json({ ok: true });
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
    if (++rate.count > 80 || typeof raw !== "string" || raw.length > 400000)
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
    if (
      msg?.type !== "patch" ||
      !Array.isArray(msg.elements) ||
      !msg.elements.every(valid)
    )
      return ws.close(4008, "Unsupported drawing");
    const edits: Shape[] = msg.elements;
    const all = new Map(this.elements().map((e) => [e.id, e]));
    const changed: Shape[] = [],
      conflicts: Shape[] = [];
    // Match Excalidraw's tie break. Keep tombstones so late packets cannot restore deleted shapes.
    for (const e of edits) {
      const old = all.get(e.id);
      if (
        !old ||
        e.version > old.version ||
        (e.version === old.version && e.versionNonce < old.versionNonce)
      ) {
        changed.push(e);
        all.set(e.id, e);
      } else conflicts.push(old);
    }
    if (
      all.size > 2000 ||
      new TextEncoder().encode(JSON.stringify([...all.values()])).length >
        1_500_000
    )
      return ws.close(4008, "Board full");
    this.ctx.storage.transactionSync(() => {
      for (const e of changed)
        this.sql.exec(
          "INSERT OR REPLACE INTO shapes VALUES(?,?)",
          e.id,
          JSON.stringify(e),
        );
    });
    if (changed.length)
      this.broadcast({ type: "patch", elements: changed }, ws);
    ws.send(JSON.stringify({ type: "ack", elements: conflicts }));
  }
  webSocketClose(ws: WebSocket) {
    ws.close();
    this.presence();
  }
  webSocketError(ws: WebSocket) {
    ws.close(1011, "Connection error");
  }
  async alarm() {
    const s = this.state();
    if (!s) return;
    if (s.board.expires <= Date.now()) {
      for (const w of this.ctx.getWebSockets()) w.close(4003, "Expired");
      await this.env.DB.prepare("DELETE FROM boards WHERE id=?")
        .bind(s.board.id)
        .run();
      await this.ctx.storage.deleteAll();
      return;
    }
    let next = s.board.expires;
    for (const w of this.ctx.getWebSockets()) {
      const { until } = attachment(w);
      if (until <= Date.now()) w.close(4001, "Renew session");
      else next = Math.min(next, until);
    }
    await this.ctx.storage.setAlarm(next);
  }
}
