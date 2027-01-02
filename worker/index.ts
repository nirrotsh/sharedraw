import type { Account, RoomResults } from "../src/contracts";
import {
  boardFailure,
  listBoards,
  createBoard,
  claimBoards,
  removeBoard,
  retryBoardChanges,
  recordVisit,
} from "./boards";
import { boardInput, memberInput } from "./validation";
import { hash, displayName } from "./access";
import { authentication, googleEnabled, handleAuth } from "./auth";
import { failure, readBody } from "./http";
import { sweepDirectory } from "./expiry";
import { sharing, mail, decision, hosted } from "./invitations";
import { Room } from "./room";
import { boardIdPattern } from "../src/shared";
import { Inbox } from "./inbox";
export { Room, Inbox };
export interface Env {
  AUTH_LIMIT: RateLimit;
  BOARD_LIMIT: RateLimit;
  ASSETS: Fetcher;
  DB: D1Database;
  INBOXES: DurableObjectNamespace<Inbox>;
  ROOMS: DurableObjectNamespace<Room>;
  APP_ORIGIN: string;
  BETTER_AUTH_SECRET: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  HOST_KEY_HASH?: string;
  LOCAL_CODES?: string;
}
export default {
  async scheduled(_event: ScheduledController, env: Env) {
    const now = Date.now();
    await sweepDirectory(env.DB, now);
    await retryBoardChanges(env, now);
  },
  async fetch(request: Request, env: Env, ctx: ExecutionContext) {
    const url = new URL(request.url),
      path = url.pathname,
      post = request.method === "POST";
    if (!path.startsWith("/api/")) return env.ASSETS.fetch(request);
    const response = await route(request, env, ctx, url, path, post);
    if (response.status === 101) return response;
    const result = new Response(response.body, response);
    result.headers.set("Cache-Control", "no-store");
    return result;
  },
} satisfies ExportedHandler<Env>;
async function route(
  request: Request,
  env: Env,
  ctx: ExecutionContext,
  url: URL,
  path: string,
  post: boolean,
) {
  if (!env.APP_ORIGIN || !env.BETTER_AUTH_SECRET)
    return failure("Configure authentication first.", 503);
  if (
    url.origin !== env.APP_ORIGIN ||
    ((post || request.headers.has("Upgrade")) &&
      request.headers.get("Origin") !== env.APP_ORIGIN)
  )
    return failure("Open ShareDraw at its configured address.", 403);
  if (!post && request.method !== "GET")
    return failure("Unsupported method", 405);
  const body = post ? await readBody(request) : {};
  if (body instanceof Response) return body;
  if (
    (post && path === "/api/boards") ||
    path.startsWith("/api/auth/") ||
    path.endsWith("/join") ||
    path === "/api/claim"
  ) {
    const ip = request.headers.get("CF-Connecting-IP") ?? "unknown";
    if (
      !(
        await env.AUTH_LIMIT.limit({
          key:
            ip +
            ":" +
            (path.endsWith("/join")
              ? "join"
              : path.split("/").slice(0, 4).join("/")),
        })
      ).success
    )
      return failure("Too many attempts. Try again in a minute.", 429);
  }
  if (path.startsWith("/api/auth/"))
    return handleAuth(request, env, path.slice(10), body);
  const guest = url.searchParams.get("guest");
  if (guest && !boardIdPattern.test(guest))
    return failure("Invalid invitation.", 400);
  const session = guest
    ? null
    : await authentication(env).api.getSession({
        headers: request.headers,
      });
  // Ignore sessions left by older password-only accounts.
  const user =
    session?.user.emailVerified &&
    (await env.DB.prepare(
      "SELECT 1 FROM account WHERE userId=? AND providerId='google'",
    )
      .bind(session.user.id)
      .first())
      ? session.user
      : null;
  const name = displayName(user?.name) || "Participant";
  if (path === "/api/me")
    return Response.json({
      google: googleEnabled(env),
      user: user ? { name } : null,
    } satisfies Account);
  if (!guest && (!user || !session)) return failure("Sign in first.", 401);
  // A rotating board ID or guest link must not reset the caller's budget.
  // Dashboard traffic must not interrupt a handshake or an active lease.
  if (
    path === "/api/boards" ||
    (path.startsWith("/api/boards/") && !/\/(live|renew)$/.test(path))
  ) {
    const actor = guest
      ? "guest:" + (request.headers.get("CF-Connecting-IP") ?? "unknown")
      : "user:" + user!.id;
    if (!(await env.BOARD_LIMIT.limit({ key: actor })).success) {
      const response = failure(
        "Too many board requests. Try again in a minute.",
        429,
      );
      response.headers.set("Retry-After", "60");
      return response;
    }
  }
  if (user && session) {
    if (!post && path === "/api/invitations/live") {
      if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket")
        return failure("Missing upgrade", 426);
      if (!(await hosted(env, user))) {
        // Key-only accounts have no inbox. Stop reconnects for this page.
        const [client, socket] = Object.values(new WebSocketPair());
        socket.accept();
        socket.close(4003, "Use email key");
        return new Response(null, { status: 101, webSocket: client });
      }
      return env.INBOXES.getByName(user.email).fetch("https://inbox/live", {
        headers: {
          Upgrade: "websocket",
          "X-Session": session.session.id,
          "X-Until": String(session.session.expiresAt.getTime()),
        },
      });
    }
    const actor = {
      id: user.id,
      name,
      until: session.session.expiresAt.getTime(),
    };
    if (
      [
        "/api/sharing",
        "/api/invitations",
        "/api/forget",
        "/api/disconnect",
      ].includes(path)
    )
      return sharing(env, user, path, post, body);
    if (post && path === "/api/claim") return claimBoards(env, body.key, actor);
    if (path === "/api/boards") {
      if (!post) return listBoards(env, user.id);
      const input = boardInput.safeParse(body);
      if (!input.success) return failure("Invalid board details.");
      return createBoard(env, actor, input.data);
    }
  }
  const match = path.match(/^\/api\/boards\/([a-f0-9-]{36})\/([a-z]+)$/);
  if (!match || !boardIdPattern.test(match[1]))
    return failure("Not found", 404);
  const [, id, action] = match;
  if ((action === "live" || action === "people") === post)
    return failure("Unsupported method", 405);
  if (
    action === "live" &&
    request.headers.get("Upgrade")?.toLowerCase() !== "websocket"
  )
    return failure("Missing upgrade", 426);
  if (action === "member" && !memberInput.safeParse(body).success)
    return failure("Invalid membership request.");
  let board;
  try {
    board = await env.DB.prepare(
      "SELECT owner FROM boards JOIN user ON user.id=boards.owner WHERE boards.id=? AND lifecycle='active' AND expires>? AND user.emailVerified=1",
    )
      .bind(id, Date.now())
      .first<{ owner: string }>();
  } catch (error) {
    if (action === "delete") return boardFailure("deletionUnconfirmed");
    throw error;
  }
  if (!board)
    return action === "delete"
      ? boardFailure("unavailable")
      : failure("Board unavailable or expired.", 404);
  const room = env.ROOMS.getByName(id);
  if (guest) {
    // Establish the browser secret before redemption so a lost join response is recoverable.
    const secure = url.protocol === "https:";
    const prefix = secure ? "__Host-sd_guest=" : "sd_guest=";
    const cookie = request.headers
      .get("Cookie")
      ?.split(/; */)
      .find((part) => part.startsWith(prefix))
      ?.slice(prefix.length);
    const known = cookie && boardIdPattern.test(cookie);
    if (!known && action !== "member")
      return failure("Enable cookies and reopen the guest link.", 401);
    const secret = known ? cookie : crypto.randomUUID();
    const identity = "guest:" + (await hash(id + guest + secret));
    if (action === "member") {
      const result = known
        ? await forward(
            room,
            action,
            post,
            body,
            identity,
            Number.MAX_SAFE_INTEGER,
          )
        : Response.json({
            member: false,
          } satisfies RoomResults<never>["member"]);
      const response = new Response(result.body, result);
      // Refresh the cookie for later invitations. Each room enforces its own fixed deadline.
      response.headers.set(
        "Set-Cookie",
        prefix +
          secret +
          "; Path=/; HttpOnly; SameSite=Strict; Max-Age=172800" +
          (secure ? "; Secure" : ""),
      );
      return response;
    }
    if (action === "join") {
      const result = await room.redeem(
        body.code,
        null,
        identity,
        board.owner,
        guest,
      );
      return result.error
        ? failure(result.error, 403)
        : Response.json({ ok: true } satisfies RoomResults<never>["join"]);
    }
    if (!["live", "renew", "check"].includes(action))
      return failure("Owner access required.", 403);
    return forward(room, action, post, body, identity, Number.MAX_SAFE_INTEGER);
  }
  if (!user || !session) return failure("Sign in first.", 401);
  const owner = board.owner === user.id;
  if (action === "mail")
    return owner
      ? mail(env, user, id, body, request.headers)
      : failure("Owner access required.", 403);
  if (action === "respond") {
    const response = decision.safeParse(body);
    if (!response.success || !(await hosted(env, user)))
      return failure("Use the access key sent to your email.", 403);
    const result = await room.redeem(
      null,
      name,
      user.id,
      board.owner,
      undefined,
      user.email,
      response.data,
    );
    return result.error
      ? failure(result.error, 403)
      : Response.json({ ok: true });
  }
  if (action === "join") {
    if (owner) return failure("You already own this board.", 409);
    const result = await room.redeem(
      body.code,
      name,
      user.id,
      board.owner,
      undefined,
      user.email,
    );
    return result.error
      ? failure(result.error, 403)
      : Response.json({ ok: true } satisfies RoomResults<never>["join"]);
  }
  if (action === "delete") {
    if (!owner) return failure("Owner access required.", 403);
    if (Object.keys(body).length) return failure("Delete takes no arguments.");
    return removeBoard(env, id, user.id);
  }
  const result = await forward(
    room,
    action,
    post,
    body,
    user.id,
    session.session.expiresAt.getTime(),
  );
  if (action === "member" && !owner && result.ok && !body.lookupOnly) {
    const membership = await result.json<RoomResults<never>["member"]>();
    if (membership.member) ctx.waitUntil(recordVisit(env, id, user.id));
    return Response.json(membership);
  }
  return result;
}

function forward(
  room: DurableObjectStub<Room>,
  action: string,
  post: boolean,
  body: Record<string, unknown>,
  id: string,
  until: number,
) {
  return room.fetch("https://room/" + action, {
    method: post ? "POST" : "GET",
    headers: {
      "X-Actor": encodeURIComponent(JSON.stringify({ id, until })),
      ...(action === "live" ? { Upgrade: "websocket" } : {}),
    },
    body: post ? JSON.stringify(body) : null,
  });
}
