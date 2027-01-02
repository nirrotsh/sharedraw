import type { RoomResults } from "../src/contracts";
import { hash, inviteCode, normalizeCode, displayName } from "./access";
import {
  closeLease,
  handleAlarm,
  hasConnectionSlot,
  scheduleEarlier,
} from "./expiry";
import { PATCH_LIMIT, patchBytes } from "../src/sync";
import { parseHostInput, validCoordinate, renewalInput } from "./validation";
import { Scene } from "./scene";
import { DurableObject } from "cloudflare:workers";
import type { Env } from "./index";
import { failure } from "./http";
import {
  participantLabel,
  type RoomEvent,
  heartbeatRequest,
  heartbeatReply,
  type Board,
  type Brief,
  type Peer,
  type Person,
  day,
} from "../src/shared";
type Actor = { id: string; until: number };
type Connection = {
  user: string;
  peer: Peer;
  until: number;
  guestUntil?: number;
};
import { type Shape, parsePatch } from "./shapes";
import { active, availableName, type Grant } from "./grants";
type State = {
  directoryPending?: boolean;
  modified?: number;
  board: Board;
  brief: Brief;
  grants: Grant[];
};
const attachment = (ws: WebSocket): Connection => ws.deserializeAttachment();
export class Room extends DurableObject<Env> {
  private sql = this.ctx.storage.sql;
  private rates = new WeakMap<
    WebSocket,
    { second: number; count: number; bytes: number }
  >();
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
  // Only synchronous WebSocket handlers reuse this snapshot. HTTP and alarms
  // always read fresh state. Invalidate before writing, including failed saves.
  private frameState?: State;
  private save(s: State) {
    this.frameState = undefined;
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
  interviewClosed() {
    return this.state()?.brief.closed ?? null;
  }
  exercise(owner: string, includeDrawing = false) {
    const s = this.state();
    if (
      !s ||
      (!includeDrawing && !s.brief.closed) ||
      s.board.expires <= Date.now() ||
      !s.grants.some((g) => g.role === "host" && g.user === owner)
    )
      return null;
    return {
      prompt: s.brief.prompt,
      tasks: s.brief.tasks,
      elements: includeDrawing
        ? this.scene.ordered().filter((e) => !e.isDeleted)
        : [],
    };
  }
  async initialize(
    board: Board,
    owner: Actor & { name: string },
    prompt: string,
    tasks: string[],
    elements: Shape[] = [],
  ) {
    if (this.state()) throw Error("Board exists");
    this.createTables();
    this.initialized = true;
    if (elements.length)
      this.ctx.storage.transactionSync(() => {
        for (const element of elements)
          this.sql.exec(
            "INSERT INTO shapes VALUES(?,?)",
            element.id,
            JSON.stringify(element),
          );
      });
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
      grants: [
        {
          id: crypto.randomUUID(),
          user: owner.id,
          name: owner.name,
          role: "host",
        },
      ],
    });
    if (board.expires !== Number.MAX_SAFE_INTEGER)
      await this.ctx.storage.setAlarm(board.expires);
  }
  // Retrying after a lost response must preserve invitations issued since the claim.
  async claim(
    owner: string,
    name: string,
  ): Promise<"claimed" | "expired" | "missing"> {
    const s = this.state();
    if (!s) return "missing";
    if (s.board.expires <= Date.now()) return "expired";
    if (s.grants.some((g) => g.role === "host" && g.user === owner))
      return "claimed";
    s.grants = [{ id: crypto.randomUUID(), user: owner, name, role: "host" }];
    this.save(s);
    for (const ws of this.ctx.getWebSockets())
      this.closePeer(ws, 4003, "Board claimed");
    await this.ctx.storage.sync();
    return "claimed";
  }
  async erase() {
    const s = this.state();
    if (!s) return;
    // The directory already marks this board as deleting.
    const now = Date.now();
    for (const grant of s.grants)
      if (grant.email && !grant.user && active(grant, now))
        this.notifyInbox(grant.email);
    s.board.expires = 0;
    this.save(s);
    await this.ctx.storage.setAlarm(Date.now());
    await this.alarm();
  }
  private notifyInbox(email: string) {
    this.ctx.waitUntil(
      this.env.INBOXES.getByName(email)
        .changed()
        .catch(() => console.warn("Inbox notification failed")),
    );
  }
  // The room is authoritative. Persist the retry flag alongside access changes
  // so a D1 outage cannot restore a revoked grant or lose a successful join.
  private async updateDirectory(s: State) {
    s.directoryPending = true;
    this.save(s);
    await this.ctx.blockConcurrencyWhile(async () => {
      const now = Date.now();
      await scheduleEarlier(
        this.ctx.storage,
        Math.min(now + 30000, s.board.expires),
      );
      const db = this.env.DB;
      const members = s.grants.filter(
        (g) => g.user && !g.guestHours && g.role !== "host",
      );
      try {
        const pending = s.grants.filter(
          (g) => g.email && !g.user && active(g, now),
        );
        const batch = await db.batch<{
          id: string;
          email: string;
          role: string;
        }>([
          db
            .prepare(
              "DELETE FROM invitations WHERE board=? RETURNING id,email,role",
            )
            .bind(s.board.id),
          ...(s.brief.closed
            ? [
                db
                  .prepare("UPDATE boards SET closed=1 WHERE id=?")
                  .bind(s.board.id),
              ]
            : []),
          db
            .prepare(
              "DELETE FROM board_members WHERE board_id=? AND user_id NOT IN (SELECT value FROM json_each(?))",
            )
            .bind(s.board.id, JSON.stringify(members.map((g) => g.user))),
          ...pending.map((g) =>
            db
              .prepare("INSERT INTO invitations VALUES(?,?,?,?,?)")
              .bind(g.id, s.board.id, g.email!, g.role, g.expires!),
          ),
          ...members.map((g) =>
            db
              .prepare(
                `INSERT INTO board_members VALUES(?,?,?,?,?)
            ON CONFLICT(board_id,user_id) DO UPDATE SET role=excluded.role`,
              )
              .bind(s.board.id, g.user, g.role, now, now),
          ),
        ]);
        const changed = new Set<string>();
        const previous = batch[0].results;
        for (const old of previous)
          if (!pending.some((g) => g.id === old.id && g.role === old.role))
            changed.add(old.email);
        for (const grant of pending)
          if (!previous.some((old) => old.id === grant.id))
            changed.add(grant.email!);
        for (const email of changed) this.notifyInbox(email);
        delete s.directoryPending;
        this.save(s);
      } catch {
        console.warn("Board directory update pending");
      }
    });
  }
  private modified(s: State) {
    // Coalesce drawing traffic into a single directory write per five seconds.
    const pending = s.modified;
    s.modified = Date.now();
    this.save(s);
    if (pending) return;

    this.ctx.waitUntil(
      scheduleEarlier(
        this.ctx.storage,
        Math.min(s.modified + 5000, s.board.expires),
      ),
    );
  }
  private broadcast(data: RoomEvent<Shape>, skip?: WebSocket) {
    const json = JSON.stringify(data);
    for (const ws of this.ctx.getWebSockets())
      if (ws !== skip && ws.readyState === 1) {
        const c = attachment(ws);
        if (c.until <= Date.now())
          closeLease(ws, (c.guestUntil ?? Infinity) <= Date.now());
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
  async redeem(
    code: unknown,
    display: unknown,
    user: string,
    owner: string,
    guestId?: string,
    email?: string,
    response?: { id: string; accept: boolean },
  ): Promise<{ error?: string }> {
    const name = displayName(display);
    if (!guestId && !name)
      return { error: "Enter a name of up to 40 characters." };
    const normalized = normalizeCode(code);
    if (!response && !/^[A-HJ-NP-Z2-9]{12}$/.test(normalized))
      return { error: "Check your invitation code." };
    const digest = await hash(normalized);
    // Read, consume and persist the grant without yielding to a concurrent join.
    const s = this.state(),
      now = Date.now();
    const grant = s?.grants.find(
      (g) =>
        (response
          ? !!email && g.email === email && g.id === response.id
          : g.digest === digest && (!g.email || g.email === email)) &&
        !g.user &&
        (g.expires ?? 0) > now,
    );
    if (
      !s ||
      s.board.expires <= now ||
      s.brief.closed ||
      !grant ||
      (grant.guestHours ? grant.id !== guestId : !!guestId) ||
      !s.grants.some((g) => g.user === owner && g.role === "host")
    )
      return {
        error:
          "This code is invalid, expired or already used. Ask the owner for a new one.",
      };
    if (response && !response.accept) {
      s.grants = s.grants.filter((g) => g !== grant);
      await this.updateDirectory(s);
      return {};
    }
    if (s.grants.some((g) => g.user === user))
      return { error: "You already have access." };
    if (!grant.guestHours) grant.name = availableName(s.grants, name, now);
    grant.user = user;
    delete grant.digest;
    if (grant.guestHours) {
      grant.expires = Math.min(
        s.board.expires,
        now + grant.guestHours * 3600000,
      );
      this.save(s);
      await scheduleEarlier(this.ctx.storage, grant.expires);
      return {};
    }
    delete grant.expires;
    if (grant.email) {
      this.ctx.waitUntil(
        this.env.DB.prepare(
          "INSERT INTO recent_interviewers VALUES(?,?,?) ON CONFLICT(owner,email) DO UPDATE SET accepted=excluded.accepted",
        )
          .bind(owner, grant.email, now)
          .run()
          .catch(() => console.warn("Recent interviewer unavailable")),
      );
    }
    await this.updateDirectory(s);
    return {};
  }
  async emailInvite(
    owner: string,
    email: string,
    role: "viewer" | "editor",
    resend?: string,
  ) {
    const secret = inviteCode(),
      digest = await hash(secret);
    const s = this.state(),
      now = Date.now();
    if (
      !s ||
      s.board.expires <= now ||
      s.brief.closed ||
      !s.grants.some((g) => g.role === "host" && g.user === owner)
    )
      return { error: "Open an active board you own." };
    s.grants = s.grants.filter((g) => active(g, now));
    const existing = s.grants.find((g) => g.email === email);
    if (existing?.user) return { error: "Already has access." };
    if (resend ? existing?.id !== resend : !!existing)
      return { error: "Check pending invitations before sending again." };
    if (existing) s.grants = s.grants.filter((g) => g !== existing);
    if (s.grants.length >= 32) return { error: "Room is full." };
    const id = crypto.randomUUID();
    s.grants.push({
      id,
      email,
      name: email,
      role: existing?.role ?? role,
      digest,
      expires: Math.min(now + day, s.board.expires),
    });
    await this.updateDirectory(s);
    return { code: secret.match(/.{4}/g)!.join("-"), id };
  }
  async fetch(req: Request) {
    const actor: Actor = JSON.parse(
      decodeURIComponent(req.headers.get("X-Actor")!),
    );
    const action = new URL(req.url).pathname.slice(1);
    const body =
      req.method === "POST" ? await req.json<Record<string, unknown>>() : {};
    const secret = action === "invite" ? inviteCode() : "";
    const digest = secret ? await hash(secret) : "";
    const s = this.state(),
      now = Date.now();
    if (!s || s.board.expires <= now)
      return failure("Board unavailable or expired.", 404);
    const { grants, brief } = s;
    const me = grants.find((g) => g.user === actor.id && active(g, now));
    if (me?.guestHours) actor.until = me.expires!;
    if (action === "member")
      return Response.json({
        member: !!me,
      } satisfies RoomResults<never>["member"]);
    if (!me) return failure("You no longer have access.", 403);
    if (action === "live") return this.openRoom(s, actor, me, now);
    if (action === "renew") {
      const renewal = renewalInput.safeParse(body);
      if (!renewal.success) return failure("Invalid connection identifier.");
      const socket = this.ctx.getWebSockets().find((ws) => {
        const c = attachment(ws);
        return (
          c.user === actor.id &&
          c.peer.id === renewal.data.peer &&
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
      return Response.json({ ok: true } satisfies RoomResults<never>["renew"]);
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
    if (me.role !== "host") return failure("Owner access required.", 403);
    const input = parseHostInput(action, body);
    if (!input) return failure("Invalid room request.");
    switch (action) {
      case "people":
        return this.directory(grants, now);
      case "invite":
      case "access":
        return this.manageAccess(s, action, input, now, digest, secret);
      case "snapshot":
      case "download":
        return this.snapshot(action, input);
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
    const response = this.publishBrief(s);
    if (action === "end") await this.updateDirectory(s);
    return response;
  }
  private publishBrief(s: State) {
    this.modified(s);
    this.broadcast({ type: "brief", brief: s.brief });
    return Response.json({ ok: true } satisfies RoomResults<never>["check"] &
      RoomResults<never>["timer"] &
      RoomResults<never>["end"]);
  }
  private async openRoom(s: State, actor: Actor, grant: Grant, now: number) {
    if (!hasConnectionSlot(this.ctx.getWebSockets(), actor.id, now))
      return failure("Connection limit reached.", 429);
    const [client, ws] = Object.values(new WebSocketPair());
    const peer = {
      id: crypto.randomUUID(),
      name: grant.name,
      guest: !!grant.guestHours,
      role: grant.role,
    };
    const until = Math.min(actor.until, now + 5 * 60_000);
    ws.serializeAttachment({
      user: actor.id,
      peer,
      until,
      guestUntil: grant.expires,
    });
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
    await scheduleEarlier(this.ctx.storage, Math.min(until, s.board.expires));
    return new Response(null, { status: 101, webSocket: client });
  }
  private directory(grants: Grant[], now: number) {
    const people: Person[] = grants
      .filter((g) => active(g, now))
      .map((g) => ({
        id: g.id,
        name: participantLabel(g.name, !!g.guestHours),
        role: g.role,
        email: g.email,
        pending: !g.user,
        guestUntil: g.guestHours && g.user ? g.expires : undefined,
      }));
    return Response.json({
      people,
      shots: this.sql
        .exec<{ id: string; time: number }>(
          "SELECT id,time FROM shots ORDER BY time DESC",
        )
        .toArray(),
    } satisfies RoomResults<never>["people"]);
  }
  private async manageAccess(
    s: State,
    action: "invite" | "access",
    body: Record<string, unknown>,
    now: number,
    digest: string,
    secret: string,
  ) {
    const { grants, brief } = s;
    const role = body.role;
    const target = grants.find((g) => g.id === body.id);
    if (action === "invite") {
      if (brief.closed || (role !== "viewer" && role !== "editor"))
        return failure("Choose a role for an open interview.");
      s.grants = grants.filter((g) => active(g, now));
      if (s.grants.length >= 32) return failure("Room is full.");
      const id = crypto.randomUUID();
      const guest = body.guest === true;
      const guestHours = guest ? Number(body.hours ?? 2) : undefined;
      if (
        guestHours !== undefined &&
        (!Number.isInteger(guestHours) || guestHours < 1 || guestHours > 24)
      )
        return failure("Choose between 1 and 24 hours.");
      const requested = guest
        ? displayName(body.name)
        : "Invite " + id.slice(0, 6);
      if (!requested)
        return failure("Enter a guest name of up to 40 characters.");
      const name = guest ? availableName(s.grants, requested, now) : requested;
      const expires = Math.min(now + day, s.board.expires);
      s.grants.push({ id, name, role, digest, guestHours, expires });
      this.save(s);
      await scheduleEarlier(this.ctx.storage, expires);
      return Response.json({
        code: secret.match(/.{4}/g)!.join("-"),
        id,
        name,
      } satisfies RoomResults<never>["invite"]);
    } else if (target) {
      if (target.role === "host")
        return failure("The owner's access cannot be changed.", 403);
      if (role === "remove") s.grants = grants.filter((g) => g !== target);
      else if (role === "editor" || role === "viewer") target.role = role;
      else return failure("Unknown role");
      if (target.user) {
        this.disconnect(target.user, role === "remove" ? 4003 : 4001);
      }
      if (target.email || (target.user && !target.guestHours))
        await this.updateDirectory(s);
      else this.save(s);
      return Response.json({ ok: true } satisfies RoomResults<never>["access"]);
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
        JSON.stringify(elements satisfies RoomResults<Shape>["download"]),
      );
      return Response.json({
        ok: true,
      } satisfies RoomResults<never>["snapshot"]);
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
      s = (this.frameState ??= this.state());
    if (!s || s.board.expires <= now) return ws.close(4003, "Expired");
    if (c.until <= now)
      return closeLease(ws, (c.guestUntil ?? Infinity) <= now);
    const grant = s.grants.find((g) => g.user === c.user && active(g, now));
    if (!grant || grant.role !== c.peer.role)
      return ws.close(4003, "Access changed");
    const second = Math.floor(now / 1000);
    let rate = this.rates.get(ws);
    if (rate?.second !== second) {
      rate = { second, count: 0, bytes: 0 };
      this.rates.set(ws, rate);
    }
    if (++rate.count > 80) return ws.close(4013, "Slow down");
    if (typeof raw !== "string" || raw.length > PATCH_LIMIT)
      return ws.close(4008, "Limit exceeded");
    const bytes = patchBytes(raw);
    if (bytes > PATCH_LIMIT) return ws.close(4008, "Limit exceeded");
    rate.bytes += bytes;
    if (rate.bytes > 10 * PATCH_LIMIT) return ws.close(4013, "Slow down");
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return ws.close(4008, "Invalid JSON");
    }
    if (msg?.type === "pointer") {
      // Presence is transient. A bad cursor must not end a valid drawing session.
      if (!validCoordinate(msg.x) || !validCoordinate(msg.y)) return;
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
    if (changed.length) {
      this.modified(s);
      this.frameState = s;
      this.broadcast({ type: "patch", elements: changed }, ws);
    }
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
    if (s.board.expires > now) {
      // Re-read after the storage await so a retry never republishes stale grants.
      let pending = this.state();
      if (pending) {
        const retained = pending.grants.filter((g) => active(g, now));
        if (retained.length !== pending.grants.length) {
          pending.grants = retained;
          this.save(pending);
        }
        const next = Math.min(...retained.map((g) => g.expires ?? Infinity));
        if (Number.isFinite(next)) {
          await scheduleEarlier(this.ctx.storage, next);
          pending = this.state();
        }
      }
      if (pending?.directoryPending) await this.updateDirectory(pending);
      if (this.state()?.modified)
        await this.ctx.blockConcurrencyWhile(async () => {
          const current = this.state();
          if (!current?.modified) return;
          try {
            await this.env.DB.prepare(
              "UPDATE boards SET updated_at=? WHERE id=?",
            )
              .bind(current.modified, current.board.id)
              .run();
            delete current.modified;
            this.save(current);
          } catch {
            await scheduleEarlier(
              this.ctx.storage,
              Math.min(Date.now() + 30000, current.board.expires),
            );
          }
        });
    } else {
      this.frameState = undefined;
      this.cache = undefined;
      this.initialized = false;
    }
  }
}
