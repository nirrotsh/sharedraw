import type { Env } from "./index";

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

export async function legacyHost(env: Env, key: unknown) {
  if (typeof key !== "string" || !key.trim() || key.length > 128)
    return undefined;
  const digest = await hash(key.trim());
  const ownerHash = localDemo(env)
    ? await hash("local-demo")
    : env.HOST_KEY_HASH;
  const previous =
    digest === ownerHash
      ? "sharedraw-owner"
      : (
          await env.DB.prepare("SELECT user_id FROM hosts WHERE key_hash=?")
            .bind(digest)
            .first<{ user_id: string }>()
        )?.user_id;
  return previous;
}
