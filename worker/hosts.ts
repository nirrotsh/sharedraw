import { betterAuth } from "better-auth";
import { createAuthEndpoint } from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";
import { z } from "zod";
import type { Env } from "./index";
import { hash, localDemo, displayName } from "./access";
import { failure } from "./http";

export const ownerId = "sharedraw-owner";

// Host keys are generated credentials. The synthetic address is only an
// internal identifier for Better Auth. There is no email sign-in endpoint.
function userRecord(db: D1Database, id: string, name: string) {
  return db
    .prepare(
      "INSERT INTO user(id,name,email,emailVerified,createdAt,updatedAt) VALUES(?,?,?,0,?,?) ON CONFLICT(id) DO NOTHING",
    )
    .bind(id, name, id + "@hosts.invalid", Date.now(), Date.now());
}

export function hostAuth(env: Env) {
  return betterAuth({
    database: env.DB,
    baseURL: env.APP_ORIGIN,
    secret: env.BETTER_AUTH_SECRET,
    advanced: { ipAddress: { ipAddressHeaders: ["cf-connecting-ip"] } },
    session: { disableSessionRefresh: true },
    plugins: [
      {
        id: "host-key",
        endpoints: {
          signInHost: createAuthEndpoint(
            "/host",
            {
              method: "POST",
              body: z.object({ key: z.string().trim().min(1).max(128) }),
            },
            async (ctx) => {
              const digest = await hash(ctx.body.key);
              const ownerHash = localDemo(env)
                ? await hash("local-demo")
                : env.HOST_KEY_HASH;
              const db = env.DB;
              let id: string | undefined;
              if (ownerHash && digest === ownerHash) {
                await userRecord(db, ownerId, "Owner").run();
                id = ownerId;
              } else {
                id = (
                  await db
                    .prepare("SELECT user_id FROM hosts WHERE key_hash=?")
                    .bind(digest)
                    .first<{ user_id: string }>()
                )?.user_id;
              }
              const adapter = ctx.context.internalAdapter;
              const user = id && (await adapter.findUserById(id));
              if (!user)
                throw ctx.error("FORBIDDEN", {
                  message: "Check your host key.",
                });
              const session = await adapter.createSession(user.id);
              // A key may have been rotated while the session was being created.
              if (
                user.id !== ownerId &&
                !(await db
                  .prepare("SELECT 1 FROM hosts WHERE user_id=? AND key_hash=?")
                  .bind(user.id, digest)
                  .first())
              ) {
                await adapter.deleteSession(session.token);
                throw ctx.error("FORBIDDEN", {
                  message: "Check your host key.",
                });
              }
              await setSessionCookie(ctx, { session, user });
              return ctx.json({ ok: true });
            },
          ),
        },
      },
    ],
  });
}

export async function manageHosts(
  db: D1Database,
  body?: Record<string, unknown>,
) {
  if (!body) {
    const { results } = await db
      .prepare(
        "SELECT user_id AS id,name FROM hosts ORDER BY name COLLATE NOCASE",
      )
      .all();
    return Response.json(results);
  }
  const key = crypto.randomUUID();
  const digest = await hash(key);
  if (body.action === "add") {
    const name = displayName(body.name);
    if (!name || name.toLowerCase() === "owner")
      return failure("Choose another name, up to 40 characters.");
    const id = crypto.randomUUID();
    try {
      await db.batch([
        userRecord(db, id, name),
        db
          .prepare("INSERT INTO hosts(user_id,key_hash,name) VALUES(?,?,?)")
          .bind(id, digest, name),
      ]);
    } catch (error) {
      if (String(error).includes("UNIQUE constraint failed: hosts.name"))
        return failure("That host name is taken.", 409);
      throw error;
    }
    return Response.json({ key, name });
  }
  const id = body.id;
  if (typeof id !== "string" || id === ownerId) return failure("Invalid host.");
  if (body.action === "revoke") {
    // Foreign keys remove the host registration and all Better Auth sessions.
    await db
      .prepare(
        "DELETE FROM user WHERE id IN (SELECT user_id FROM hosts WHERE user_id=?)",
      )
      .bind(id)
      .run();
    return Response.json({ ok: true });
  }
  if (body.action !== "rotate") return failure("Invalid action.");
  const [updated] = await db.batch([
    db
      .prepare("UPDATE hosts SET key_hash=? WHERE user_id=? RETURNING name")
      .bind(digest, id),
    db
      .prepare(
        "DELETE FROM session WHERE userId=? AND EXISTS(SELECT 1 FROM hosts WHERE user_id=?)",
      )
      .bind(id, id),
  ]);
  if (!updated.results.length) return failure("Host unavailable.", 404);
  return Response.json({
    key,
    name: (updated.results[0] as { name: string }).name,
  });
}
