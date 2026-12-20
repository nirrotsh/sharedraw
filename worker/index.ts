import {
  listBoards,
  createBoard,
  claimBoards,
  removeBoard,
  retryBoardChanges,
  recordVisit,
} from "./boards";
import { displayName } from "./access";
import { authentication, googleEnabled, handleAuth } from "./auth";
import { failure, readBody } from "./http";
import { sweepDirectory } from "./expiry";
import { Room } from "./room";
import { boardIdPattern } from "../src/shared";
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
  const session = await authentication(env).api.getSession({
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
    });
  if (!user || !session) return failure("Sign in first.", 401);
  const actor = {
    id: user.id,
    name,
    until: session.session.expiresAt.getTime(),
  };
  if (post && path === "/api/claim") return claimBoards(env, body.key, actor);
  if (path === "/api/boards")
    return post ? createBoard(env, actor, body) : listBoards(env, user.id);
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
    "SELECT owner FROM boards JOIN user ON user.id=boards.owner WHERE boards.id=? AND lifecycle='active' AND expires>? AND user.emailVerified=1",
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
    return removeBoard(env, id, user.id);
  }
  // Only this Worker can supply the authenticated identity and ownership.
  const result = await room.fetch("https://room/" + action, {
    method: request.method,
    headers: {
      "X-Actor": encodeURIComponent(
        JSON.stringify({ id: actor.id, until: actor.until }),
      ),
      ...(action === "live" ? { Upgrade: "websocket" } : {}),
    },
    body: post ? JSON.stringify(body) : null,
  });
  if (action === "member" && !owner && result.ok && !body.lookupOnly) {
    const membership = await result.json<{ member: boolean }>();
    if (membership.member) ctx.waitUntil(recordVisit(env, id, user.id));
    return Response.json(membership);
  }
  return result;
}
