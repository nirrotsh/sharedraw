import { betterAuth } from "better-auth";
import { emailOTP } from "better-auth/plugins/email-otp";
import { Room } from "./room";
import { day } from "../src/shared";
export { Room };
export interface Env {
  ASSETS: Fetcher;
  DB: D1Database;
  ROOMS: DurableObjectNamespace<Room>;
  APP_ORIGIN: string;
  HOST_EMAILS: string;
  BETTER_AUTH_SECRET: string;
  LOCAL_CODES?: string;
  RESEND_API_KEY?: string;
  EMAIL_FROM?: string;
}
export const failure = (error: string, status = 400) =>
  Response.json({ error }, { status });
const authPaths = [
  "/api/auth/sign-in/email-otp",
  "/api/auth/email-otp/send-verification-otp",
  "/api/auth/sign-out",
];
export default {
  async fetch(request: Request, env: Env) {
    const url = new URL(request.url),
      path = url.pathname,
      post = request.method === "POST";
    if (!path.startsWith("/api/")) return env.ASSETS.fetch(request);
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
    if (
      post &&
      (!request.headers.get("Content-Type")?.startsWith("application/json") ||
        Number(request.headers.get("Content-Length")) > 16384)
    )
      return failure("Invalid request");
    const local =
      env.LOCAL_CODES === "true" && url.origin === "http://127.0.0.1:8787";
    let code: string | undefined;
    const auth = betterAuth({
      database: env.DB,
      baseURL: env.APP_ORIGIN,
      secret: env.BETTER_AUTH_SECRET,
      advanced: { ipAddress: { ipAddressHeaders: ["cf-connecting-ip"] } },
      rateLimit: { enabled: !local, storage: "database" },
      plugins: [
        emailOTP({
          storeOTP: "hashed",
          async sendVerificationOTP({ email, otp, type }) {
            if (type !== "sign-in") throw Error("Invalid flow");
            if (local) {
              code = otp;
              return;
            }
            if (!env.RESEND_API_KEY || !env.EMAIL_FROM)
              throw Error("Missing mail configuration");
            const result = await fetch("https://api.resend.com/emails", {
              method: "POST",
              headers: {
                Authorization: "Bearer " + env.RESEND_API_KEY,
                "Content-Type": "application/json",
              },
              body: JSON.stringify({
                from: env.EMAIL_FROM,
                to: [email],
                subject: "Your ShareDraw sign-in code",
                text:
                  "Use " +
                  otp +
                  " to sign in to ShareDraw. This code expires in five minutes.",
              }),
            });
            if (!result.ok) throw Error("Email delivery failed");
          },
        }),
      ],
    });
    if (authPaths.includes(path) && post) {
      const res = await auth.handler(request);
      return local && code && res.ok ? Response.json({ code }) : res;
    }
    const session = await auth.api.getSession({ headers: request.headers });
    const user = session?.user;
    const host =
      !!user &&
      env.HOST_EMAILS?.toLowerCase()
        .split(",")
        .map((s) => s.trim())
        .includes(user.email.toLowerCase());
    if (path === "/api/me")
      return Response.json(
        {
          local,
          user: user?.emailVerified ? { email: user.email, host } : null,
        },
        { headers: { "Cache-Control": "no-store" } },
      );
    if (!user?.emailVerified) return failure("Sign in again.", 401);
    const body = post
      ? await request.json<Record<string, unknown>>().catch(() => null)
      : {};
    if (!body || typeof body !== "object") return failure("Invalid request");
    const identity = {
      id: user.id,
      email: user.email.toLowerCase(),
      until: session!.session.expiresAt.getTime(),
    };
    if (path === "/api/boards") {
      if (!host)
        return failure("Only approved interviewers can create boards.", 403);
      if (!post)
        return Response.json(
          (
            await env.DB.prepare(
              "SELECT id,title,created,expires FROM boards WHERE owner=? AND expires>? ORDER BY created DESC",
            )
              .bind(user.id, Date.now())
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
        identity,
        String(body.prompt ?? "").slice(0, 2000),
        String(body.tasks ?? "")
          .split("\n")
          .map((t) => t.trim())
          .filter(Boolean)
          .slice(0, 12),
      );
      await env.DB.prepare("INSERT INTO boards VALUES(?,?,?,?,?)")
        .bind(id, user.id, title, created, expires)
        .run();
      return Response.json({ id });
    }
    const match = path.match(/^\/api\/boards\/([a-f0-9-]{36})\/([a-z]+)$/);
    if (!match) return failure("Not found", 404);
    const [, id, action] = match;
    if ((action === "live" || action === "people") === post)
      return failure("Unsupported method", 405);
    if (
      action === "live" &&
      request.headers.get("Upgrade")?.toLowerCase() !== "websocket"
    )
      return failure("Missing upgrade", 426);
    // Rebuild the internal request so the browser cannot supply identity headers.
    return env.ROOMS.getByName(id).fetch("https://room/" + action, {
      method: request.method,
      headers: {
        "X-Actor": JSON.stringify(identity),
        ...(action === "live" ? { Upgrade: "websocket" } : {}),
      },
      body: post ? JSON.stringify(body) : null,
    });
  },
} satisfies ExportedHandler<Env>;
