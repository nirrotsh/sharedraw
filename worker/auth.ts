import { betterAuth } from "better-auth";
import { failure } from "./http";
import type { Env } from "./index";

export const googleEnabled = (env: Env) =>
  !!(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);

export function authentication(env: Env) {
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
    onAPIError: { errorURL: env.APP_ORIGIN + "/" },
  });
}

export async function handleAuth(
  request: Request,
  env: Env,
  path: string,
  body: Record<string, unknown>,
) {
  const post = request.method === "POST";
  if (
    post
      ? path !== "sign-in/social" && path !== "sign-out"
      : path !== "callback/google"
  )
    return failure("Not found", 404);
  if (path !== "sign-out" && !googleEnabled(env))
    return failure("Google sign-in is not configured.", 503);

  // The browser can only start the Google redirect flow or sign out.
  const data =
    path === "sign-in/social"
      ? {
          provider: "google",
          callbackURL: body.callbackURL,
          disableRedirect: true,
        }
      : {};
  return authentication(env).handler(
    post ? new Request(request, { body: JSON.stringify(data) }) : request,
  );
}
