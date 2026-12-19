import type { Env } from "./index";
import { day } from "../src/shared.ts";

export async function hash(value: string) {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}

export function inviteCode() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
}

export function normalizeCode(value: unknown) {
  return typeof value === "string"
    ? value.replace(/[\s-]/g, "").toUpperCase()
    : "";
}

export function displayName(value: unknown) {
  if (typeof value !== "string") return "";
  const name = value.trim().normalize("NFC");
  return name.length <= 40 && !/[\p{Cc}\p{Cf}]/u.test(name) ? name : "";
}

export function localDemo(env: Env) {
  return (
    env.LOCAL_CODES === "true" && env.APP_ORIGIN === "http://127.0.0.1:8787"
  );
}

function cookieName(env: Env, board: string) {
  return (localDemo(env) ? "" : "__Host-") + "sharedraw-" + board;
}

export function sessionCookie(env: Env, token: string, board: string) {
  return [
    cookieName(env, board) + "=" + token,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    "Max-Age=" + (token ? (7 * day) / 1000 : 0),
    ...(localDemo(env) ? [] : ["Secure"]),
  ].join("; ");
}

export async function sessionDigest(request: Request, env: Env, board: string) {
  const prefix = cookieName(env, board) + "=";
  const token = request.headers
    .get("Cookie")
    ?.split(/;\s*/)
    .find((item) => item.startsWith(prefix))
    ?.slice(prefix.length);
  return token && /^[a-f0-9-]{36}$/.test(token) ? hash(token) : undefined;
}

export async function listed(db: D1Database, id: string) {
  return !!(await db
    .prepare(
      "SELECT 1 FROM boards b JOIN user u ON b.owner=u.id WHERE b.id=? AND b.expires>?",
    )
    .bind(id, Date.now())
    .first());
}
