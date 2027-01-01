import { generateKeyPairSync, sign } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";

export function mockGoogle(messages = []) {
  // Exercise the real OAuth state, callback, ID token and session machinery
  // with a local provider key and no network or Google credentials.
  const { publicKey, privateKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
  });

  const grants = new Set(),
    sendTokens = new Set();
  const encode = (value) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  return async (request) => {
    if (
      request.url ===
      "https://gmail.googleapis.com/gmail/v1/users/me/messages/send"
    ) {
      if (!sendTokens.has(request.headers.get("Authorization")))
        return new Response(null, { status: 401 });
      const mail = Buffer.from(
        (await request.json()).raw,
        "base64url",
      ).toString();
      messages.push(mail);
      return mail.includes("To: fail@")
        ? new Response(null, { status: 403 })
        : Response.json({ id: "sent" });
    }
    if (request.url === "https://www.googleapis.com/oauth2/v3/certs")
      return Response.json({
        keys: [{ ...publicKey.export({ format: "jwk" }), kid: "test" }],
      });
    if (request.url === "https://oauth2.googleapis.com/token") {
      const code = new URLSearchParams(await request.text()).get("code");
      const identity = JSON.parse(code);
      // Google carries prior grants into a new token only with incremental authorization.
      if (identity.gmail) grants.add(identity.sub);
      const canSend =
        identity.gmail || (identity.includeGranted && grants.has(identity.sub));
      const token = crypto.randomUUID();
      if (canSend) sendTokens.add("Bearer " + token);
      const now = Math.floor(Date.now() / 1000);
      const payload =
        encode({ alg: "RS256", kid: "test" }) +
        "." +
        encode({
          ...identity,
          aud: "google-test",
          iss: "https://accounts.google.com",
          iat: now,
          exp: now + 600,
          email_verified: identity.email_verified ?? true,
        });
      const signature = sign(
        "RSA-SHA256",
        Buffer.from(payload),
        privateKey,
      ).toString("base64url");
      return Response.json({
        access_token: token,
        scope: canSend
          ? "openid email https://www.googleapis.com/auth/gmail.send"
          : "openid email",
        ...(identity.gmail ? { refresh_token: "offline" } : {}),
        token_type: "Bearer",
        expires_in: 600,
        id_token: payload + "." + signature,
      });
    }
    throw new Error(
      "Unexpected outbound request: " + new URL(request.url).origin,
    );
  };
}

export async function migrate(mf) {
  const db = await mf.getD1Database("DB");
  for (const file of readdirSync("migrations").sort()) {
    for (const statement of readFileSync("migrations/" + file, "utf8")
      .split(";")
      .filter((s) => s.trim()))
      await db.prepare(statement).run();
  }
  return db;
}
