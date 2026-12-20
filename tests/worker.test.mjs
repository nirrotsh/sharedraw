import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import {
  createHash,
  randomBytes,
  generateKeyPairSync,
  sign,
} from "node:crypto";

// The harness is loaded only into an isolated Miniflare instance. It invokes
// the actual alarm and scheduled handlers, with no test routes in the bundle.
const harness = `
import worker, {Room} from "./index.js";
export class LocalRoom extends Room {
 async expireInvitation(){
   this.ctx.storage.sql.exec("UPDATE meta SET value=json_set(value,'$.grants[1].expires',0)")
 }
 async exerciseExpiry(){
   const now=Date.now()
   await this.initialize({id:"old",title:"Private",created:now,expires:now+60000},{id:"test",name:"Test"},"interview",[])
   const storage=this.ctx.storage
   storage.sql.exec("UPDATE meta SET value=json_set(value,'$.board.expires',0)")
   const remove=storage.deleteAll.bind(storage)
   let failed=false
   storage.deleteAll=async()=>{throw Error("simulated failure")}
   try{await this.alarm()}catch(e){failed=e.message==="simulated failure"}
   storage.deleteAll=remove
   await this.alarm()
   const exists=storage.sql.exec("SELECT name FROM sqlite_master WHERE name='meta'").toArray().length
   return {failed,exists}
 }
}
export default {
 async fetch(request,env){
 const path=new URL(request.url).pathname
 if(path==='/test-legacy'){
   const now=Date.now(),id=crypto.randomUUID(),owner="sharedraw-owner"
   await env.DB.prepare("INSERT INTO user(id,email,name,emailVerified,createdAt,updatedAt) VALUES(?,?,?,0,?,?)").bind(owner,"admin@hosts.invalid","Owner",now,now).run()
   await env.DB.prepare("INSERT INTO boards(id,owner,title,created,expires) VALUES(?,?,?,?,?)").bind(id,owner,"Legacy",now,now+60000).run()
   await env.ROOMS.getByName(id).initialize({id,title:"Legacy",created:now,expires:now+60000},{id:owner,name:"Owner"},"keep",[])
   return Response.json({id})
 }
 if(path==='/test-invitation'){
   await env.ROOMS.getByName(new URL(request.url).searchParams.get("id")).expireInvitation()
   return new Response("done")
 }
 if(path==='/test-expire')return Response.json(await env.ROOMS.getByName('old').exerciseExpiry())
 if(path==='/test-sweep'){await worker.scheduled({},env);return new Response("done")}
 return worker.fetch(request,env)
 }
}
`;
test("verified accounts, board permissions and room cleanup", async (t) => {
  const origin = "https://board.example.com";
  const key = randomBytes(32).toString("hex");
  const mail = [];
  // Exercise the real OAuth state, callback, ID token and session machinery
  // with a local provider key and no network or Google credentials.
  const { publicKey, privateKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
  });
  let identity;
  const encode = (value) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      outboundService: async (request) => {
        if (request.url === "https://www.googleapis.com/oauth2/v3/certs")
          return Response.json({
            keys: [{ ...publicKey.export({ format: "jwk" }), kid: "test" }],
          });
        if (request.url === "https://oauth2.googleapis.com/token") {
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
              email_verified: true,
            });
          const signature = sign(
            "RSA-SHA256",
            Buffer.from(payload),
            privateKey,
          ).toString("base64url");
          return Response.json({
            access_token: "mock",
            token_type: "Bearer",
            expires_in: 600,
            id_token: payload + "." + signature,
          });
        }
        assert.equal(request.url, "https://api.resend.com/emails");
        mail.push(await request.json());
        return Response.json({ id: "sent" });
      },
      modules: [
        { type: "ESModule", path: "harness.js", contents: harness },
        {
          type: "ESModule",
          path: "index.js",
          contents: readFileSync(".wrangler/bundle/index.js", "utf8"),
        },
      ],
      compatibilityDate: "2026-06-01",
      compatibilityFlags: ["nodejs_compat"],
      bindings: {
        APP_ORIGIN: origin,
        RESEND_API_KEY: "testing",
        MAIL_FROM: "team@example.com",
        GOOGLE_CLIENT_ID: "google-test",
        GOOGLE_CLIENT_SECRET: "test-secret",
        HOST_KEY_HASH: createHash("sha256").update(key).digest("hex"),
        BETTER_AUTH_SECRET: randomBytes(32).toString("hex"),
      },
      d1Databases: ["DB"],
      durableObjects: { ROOMS: { className: "LocalRoom", useSQLite: true } },
      ratelimits: {
        AUTH_LIMIT: { namespace_id: "8317", simple: { limit: 30, period: 60 } },
      },
    }),
  );
  t.after(() => mf.dispose());
  const db = await mf.getD1Database("DB");
  for (const file of readdirSync("migrations").sort()) {
    for (const statement of readFileSync("migrations/" + file, "utf8")
      .split(";")
      .filter((s) => s.trim()))
      await db.prepare(statement).run();
  }
  const post = (path, body, cookie = "", source = origin) =>
    mf.dispatchFetch(origin + "/api/" + path, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: source,
        Cookie: cookie,
        "CF-Connecting-IP": "192.0.2.1",
      },
      body: JSON.stringify(body),
    });
  const get = (path, cookie = "") =>
    mf.dispatchFetch(origin + "/api/" + path, { headers: { Cookie: cookie } });
  const register = async (name) => {
    const details = {
      name,
      email: name + "@example.com",
      password: "signed-in-password",
    };
    const signup = await post("auth/sign-up/email", {
      ...details,
      callbackURL: "/",
    });
    assert.equal(signup.status, 200, await signup.text());
    assert.equal(signup.headers.get("X-Local-Mail"), null);
    assert.equal((await post("auth/sign-in/email", details)).status, 403);
    const link = mail.at(-1).text.split("\n").at(-1);
    assert.equal(
      (await mf.dispatchFetch(link, { redirect: "manual" })).status,
      302,
    );
    const login = await post("auth/sign-in/email", details);
    assert.equal(login.status, 200, await login.text());
    const cookie = login.headers.get("set-cookie");
    assert.match(cookie, /HttpOnly/i);
    assert.match(cookie, /Secure/i);
    return cookie.split(";")[0];
  };
  const owner = await register("Nir");
  assert.equal((await (await get("me", owner)).json()).user.name, "Nir");
  assert.equal(
    (await post("auth/sign-in/email", {}, "", "https://other.example.com"))
      .status,
    403,
  );
  const cookies = (response) =>
    response.headers
      .getSetCookie()
      .map((c) => c.split(";")[0])
      .join("; ");
  const google = async (email, cookie = "") => {
    const start = await post(
      cookie ? "auth/link-social" : "auth/sign-in/social",
      { callbackURL: "/board/return" },
      cookie,
    );
    const url = new URL((await start.json()).url);
    assert.equal(url.hostname, "accounts.google.com");
    identity = {
      sub: email,
      email,
      name: "Google user",
      nonce: url.searchParams.get("nonce"),
    };
    const callback = new URL(url.searchParams.get("redirect_uri"));
    callback.searchParams.set("state", url.searchParams.get("state"));
    callback.searchParams.set("code", "mock-code");
    const response = await mf.dispatchFetch(callback.href, {
      redirect: "manual",
      headers: { Cookie: [cookie, cookies(start)].filter(Boolean).join("; ") },
    });
    assert.equal(response.status, 302);
    assert.equal(
      new URL(response.headers.get("location"), origin).pathname,
      "/board/return",
      response.headers.get("location"),
    );
    return cookies(response);
  };
  const first = await google("new@example.com");
  assert.equal(
    (await (await get("me", first)).json()).user.name,
    "Google user",
  );
  await google("nir@example.com", owner);
  const returning = await google("nir@example.com");
  assert.equal((await (await get("me", returning)).json()).user.name, "Nir");
  const editor = await register("Alex");
  const boards = async (cookie) => (await get("boards", cookie)).json();
  const { id } = await (
    await post("boards", { title: "Private" }, owner)
  ).json();
  assert.ok(id);
  assert.equal((await boards(owner))[0].expires, null);
  const path = "boards/" + id + "/";
  const invite = await (
    await post(path + "invite", { role: "editor" }, owner)
  ).json();
  assert.equal((await post(path + "join", invite)).status, 401);
  assert.equal((await post(path + "join", invite, editor)).status, 200);
  assert.equal((await boards(editor))[0].role, "editor");
  assert.equal((await post(path + "delete", {}, editor)).status, 403);
  assert.equal(
    (await post(path + "access", { id: invite.id, role: "viewer" }, owner))
      .status,
    200,
  );
  assert.equal((await boards(editor))[0].role, "viewer");
  assert.equal(
    (await post(path + "access", { id: invite.id, role: "remove" }, owner))
      .status,
    200,
  );
  assert.deepEqual(await boards(editor), []);
  assert.equal((await post(path + "delete", {}, owner)).status, 200);
  assert.deepEqual(await boards(owner), []);
  assert.equal((await post(path + "member", {}, owner)).status, 404);
  const temporary = await (
    await post("boards", { title: "Interview", temporary: true }, owner)
  ).json();
  const [entry] = await boards(owner);
  assert.equal(entry.expires - entry.created, 7 * 86400000);
  const shortPath = "boards/" + temporary.id + "/";
  const unused = await (
    await post(shortPath + "invite", { role: "viewer" }, owner)
  ).json();
  await mf.dispatchFetch(origin + "/test-invitation?id=" + temporary.id);
  assert.equal((await post(shortPath + "join", unused, editor)).status, 403);
  const fresh = await (
    await post(shortPath + "invite", { role: "viewer" }, owner)
  ).json();
  assert.equal((await post(shortPath + "join", fresh, editor)).status, 200);
  assert.equal((await post(shortPath + "end", {}, owner)).status, 200);
  assert.deepEqual(await boards(editor), []);
  assert.equal((await post(shortPath + "delete", {}, owner)).status, 200);
  const legacy = await (await mf.dispatchFetch(origin + "/test-legacy")).json();
  assert.equal((await post("claim", { key: "bad" }, owner)).status, 403);
  assert.equal((await post("claim", { key }, owner)).status, 200);
  assert.equal((await boards(owner))[0].id, legacy.id);
  assert.equal((await post("claim", { key }, editor)).status, 403);
  const people = await (
    await get("boards/" + legacy.id + "/people", owner)
  ).json();
  assert.equal(people.people[0].name, "Nir");
  await db.prepare("INSERT INTO otp_delivery VALUES('old',0,0,1)").run();
  await db.prepare("DELETE FROM boards").run();
  await db
    .prepare(
      "INSERT INTO boards(id,owner,title,created,expires) VALUES('old','host','old',0,1),('active','host','new',0,9999999999999)",
    )
    .run();
  assert.deepEqual(
    await (await mf.dispatchFetch(origin + "/test-expire")).json(),
    { failed: true, exists: 0 },
  );
  assert.equal((await mf.dispatchFetch(origin + "/test-sweep")).status, 200);
  assert.equal(
    (
      await db
        .prepare("SELECT count(*) AS n FROM otp_delivery WHERE last_send < 1")
        .first()
    ).n,
    0,
  );
  assert.deepEqual((await db.prepare("SELECT id FROM boards").all()).results, [
    { id: "active" },
  ]);
});
