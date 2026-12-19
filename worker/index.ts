import {
  hash,
  listed,
  localDemo,
  sessionCookie,
  sessionDigest,
} from "./access";
import { hostAuth, manageHosts, ownerId } from "./hosts";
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
  HOST_KEY_HASH?: string;
  LOCAL_CODES?: string;
}
import { failure, readBody } from "./http";
import { sweepDirectory } from "./expiry";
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
  const auth = hostAuth(env);
  const joining = path.match(/^\/api\/boards\/([^/]+)\/join$/);
  if (path === "/api/auth/host" || joining) {
    if (!post) return failure("Unsupported method", 405);
    const ip = request.headers.get("CF-Connecting-IP") ?? "unknown";
    if (!(await env.AUTH_LIMIT.limit({ key: ip })).success)
      return failure("Too many attempts. Try again in a minute.", 429);
    if (!joining)
      return auth.handler(new Request(request, { body: JSON.stringify(body) }));
    const id = joining[1];
    if (!boardIdPattern.test(id) || !(await listed(env.DB, id)))
      return failure("Board unavailable or expired.", 404);
    // Only the browser receives the raw credential. The room stores its digest.
    const token = crypto.randomUUID();
    const result = await env.ROOMS.getByName(id).redeem(
      body.code,
      body.name,
      await hash(token),
    );
    if (result.error) return failure(result.error, 403);
    return Response.json(
      { ok: true },
      { headers: { "Set-Cookie": sessionCookie(env, token, id) } },
    );
  }
  if (path === "/api/auth/sign-out" && post)
    return auth.handler(new Request(request, { body: "{}" }));
  const session = await auth.api.getSession({ headers: request.headers });
  const user = session?.user;
  const admin = user?.id === ownerId;
  const host =
    user &&
    (admin ||
      (await env.DB.prepare("SELECT 1 FROM hosts WHERE user_id=?")
        .bind(user.id)
        .first()))
      ? user
      : null;
  if (path === "/api/me")
    return Response.json({
      local: localDemo(env),
      user: host ? { name: host.name, admin } : null,
    });
  if (path === "/api/hosts") {
    if (!admin) return failure("Owner access required.", 403);
    return manageHosts(env.DB, post ? body : undefined);
  }
  if (path === "/api/boards") {
    if (!host) return failure("Sign in as the host to manage boards.", 401);
    if (!post)
      return Response.json(
        (
          await env.DB.prepare(
            "SELECT id,title,created,expires FROM boards WHERE owner=? AND expires>? ORDER BY created DESC",
          )
            .bind(host.id, Date.now())
            .all()
        ).results,
      );
    const title = String(body.title ?? "")
      .trim()
      .slice(0, 90);
    if (!title) return failure("Give the board a name.");
    const id = crypto.randomUUID(),
      created = Date.now(),
      expires = created + 7 * day;
    const room = env.ROOMS.getByName(id);
    await room.initialize(
      { id, title, created, expires },
      {
        id: host.id,
        name: host.name,
        until: session!.session.expiresAt.getTime(),
      },
      String(body.prompt ?? "").slice(0, 2000),
      String(body.tasks ?? "")
        .split("\n")
        .map((t) => t.trim())
        .filter(Boolean)
        .slice(0, 12),
    );
    await env.DB.prepare("INSERT INTO boards VALUES(?,?,?,?,?)")
      .bind(id, host.id, title, created, expires)
      .run();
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
  const guest = await sessionDigest(request, env, id);
  if (!host && !guest) {
    if (action === "member") return Response.json({ member: false });
    return failure("Join the board first.", 401);
  }
  const identity = guest
    ? { id: guest, until: Date.now() + 7 * day }
    : { id: host!.id, until: session!.session.expiresAt.getTime() };
  if (!(await listed(env.DB, id)))
    return failure("Board unavailable or expired.", 404);
  // Rebuild the internal request so the browser cannot supply identity headers.
  return env.ROOMS.getByName(id).fetch("https://room/" + action, {
    method: request.method,
    headers: {
      "X-Actor": encodeURIComponent(JSON.stringify(identity)),
      ...(action === "live" ? { Upgrade: "websocket" } : {}),
    },
    body: post ? JSON.stringify(body) : null,
  });
}
