import { betterAuth } from "better-auth";
import { displayName, localDemo } from "./access";
import { failure } from "./http";
import type { Env } from "./index";

export const googleEnabled = (env: Env) =>
  !!(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
export const emailEnabled = (env: Env) =>
  localDemo(env) || !!(env.RESEND_API_KEY && env.MAIL_FROM);

async function send(env: Env, email: string, subject: string, url: string) {
  const now = Date.now();
  const result = await env.DB.prepare(
    `INSERT INTO otp_delivery VALUES(?,?,?,1)
    ON CONFLICT(recipient) DO UPDATE SET last_send=excluded.last_send,
    sends=CASE WHEN window_start<=? THEN 1 ELSE sends+1 END,
    window_start=CASE WHEN window_start<=? THEN excluded.window_start ELSE window_start END
    WHERE sends<5 OR window_start<=?`,
  )
    .bind(
      email.toLowerCase(),
      now,
      now,
      now - 900000,
      now - 900000,
      now - 900000,
    )
    .run();
  if (!result.meta.changes) return;
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + env.RESEND_API_KEY,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: env.MAIL_FROM,
      to: [email],
      subject,
      text: subject + "\n\n" + url,
    }),
  });
  if (!res.ok) throw Error("Email delivery failed");
}

export function authentication(env: Env, preview?: (link: string) => void) {
  const deliver = (email: string, subject: string, url: string) =>
    localDemo(env)
      ? Promise.resolve(preview?.(url))
      : send(env, email, subject, url);
  return betterAuth({
    database: env.DB,
    baseURL: env.APP_ORIGIN,
    secret: env.BETTER_AUTH_SECRET,
    advanced: { ipAddress: { ipAddressHeaders: ["cf-connecting-ip"] } },
    session: { disableSessionRefresh: true },
    account: {
      encryptOAuthTokens: true,
      accountLinking: { disableImplicitLinking: true },
    },
    socialProviders: googleEnabled(env)
      ? {
          google: {
            clientId: env.GOOGLE_CLIENT_ID!,
            clientSecret: env.GOOGLE_CLIENT_SECRET!,
            requireEmailVerification: true,
          },
        }
      : {},
    emailAndPassword: {
      enabled: emailEnabled(env),
      requireEmailVerification: true,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: ({ user, url }) =>
        deliver(user.email, "Reset your ShareDraw password", url),
    },
    emailVerification: {
      sendOnSignIn: true,
      sendVerificationEmail: ({ user, url }) =>
        deliver(user.email, "Verify your ShareDraw email", url),
    },
    onAPIError: { errorURL: env.APP_ORIGIN + "/" },
  });
}

const posts = new Set([
  "sign-up/email",
  "sign-in/email",
  "sign-in/social",
  "link-social",
  "sign-out",
  "request-password-reset",
  "reset-password",
]);
export async function handleAuth(
  request: Request,
  env: Env,
  path: string,
  body: Record<string, unknown>,
) {
  const post = request.method === "POST";
  if (
    post
      ? !posts.has(path)
      : !/^(callback\/google|verify-email|reset-password\/[a-zA-Z0-9_-]+)$/.test(
          path,
        )
  )
    return failure("Not found", 404);
  if (
    !emailEnabled(env) &&
    (path.endsWith("/email") ||
      path.includes("reset-password") ||
      path === "verify-email")
  )
    return failure("Email sign-in is not configured.", 503);
  if (
    typeof body.email === "string" &&
    body.email.trim().toLowerCase().endsWith("@hosts.invalid")
  )
    return failure("Use a real email address.");
  if (path === "sign-up/email") {
    const name = displayName(body.name);
    if (!name) return failure("Enter a name of up to 40 characters.");
    body.name = name;
  }
  if (path === "sign-in/social" || path === "link-social") {
    if (!googleEnabled(env))
      return failure("Google sign-in is not configured.", 503);
    body = {
      provider: "google",
      callbackURL: body.callbackURL,
      disableRedirect: true,
    };
  }
  let preview: string | undefined;
  const auth = authentication(env, (link) => {
    preview = link;
  });
  const response = await auth.handler(
    post ? new Request(request, { body: JSON.stringify(body) }) : request,
  );
  if (preview && localDemo(env)) {
    const headers = new Headers(response.headers);
    headers.set("X-Local-Mail", preview);
    return new Response(response.body, { status: response.status, headers });
  }
  return response;
}
