import { boardIdPattern } from "../src/shared.ts";
import { failure } from "./http.ts";
import type { Env } from "./index.ts";
export function approved(env: Pick<Env, "HOST_EMAILS">, email: string) {
  return (env.HOST_EMAILS ?? "")
    .toLowerCase()
    .split(",")
    .some((entry) => entry.trim() === email.toLowerCase());
}

// Local codes are a loopback-only fixture. Production checks eligibility before
// generating a code, including for a member returning via a clean board URL.
export async function authorizeEmail(
  env: Pick<Env, "HOST_EMAILS" | "AUTH_LIMIT" | "ROOMS" | "DB">,
  local: boolean,
  ip: string,
  body: Record<string, unknown>,
) {
  if (
    typeof body.email !== "string" ||
    !body.email.trim() ||
    body.email.length > 254
  )
    return failure("Invalid email.");
  const email = body.email.trim().toLowerCase();
  if (!local) {
    const { success } = await env.AUTH_LIMIT.limit({ key: ip });
    if (!success) return failure("Please wait before trying again.", 429);
    if (!approved(env, email)) {
      const id = body.boardId;
      if (
        typeof id !== "string" ||
        !boardIdPattern.test(id) ||
        !(await env.DB.prepare("SELECT 1 FROM boards WHERE id=? AND expires>?")
          .bind(id, Date.now())
          .first()) ||
        !(await env.ROOMS.getByName(id).maySignIn(
          email,
          typeof body.invite === "string" ? body.invite : "",
        ))
      ) {
        return failure(
          "Use your invitation or a saved board link with the correct email.",
          403,
        );
      }
    }
  }
  return email;
}
