import { boardIdPattern } from "../src/shared.ts";
import { failure } from "./http.ts";
import type { Env } from "./index.ts";
export function approved(env: Pick<Env, "HOST_EMAILS">, email: string) {
  return (env.HOST_EMAILS ?? "")
    .toLowerCase()
    .split(",")
    .some((entry) => entry.trim() === email.toLowerCase());
}

export async function listed(db: D1Database, id: string) {
  return !!(await db
    .prepare("SELECT 1 FROM boards WHERE id=? AND expires>?")
    .bind(id, Date.now())
    .first());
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
        !(await listed(env.DB, id)) ||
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

// An atomic, shared reservation protects a recipient across IPs and locations.
// Charge failed deliveries too, so provider outages do not cause a retry storm.
export async function reserveDelivery(db:D1Database,email:string,secret:string,now:number){
 const raw=new TextEncoder().encode(secret+'\0otp\0'+email)
 const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',raw))
 const key=Array.from(digest,b=>b.toString(16).padStart(2,'0')).join('')
 const result=await db.prepare(`
 INSERT INTO otp_delivery VALUES (?1,?2,?2,1)
 ON CONFLICT(recipient) DO UPDATE SET
 window_start=CASE WHEN window_start <= ?3 THEN ?2 ELSE window_start END,
 last_send=?2,
 sends=CASE WHEN window_start <= ?3 THEN 1 ELSE sends+1 END
 WHERE last_send <= ?4 AND (window_start <= ?3 OR sends < 5)
 RETURNING sends`).bind(key,now,now-900000,now-60000).first()
 return result!==null
}
