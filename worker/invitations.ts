import { z } from "zod";
import { authentication, gmailScope } from "./auth";
import { failure } from "./http";
import type { Env } from "./index";

const address = z.email().max(254);
const message = z.strictObject({
  email: address,
  role: z.enum(["editor", "viewer"]),
  resend: z.uuid().optional(),
});
export const decision = z.strictObject({ id: z.uuid(), accept: z.boolean() });

type User = { id: string; email: string };
async function account(env: Env, user: User) {
  return env.DB.prepare(
    "SELECT id,idToken,scope,refreshToken IS NOT NULL AS offline FROM account WHERE userId=? AND providerId='google'",
  )
    .bind(user.id)
    .first<{
      id: string;
      idToken: string;
      scope: string | null;
      offline: number;
    }>();
}

// Only trust the identity stored by Better Auth after the Google callback.
// Other Google account addresses need the proof sent to the mailbox.
export async function hosted(env: Env, user: User) {
  const google = await account(env, user);
  try {
    const data = google!.idToken
      .split(".")[1]
      .replace(/-/g, "+")
      .replace(/_/g, "/");
    const claims = JSON.parse(atob(data));
    return (
      claims.email_verified === true &&
      claims.email.toLowerCase() === user.email &&
      (!!claims.hd || user.email.endsWith("@gmail.com"))
    );
  } catch {
    return false;
  }
}
async function connected(env: Env, user: User) {
  const google = await account(env, user);
  return google?.offline && google.scope?.split(",").includes(gmailScope)
    ? google.id
    : undefined;
}
export async function sharing(
  env: Env,
  user: User,
  path: string,
  post: boolean,
  body: Record<string, unknown>,
) {
  const db = env.DB;
  if (!post && path === "/api/invitations") {
    if (!(await hosted(env, user))) return Response.json([]);
    const { results } = await db
      .prepare(
        `SELECT i.id,i.board,i.role,i.expires-?1 AS expiresInMs,u.name AS sender FROM invitations i
      JOIN boards b ON b.id=i.board JOIN user u ON u.id=b.owner WHERE i.email=?2 AND i.expires>?1 AND b.lifecycle='active' AND b.expires>?1 ORDER BY i.expires DESC`,
      )
      .bind(Date.now(), user.email)
      .all();
    return Response.json(results);
  }
  if (!post && path === "/api/sharing") {
    const { results } = await db
      .prepare(
        "SELECT email FROM recent_interviewers WHERE owner=? ORDER BY accepted DESC LIMIT 20",
      )
      .bind(user.id)
      .all<{ email: string }>();
    return Response.json({
      email: user.email,
      connected: !!(await connected(env, user)),
      recent: results.map((r) => r.email),
    });
  }
  if (post && path === "/api/forget" && typeof body.email === "string") {
    await db
      .prepare("DELETE FROM recent_interviewers WHERE owner=? AND email=?")
      .bind(user.id, body.email)
      .run();
    return Response.json({ ok: true });
  }
  if (post && path === "/api/disconnect") {
    await db
      .prepare(
        "UPDATE account SET accessToken=NULL,refreshToken=NULL,scope=NULL WHERE userId=? AND providerId='google'",
      )
      .bind(user.id)
      .run();
    return Response.json({ ok: true });
  }
  return failure("Invalid request.");
}

export async function mail(
  env: Env,
  user: User,
  id: string,
  body: Record<string, unknown>,
  headers: Headers,
) {
  const input = message.safeParse(body);
  if (!input.success) return failure("Enter a valid email address and role.");
  const { role, resend } = input.data,
    email = input.data.email.toLowerCase();
  if (
    email === user.email ||
    (await env.DB.prepare(
      "SELECT 1 FROM board_members m JOIN user u ON m.user_id=u.id WHERE m.board_id=? AND u.email=?",
    )
      .bind(id, email)
      .first())
  )
    return failure("Already has access.");
  const accountId = await connected(env, user);
  if (!address.safeParse(user.email).success || !accountId)
    return failure("Connect Gmail before sending.");
  if (!(await env.AUTH_LIMIT.limit({ key: "mail:" + user.id })).success)
    return failure("Too many invitations. Try again in a minute.", 429);
  const tokens = await authentication(env)
    .api.getAccessToken({ headers, body: { accountId } })
    .catch(() => null);
  if (!tokens?.accessToken) return failure("Reconnect Gmail and try again.");
  const invite = await env.ROOMS.getByName(id).emailInvite(
    user.id,
    email,
    role,
    resend,
  );
  if (!invite.code) return failure(invite.error || "Could not invite.");
  const link = env.APP_ORIGIN + "/board/" + id + "?invitation=" + invite.id;
  const raw = btoa(
    [
      "From: " + user.email,
      "To: " + email,
      "Subject: Join my ShareDraw interview",
      "Content-Type: text/plain; charset=us-ascii",
      "",
      "Sign in with " + email + " to review my invitation:",
      link,
      "",
      "Or select Join shared board and enter these details:",
      "Board ID: " + id,
      "Access key: " + invite.code,
      "",
      "This invitation expires in 24 hours or when the interview ends, whichever comes first.",
    ].join("\r\n"),
  )
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
  const sent = await fetch(
    "https://gmail.googleapis.com/gmail/v1/users/me/messages/send",
    {
      method: "POST",
      headers: {
        Authorization: "Bearer " + tokens.accessToken,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ raw }),
    },
  ).catch(() => null);
  if (!sent?.ok)
    return failure(
      "Invitation pending. Gmail delivery unconfirmed. Check Gmail permissions and resend.",
      502,
    );
  return Response.json({ ok: true });
}
