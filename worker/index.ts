import { claimBoards, displayName, localDemo } from "./access";
import {
  authentication,
  googleEnabled,
  emailEnabled,
  handleAuth,
} from "./auth";
import { failure, readBody } from "./http";
import { sweepDirectory } from "./expiry";
import { Room } from "./room";
import { boardIdPattern, day } from "../src/shared";
export { Room };
export interface Env {
  AUTH_LIMIT: RateLimit;
  ASSETS: Fetcher;
  DB: D1Database;
  ROOMS: DurableObjectNamespace<Room>;
  APP_ORIGIN: string;
  BETTER_AUTH_SECRET: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  RESEND_API_KEY?: string;
  MAIL_FROM?: string;
  HOST_KEY_HASH?: string;
  LOCAL_CODES?: string;
}
export default {
  async scheduled(_event: ScheduledController, env: Env) {
    await sweepDirectory(env.DB, Date.now());
  },
  async fetch(request: Request, env: Env) {
    const url = new URL(request.url),
      path = url.pathname,
      post = request.method === "POST";
    if (!path.startsWith("/api/")) return env.ASSETS.fetch(request);
    const response = await route(request, env, url, path, post);
    if (response.status === 101) return response;
    const result = new Response(response.body, response);
    result.headers.set("Cache-Control", "no-store");
    return result;
  },
} satisfies ExportedHandler<Env>;
async function route(
  request: Request,
  env: Env,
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
  const session = await authentication(env).api.getSession({
    headers: request.headers,
  });
  const user = session?.user.emailVerified ? session.user : null;
  const name = displayName(user?.name) || "Participant";
  if (path === "/api/me")
    return Response.json({
      local: localDemo(env),
      google: googleEnabled(env),
      email: emailEnabled(env),
      user: user
        ? {
            name,
            linked:
              googleEnabled(env) &&
              !!(await env.DB.prepare(
                "SELECT 1 FROM account WHERE userId=? AND providerId='google'",
              )
                .bind(user.id)
                .first()),
          }
        : null,
    });
  if (!user || !session) return failure("Sign in first.", 401);
  const actor = {
    id: user.id,
    name,
    until: session.session.expiresAt.getTime(),
  };
  if (post && path === "/api/claim") {
    const count = await claimBoards(env, body.key, user.id);
    return count
      ? Response.json({ count })
      : failure(
          "Check your key or whether the boards have already expired or moved.",
          403,
        );
  }
  if (path === "/api/boards") {
    if (!post) {
      const { results } = await env.DB.prepare(
        `SELECT b.id,b.title,b.created,b.updated_at AS updated,
        NULLIF(b.expires,?) AS expires,u.name AS owner,
        CASE WHEN b.owner=? THEN 'owner' ELSE m.role END AS role
        FROM boards b JOIN user u ON u.id=b.owner
        LEFT JOIN board_members m ON m.board_id=b.id AND m.user_id=?
        WHERE b.expires>? AND (b.owner=? OR b.id IN (SELECT board_id FROM board_members WHERE user_id=?))
        ORDER BY COALESCE(m.last_opened_at,b.updated_at) DESC`,
      )
        .bind(
          Number.MAX_SAFE_INTEGER,
          user.id,
          user.id,
          Date.now(),
          user.id,
          user.id,
        )
        .all();
      return Response.json(results);
    }
    const title = String(body.title ?? "")
      .trim()
      .slice(0, 90);
    if (!title) return failure("Give the board a name.");
    const id = crypto.randomUUID(),
      created = Date.now(),
      expires =
        body.temporary === true ? created + 7 * day : Number.MAX_SAFE_INTEGER;
    const inserted = await env.DB.prepare(
      `INSERT INTO boards(id,owner,title,created,expires,updated_at)
      SELECT ?,?,?,?,?,? WHERE (SELECT COUNT(*) FROM boards WHERE owner=? AND expires>?)<100`,
    )
      .bind(id, user.id, title, created, expires, created, user.id, created)
      .run();
    if (!inserted.meta.changes)
      return failure("Delete a board to stay within the 100-board limit.", 409);
    try {
      await env.ROOMS.getByName(id).initialize(
        { id, title, created, expires },
        actor,
        String(body.prompt ?? "").slice(0, 2000),
        String(body.tasks ?? "")
          .split("\n")
          .map((t) => t.trim())
          .filter(Boolean)
          .slice(0, 12),
      );
    } catch (error) {
      await env.DB.prepare("DELETE FROM boards WHERE id=?").bind(id).run();
      throw error;
    }
    return Response.json({ id });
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
  const board = await env.DB.prepare(
    "SELECT owner FROM boards JOIN user ON user.id=boards.owner WHERE boards.id=? AND expires>? AND user.emailVerified=1",
  )
    .bind(id, Date.now())
    .first<{ owner: string }>();
  if (!board) return failure("Board unavailable or expired.", 404);
  const room = env.ROOMS.getByName(id);
  const owner = board.owner === user.id;
  if (action === "join") {
    if (owner) return failure("You already own this board.", 409);
    const result = await room.redeem(body.code, name, user.id, board.owner);
    return result.error
      ? failure(result.error, 403)
      : Response.json({ ok: true });
  }
  if (action === "delete") {
    if (!owner) return failure("Owner access required.", 403);
    await room.erase();
    await env.DB.prepare("DELETE FROM boards WHERE id=?").bind(id).run();
    return Response.json({ ok: true });
  }
  // Only this Worker can supply the authenticated identity and ownership.
  const result = await room.fetch("https://room/" + action, {
    method: request.method,
    headers: {
      "X-Actor": encodeURIComponent(JSON.stringify({ ...actor, owner })),
      ...(action === "live" ? { Upgrade: "websocket" } : {}),
    },
    body: post ? JSON.stringify(body) : null,
  });
  if (action === "member" && !owner && result.ok) {
    const membership = await result.json<{ member: boolean }>();
    if (membership.member)
      await env.DB.prepare(
        "UPDATE board_members SET last_opened_at=? WHERE board_id=? AND user_id=?",
      )
        .bind(Date.now(), id, user.id)
        .run();
    return Response.json(membership);
  }
  return result;
}
